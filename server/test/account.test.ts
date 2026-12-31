import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  CardModel,
  ConversationModel,
  ConversationTurnModel,
  LlmCallModel,
  PushSubscriptionModel,
  QuestionAnswerModel,
  ReviewLogModel,
  SessionModel,
  TranslationGradingModel,
  UserModel,
} from '../src/models/index.js';
import { dropTestDatabase } from './testDatabase.js';

const credentials = {
  email: 'leaving@example.com',
  password: 'hunter2hunter2',
};

describe('DELETE /api/auth/account validation', () => {
  it('requires a session', async () => {
    const res = await request(createApp())
      .delete('/api/auth/account')
      .send({ password: 'x' });

    expect(res.status).toBe(401);
  });
});

// Integration tests: set MONGODB_TEST_URI (e.g. mongodb://localhost:27017) to run.
const uri = process.env.MONGODB_TEST_URI;

describe.skipIf(!uri)('account deletion', () => {
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      dbName: `hanyu-test-account-${process.pid}`,
    });
  });

  afterAll(async () => {
    await dropTestDatabase();
  });

  beforeEach(async () => {
    await Promise.all(
      [
        UserModel,
        SessionModel,
        CardModel,
        ReviewLogModel,
        QuestionAnswerModel,
        PushSubscriptionModel,
        ConversationModel,
        ConversationTurnModel,
        TranslationGradingModel,
        LlmCallModel,
      ].map((m) => m.deleteMany()),
    );
  });

  async function signUp(app: ReturnType<typeof createApp>, email: string) {
    const agent = request.agent(app);
    const res = await agent
      .post('/api/auth/sign-up')
      .send({ ...credentials, email });
    return { agent, userId: res.body.user.id as string };
  }

  it('refuses without the right password and changes nothing', async () => {
    const { agent } = await signUp(createApp(), credentials.email);

    const missing = await agent.delete('/api/auth/account').send({});
    const wrong = await agent
      .delete('/api/auth/account')
      .send({ password: 'not the password' });

    expect(missing.status).toBe(400);
    expect(wrong.status).toBe(401);
    expect(await UserModel.countDocuments()).toBe(1);
    expect((await agent.get('/api/auth/me')).status).toBe(200);
  });

  it("erases the user's data, keeps others', and keeps the cost ledger", async () => {
    const app = createApp();
    const { agent, userId } = await signUp(app, credentials.email);
    const other = await signUp(app, 'staying@example.com');

    for (const id of [userId, other.userId]) {
      const owner = new mongoose.Types.ObjectId(id);
      await CardModel.create({
        userId: owner,
        key: 'word:hsk30-00001:pinyin',
        noteType: 'word',
        noteId: 'hsk30-00001',
        kind: 'pinyin',
      });
      await ReviewLogModel.create({
        _id: `log-${id}`,
        userId: owner,
        cardKey: 'word:hsk30-00001:pinyin',
        rating: 3,
        reviewedAt: new Date(),
      });
      await QuestionAnswerModel.create({
        userId: owner,
        passageId: 'p1-0001',
        questionId: 'q1',
        method: 'choice',
        correct: true,
      });
      await TranslationGradingModel.create({
        userId: owner,
        passageId: 'p1-0001',
        paragraph: 0,
        source: '你好',
        reference: 'Hello',
        translation: 'Hi there',
        status: 'graded',
        result: { overall: 5 },
        model: 'm',
        promptVersion: '1',
        costUsd: 0.01,
      });
      await LlmCallModel.create({
        userId: owner,
        role: 'partner',
        model: 'm',
        promptVersion: '1',
        status: 'ok',
        costUsd: 0.02,
      });
    }

    const res = await agent
      .delete('/api/auth/account')
      .send({ password: credentials.password });

    expect(res.status).toBe(204);
    expect(await UserModel.countDocuments({ _id: userId })).toBe(0);
    for (const model of [
      SessionModel,
      CardModel,
      ReviewLogModel,
      QuestionAnswerModel,
    ]) {
      expect(await model.countDocuments({ userId })).toBe(0);
    }
    // Signed out, and the other learner is untouched.
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    expect(await ReviewLogModel.countDocuments({ userId: other.userId })).toBe(
      1,
    );
    expect((await other.agent.get('/api/auth/me')).status).toBe(200);

    // The ledger stays (so the budgets don't shrink), without any text.
    const llm = await LlmCallModel.find({ userId }).lean();
    expect(llm).toHaveLength(1);
    expect(llm[0]!.costUsd).toBe(0.02);
    const gradings = await TranslationGradingModel.find({ userId }).lean();
    expect(gradings).toHaveLength(1);
    expect(gradings[0]).toMatchObject({
      source: '',
      reference: '',
      translation: '',
      result: null,
      costUsd: 0.01,
    });
    const kept = await TranslationGradingModel.findOne({
      userId: other.userId,
    }).lean();
    expect(kept!.translation).toBe('Hi there');
  });

  it('lets the email sign up again afterwards', async () => {
    const app = createApp();
    const { agent } = await signUp(app, credentials.email);
    await agent
      .delete('/api/auth/account')
      .send({ password: credentials.password });

    const again = await request(app)
      .post('/api/auth/sign-up')
      .send(credentials);

    expect(again.status).toBe(201);
  });
});
