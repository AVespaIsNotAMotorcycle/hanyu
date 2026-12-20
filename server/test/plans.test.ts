import mongoose from 'mongoose';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { aiAllowance } from '../src/allowance.js';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import {
  LlmCallModel,
  PassageModel,
  QuestionAnswerModel,
  SessionModel,
  TranslationGradingModel,
  UserModel,
} from '../src/models/index.js';

// Integration tests: set MONGODB_TEST_URI (e.g. mongodb://localhost:27017) to run.
const uri = process.env.MONGODB_TEST_URI;

const credentials = { email: 'plans@example.com', password: 'hunter2hunter2' };

describe.skipIf(!uri)('plans', () => {
  const original = { ...config.plans };

  beforeAll(async () => {
    await mongoose.connect(uri!, { dbName: `hanyu-test-plans-${process.pid}` });
  });

  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    config.plans.enforced = true;
    config.plans.freeTrialUsd = 0.15;
    config.plans.plusMonthlyUsd = 2;
    config.plans.lifetimeMonthlyUsd = 1;
    await Promise.all(
      [UserModel, SessionModel, LlmCallModel, TranslationGradingModel].map(
        (m) => m.deleteMany(),
      ),
    );
  });

  afterEach(() => {
    Object.assign(config.plans, original);
  });

  async function signUp() {
    const agent = request.agent(createApp());
    const res = await agent.post('/api/auth/sign-up').send(credentials);
    const user = await UserModel.findById(res.body.user.id);
    return { agent, user: user! };
  }

  async function spend(
    userId: unknown,
    costUsd: number,
    createdAt = new Date(),
  ) {
    await LlmCallModel.create({
      userId,
      role: 'partner',
      model: 'm',
      promptVersion: '1',
      status: 'ok',
      costUsd,
      createdAt,
    });
  }

  describe('content', () => {
    it('shuts free accounts out of exercises above HSK 2, and recordings of them', async () => {
      const { agent } = await signUp();

      const locked = await agent.get('/api/passages/p3-0001');
      const lockedAnswer = await agent
        .post('/api/listening/l4-0001/answers')
        .send({});
      const lockedTranslate = await agent.get('/api/translate/t3-0001');
      const lockedAudio = await agent.get('/api/audio/passage:p3-0001:title');

      for (const res of [locked, lockedAnswer, lockedTranslate, lockedAudio]) {
        expect(res.status).toBe(402);
        expect(res.body.code).toBe('plus-required');
      }
      // Free levels and word clips get past the gate (to a 404: nothing is seeded).
      expect((await agent.get('/api/passages/p2-0001')).status).toBe(404);
      expect((await agent.get('/api/audio/word:hsk30-00001')).status).toBe(404);
    });

    it('lets paid accounts through, and everyone while plans are not enforced', async () => {
      const { agent, user } = await signUp();

      config.plans.enforced = false;
      expect((await agent.get('/api/passages/p3-0001')).status).toBe(404);

      config.plans.enforced = true;
      user.plan = { kind: 'lifetime', expiresAt: null, source: 'manual' };
      await user.save();
      expect((await agent.get('/api/passages/p3-0001')).status).toBe(404);
    });

    it('reports the plan to the client', async () => {
      const { agent } = await signUp();

      const me = await agent.get('/api/auth/me');

      expect(me.body.user.plan).toMatchObject({
        kind: 'free',
        paid: false,
        enforced: true,
      });
      expect(me.body.user.emailVerified).toBe(false);
    });
  });

  describe('AI allowance', () => {
    it('asks a free account to verify its email before the trial', async () => {
      const { user } = await signUp();

      const allowance = await aiAllowance(user);

      expect(allowance.period).toBe('trial');
      expect(allowance.blocked).toMatch(/Verify your email/);
    });

    it('gives a verified free account a one-time trial, then closes', async () => {
      const { agent, user } = await signUp();
      user.emailVerifiedAt = new Date();
      await user.save();

      expect((await aiAllowance(user)).blocked).toBeNull();
      // Spent long ago still counts: the trial doesn't renew.
      await spend(user._id, 0.2, new Date('2026-01-05T00:00:00Z'));
      const after = await aiAllowance(user);

      expect(after.blocked).toMatch(/free AI trial/);
      expect(after.remainingUsd).toBe(0);
      expect((await agent.get('/api/allowance')).body.blocked).toMatch(/trial/);
    });

    it('gives a paid account a monthly allowance that renews', async () => {
      const { user } = await signUp();
      user.plan = {
        kind: 'subscription',
        expiresAt: new Date('2099-01-01'),
        source: 'manual',
      };
      await user.save();
      const now = new Date('2026-12-20T12:00:00Z');
      await spend(user._id, 1.5, new Date('2026-12-02T00:00:00Z'));
      await spend(user._id, 5, new Date('2026-11-20T00:00:00Z'));

      const allowance = await aiAllowance(user, now);

      expect(allowance).toMatchObject({
        period: 'monthly',
        allowanceUsd: 2,
        spentUsd: 1.5,
        remainingUsd: 0.5,
        renewsAt: '2027-01-01T00:00:00.000Z',
        blocked: null,
      });
      await spend(user._id, 0.6, new Date('2026-12-10T00:00:00Z'));
      expect((await aiAllowance(user, now)).blocked).toMatch(/January 1/);
    });

    it('counts gradings, and calls still running, against the allowance', async () => {
      const { user } = await signUp();
      user.plan = { kind: 'lifetime', expiresAt: null, source: 'manual' };
      await user.save();
      await TranslationGradingModel.create({
        userId: user._id,
        passageId: 'p1-0001',
        paragraph: 0,
        source: 's',
        reference: 'r',
        translation: 't',
        status: 'graded',
        model: 'm',
        promptVersion: '1',
        costUsd: 0.4,
      });
      await LlmCallModel.create({
        userId: user._id,
        role: 'partner',
        model: 'm',
        promptVersion: '1',
        status: 'pending',
      });

      const allowance = await aiAllowance(user);

      // 0.40 graded plus 0.03 assumed for the pending call, of the lifetime $1.
      expect(allowance.allowanceUsd).toBe(1);
      expect(allowance.spentUsd).toBeCloseTo(0.43, 4);
    });

    it('is closed to grading with a 402 once used up', async () => {
      const { user } = await signUp();
      user.emailVerifiedAt = new Date();
      await user.save();
      await spend(user._id, 0.2);
      const agent = request.agent(
        createApp({
          grading: {
            llm: {
              create: async () => {
                throw new Error('not called');
              },
            },
            dailyLimit: 20,
            monthlyBudgetUsd: 100,
          },
        }),
      );
      await agent.post('/api/auth/sign-in').send(credentials);

      const limits = await agent.get('/api/translations/limits');

      expect(limits.body.allowanceBlocked).toBe(true);
      expect(limits.body.unavailable).toMatch(/free AI trial/);
    });

    it('stops asking for translations once the allowance is used up', async () => {
      const { agent, user } = await signUp();
      await PassageModel.collection.insertOne({
        _id: 'p1-0001' as never,
        questions: [{ id: 'q1' }],
        text: '第一段。\n\n第二段。',
        translation: ['One.', 'Two.'],
      });
      // Counts are only given for passages the learner has worked on.
      await QuestionAnswerModel.create({
        userId: user._id,
        passageId: 'p1-0001',
        questionId: 'q1',
        method: 'choice',
        correct: true,
      });

      // Not verified: the trial is closed, so translating isn't asked.
      expect((await agent.get('/api/activity')).body.translationCounts).toEqual(
        {},
      );
      user.emailVerifiedAt = new Date();
      await user.save();
      expect((await agent.get('/api/activity')).body.translationCounts).toEqual(
        { 'p1-0001': 2 },
      );
      await spend(user._id, 0.2);
      expect((await agent.get('/api/activity')).body.translationCounts).toEqual(
        {},
      );
    });

    it('is unlimited while plans are not enforced', async () => {
      const { user } = await signUp();
      config.plans.enforced = false;
      await spend(user._id, 50);

      const allowance = await aiAllowance(user);

      expect(allowance.period).toBe('unlimited');
      expect(allowance.blocked).toBeNull();
    });
  });
});
