import {
  createStreamParser,
  type ConversationScenario,
  type ConversationStreamEvent,
  type JsonCall,
  type JsonLlm,
} from '@hanyu/shared';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  createVisitorCounter,
  type EmbedOptions,
} from '../src/embed/limits.js';
import {
  CharacterModel,
  ConversationModel,
  ConversationScenarioModel,
  EmbedCallModel,
  EmbedConversationModel,
  GrammarPointModel,
  LlmCallModel,
  TranslateExerciseModel,
  TranslationGradingModel,
  WordModel,
} from '../src/models/index.js';
import { grammar, scenario as base, words } from './conversationFixtures.js';
import { fakeChatLlm, type ScriptedReply } from './fakeChatLlm.js';
import { dropTestDatabase } from './testDatabase.js';

describe('createVisitorCounter', () => {
  it('counts each visitor apart, over a rolling window', () => {
    const counter = createVisitorCounter(1000);
    expect(counter.take('a', 2, 0)).toBe(true);
    expect(counter.take('a', 2, 600)).toBe(true);
    expect(counter.take('a', 2, 900)).toBe(false);
    expect(counter.take('b', 2, 900)).toBe(true);
    expect(counter.used('a', 900)).toBe(2);
    // The first use has lapsed, the second hasn't.
    expect(counter.used('a', 1001)).toBe(1);
    expect(counter.take('a', 2, 1001)).toBe(true);
    expect(counter.take('a', 2, 1002)).toBe(false);
  });
});

describe('embed routes when embeds are off', () => {
  it('fall through to the signed-in API', async () => {
    const res = await request(createApp()).get('/api/embed/characters');
    expect(res.status).toBe(401);
  });
});

// Integration tests: set MONGODB_TEST_URI (e.g. mongodb://localhost:27017) to run.
const uri = process.env.MONGODB_TEST_URI;

const score = { score: 4, comment: '' };
const graderReply = {
  scores: {
    accuracy: score,
    completeness: score,
    grammar: score,
    naturalness: score,
  },
  errors: [],
  mistranslatedWords: [],
  summary: 'Good.',
};

function fakeJson(reply: unknown) {
  const calls: JsonCall[] = [];
  const llm: JsonLlm = {
    async create(params) {
      calls.push(params);
      if (reply instanceof Error) throw reply;
      return {
        content: [{ type: 'text', text: JSON.stringify(reply) }],
        usage: { input_tokens: 2000, output_tokens: 600 },
        stop_reason: 'end_turn',
      };
    },
  };
  return { llm, calls };
}

function eventsOf(text: string): ConversationStreamEvent[] {
  const events: ConversationStreamEvent[] = [];
  createStreamParser((e) => events.push(e)).push(text);
  return events;
}

describe.skipIf(!uri)('embed routes', () => {
  // Counts live in the app, so each test gets its own.
  const appWith = (options: Partial<EmbedOptions> = {}) =>
    createApp({
      trustProxy: true,
      embed: {
        origins: ['https://example.com'],
        grader: fakeJson(graderReply).llm,
        partner: null,
        gradingDailyLimit: 2,
        messageDailyLimit: 2,
        monthlyBudgetUsd: 10,
        ...options,
      },
    });
  const grade = (app: ReturnType<typeof appWith>, id: string, ip = '1.1.1.1') =>
    request(app)
      .post(`/api/embed/translate/${id}/gradings`)
      .set('X-Forwarded-For', ip)
      .send({ translation: '我喝茶。' });
  const say = async (
    app: ReturnType<typeof appWith>,
    text: string,
    conversationId?: string,
  ) => {
    const res = await request(app)
      .post('/api/embed/conversations/c1-0001/turns')
      .send({ text, conversationId })
      .buffer(true)
      .parse((res, done) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (data += chunk));
        res.on('end', () => done(null, data));
      });
    return {
      status: res.status,
      events: res.status === 200 ? eventsOf(res.body as string) : [],
      body: res.status === 200 ? null : JSON.parse(res.body as string),
    };
  };

  const scenario: ConversationScenario = {
    ...base,
    _id: 'c1-0001',
    level: 1,
    setup: 'Secret setup.',
    targetWords: [],
  };

  beforeAll(async () => {
    await mongoose.connect(uri!, { dbName: `hanyu-test-embed-${process.pid}` });
    await WordModel.insertMany(words);
    await GrammarPointModel.insertMany(grammar);
    const character = (id: string, introOrder: number) => ({
      _id: id,
      introducedBy: words[0]!._id,
      introOrder,
      traditional: [id],
      readings: ['he1'],
      introLevel: 1,
      definition: 'drink',
      strokes: ['M 0 0'],
      medians: [
        [
          [0, 0],
          [1, 1],
        ],
      ],
    });
    await CharacterModel.insertMany([character('你', 1), character('喝', 2)]);
    const exercise = (id: string, level: number) => ({
      _id: id,
      level,
      english: 'I drink tea.',
      reference: '我喝茶。',
      topic: 'Tea',
      tokens: ['我', '喝', '茶', '。'],
      grammar: [],
      verification: { tokens: 3, atOrBelowLevel: 3, share: 1, offLevel: [] },
      answerKeyCheck: { passed: true },
    });
    await TranslateExerciseModel.insertMany([
      exercise('t1-0001', 1),
      exercise('t1-0002', 1),
      exercise('t3-0001', 3),
    ]);
    await ConversationScenarioModel.insertMany([
      scenario,
      { ...scenario, _id: 'c1-0002' },
    ]);
  });

  afterAll(async () => {
    await dropTestDatabase();
  });

  beforeEach(async () => {
    await EmbedCallModel.deleteMany();
    await EmbedConversationModel.deleteMany();
  });

  it('serves characters to draw, with a word to prompt for them', async () => {
    const app = appWith();
    const first = await request(app).get('/api/embed/characters');
    expect(first.body).toMatchObject({
      character: { _id: '你' },
      word: null,
      next: '好',
    });
    const named = await request(app).get(
      `/api/embed/characters/${encodeURIComponent('喝')}`,
    );
    expect(named.body.character.strokes).toHaveLength(1);
    expect(named.body.word.simplified).toBe('喝');
    // Not one of the starters, so they come next.
    expect(named.body.next).toBe('你');
    expect((await request(app).get('/api/embed/characters/x')).status).toBe(
      404,
    );
  });

  it('serves exercises without the reference, at the free levels only', async () => {
    const app = appWith();
    const first = await request(app).get('/api/embed/translate');
    expect(first.body.exercise).toEqual({
      _id: 't1-0001',
      level: 1,
      english: 'I drink tea.',
      topic: 'Tea',
    });
    expect(first.body.next).toBe('t1-0002');
    const last = await request(app).get('/api/embed/translate/t1-0002');
    expect(last.body.next).toBe('t1-0001');
    expect(
      (await request(app).get('/api/embed/translate/t3-0001')).status,
    ).toBe(404);
    expect((await grade(app, 't3-0001')).status).toBe(404);
  });

  it('grades without keeping the text, up to each visitor’s limit', async () => {
    const app = appWith();
    const res = await grade(app, 't1-0001');
    expect(res.status).toBe(200);
    expect(res.body.grading).toMatchObject({
      reference: '我喝茶。',
      result: { summary: 'Good.' },
      addedWords: [],
    });
    expect(res.body.limits).toEqual({
      used: 1,
      dailyLimit: 2,
      unavailable: null,
    });
    const [call] = await EmbedCallModel.find().lean();
    expect(call).toMatchObject({ role: 'grader', status: 'ok' });
    expect(call!.costUsd).toBeGreaterThan(0);
    expect(JSON.stringify(call)).not.toMatch(/我喝茶|1\.1\.1\.1/);
    // The signed-in log and budget aren't touched.
    expect(await TranslationGradingModel.countDocuments()).toBe(0);

    expect((await grade(app, 't1-0001')).status).toBe(200);
    expect((await grade(app, 't1-0001')).status).toBe(429);
    expect((await grade(app, 't1-0001', '2.2.2.2')).status).toBe(200);
  });

  it('never lets simultaneous requests past the limit', async () => {
    const app = appWith();
    const statuses = await Promise.all(
      Array.from(
        { length: 5 },
        async () => (await grade(app, 't1-0001')).status,
      ),
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);
  });

  it('stops everyone when the month’s budget is used up', async () => {
    const app = appWith({ monthlyBudgetUsd: 1 });
    await EmbedCallModel.create({
      role: 'partner',
      model: 'm',
      promptVersion: '1',
      status: 'ok',
      costUsd: 0.99,
    });
    const res = await grade(app, 't1-0001');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/budget/);
    // Drawing costs nothing, so it goes on.
    expect((await request(app).get('/api/embed/characters')).status).toBe(200);
  });

  it('logs a failed grading and says so', async () => {
    const app = appWith({ grader: fakeJson(new Error('down')).llm });
    expect((await grade(app, 't1-0001')).status).toBe(502);
    expect((await EmbedCallModel.findOne().lean())!.status).toBe('failed');
  });

  it('holds a conversation, remembering it on the server', async () => {
    const script: ScriptedReply[] = [
      { text: ['你喜欢', '喝茶！'] },
      { text: ['好！'] },
    ];
    const { llm, calls } = fakeChatLlm(script);
    const corrector = fakeJson({ corrections: [] });
    const app = appWith({ partner: llm, corrector: corrector.llm });

    const opened = await request(app).get('/api/embed/conversations');
    expect(opened.body).toMatchObject({
      scenario: { _id: 'c1-0001' },
      opening: scenario.opening,
      next: 'c1-0002',
    });
    expect(JSON.stringify(opened.body)).not.toContain('Secret setup');
    // Looking at an embed leaves nothing behind.
    expect(await EmbedConversationModel.countDocuments()).toBe(0);

    const first = await say(app, '我喝茶');
    expect(first.events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['turn', 'delta', 'correction', 'done']),
    );
    const done = first.events.find((e) => e.type === 'done')!;
    expect(done.turn.text).toBe('你喜欢喝茶！');
    expect(done.turn.lookup!.tokens).toContain('喜欢');
    expect(done.limits.used).toBe(1);

    const { conversationId } = done.turn;
    const second = await say(app, '你呢', conversationId);
    expect(second.events.at(-1)!.type).not.toBe('error');
    // The server's own record of the chat goes to the model.
    expect(calls[1]!.messages.map((m) => m.content)).toEqual([
      expect.any(String),
      scenario.opening,
      '我喝茶',
      '你喜欢喝茶！',
      '你呢',
    ]);
    const stored = await EmbedConversationModel.findById(conversationId).lean();
    expect(stored!.turns).toHaveLength(5);
    const hours = (stored!.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23);
    expect(hours).toBeLessThanOrEqual(24);

    expect((await say(app, '再见', conversationId)).status).toBe(429);
    expect(await ConversationModel.countDocuments()).toBe(0);
    expect(await LlmCallModel.countDocuments()).toBe(0);
  });

  it('refuses bad messages and unknown conversations without spending', async () => {
    const { llm, calls } = fakeChatLlm([]);
    const app = appWith({ partner: llm });
    expect((await say(app, ' ')).status).toBe(400);
    expect((await say(app, '好'.repeat(401))).status).toBe(400);
    expect((await say(app, '好', 'nope')).status).toBe(404);
    const injected = await request(app)
      .post('/api/embed/conversations/c1-0001/turns')
      .send({ text: '好', conversationId: { $ne: null } });
    expect(injected.status).toBe(400);
    expect(calls).toHaveLength(0);
    expect(await EmbedCallModel.countDocuments()).toBe(0);
  });

  it('keeps nothing of an exchange that failed', async () => {
    const { llm } = fakeChatLlm([{ error: new Error('down') }]);
    const { events } = await say(appWith({ partner: llm }), '我喝茶');
    expect(events.at(-1)!.type).toBe('error');
    expect(await EmbedConversationModel.countDocuments()).toBe(0);
    expect((await EmbedCallModel.findOne().lean())!.status).toBe('failed');
  });

  it('leaves the rest of the API behind sign-in', async () => {
    const app = appWith();
    for (const path of [
      '/api/words?level=1',
      '/api/translate',
      '/api/health',
    ]) {
      expect((await request(app).get(path)).status).toBe(401);
    }
  });
});
