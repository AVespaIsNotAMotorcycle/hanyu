import {
  createStreamParser,
  MAX_CONVERSATION_TURNS,
  MAX_LEARNER_MESSAGE_LENGTH,
  type ConversationReport,
  type ConversationResponse,
  type ConversationScenario,
  type ConversationStreamEvent,
  type ConversationUsage,
  type GrammarPoint,
  type JsonCall,
  type JsonLlm,
  type WordNote,
} from '@hanyu/shared';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  ConversationModel,
  ConversationScenarioModel,
  ConversationTurnModel,
  GrammarPointModel,
  LlmCallModel,
  UserModel,
  WordModel,
} from '../src/models/index.js';
import { fakeChatLlm, type ScriptedReply } from './fakeChatLlm.js';
import { dropTestDatabase } from './testDatabase.js';

describe('conversation routes without a session', () => {
  it.each([
    ['get', '/api/conversations'],
    ['get', '/api/conversations/scenarios'],
    ['get', '/api/conversations/limits'],
    ['get', '/api/conversations/usage'],
    ['post', '/api/conversations'],
    ['get', '/api/conversations/abc'],
    ['delete', '/api/conversations/abc'],
    ['post', '/api/conversations/abc/turns'],
    ['post', '/api/conversations/abc/finish'],
    ['post', '/api/conversations/abc/report'],
  ] as const)('%s %s requires a session', async (method, path) => {
    expect((await request(createApp())[method](path)).status).toBe(401);
  });
});

// Integration tests: set MONGODB_TEST_URI (e.g. mongodb://localhost:27017) to run.
const uri = process.env.MONGODB_TEST_URI;

const word = (n: number, simplified: string, pinyin: string): WordNote =>
  ({
    _id: `hsk30-${String(n).padStart(5, '0')}`,
    hskId: n,
    level: 1,
    levelLabel: '1',
    simplified,
    traditional: simplified,
    pinyin,
    citationPinyin: pinyin,
    definitions: ['thing'],
    zipf: 5,
    levelOrder: n,
    cedictMatch: 'exact',
  }) as WordNote;

const scenario: ConversationScenario = {
  _id: 'c1-0001',
  level: 1,
  title: 'Ordering a drink',
  theme: 'A tea shop',
  setup: 'You work at a tea shop. Secret setup text.',
  grammarTargets: ['g1-005'],
  targetWords: ['hsk30-00001'],
  names: [],
  opening: '你好！你想喝什么？',
  verification: { tokens: 4, atOrBelowLevel: 4, share: 1, offLevel: [] },
};

/** The events of a streamed turn, parsed. */
function streamTurn(
  agent: ReturnType<typeof request.agent>,
  id: string,
  body: object,
) {
  return agent
    .post(`/api/conversations/${id}/turns`)
    .send(body)
    .buffer(true)
    .parse((res, done) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (data += chunk));
      res.on('end', () => done(null, data));
    });
}

function eventsOf(text: string): ConversationStreamEvent[] {
  const events: ConversationStreamEvent[] = [];
  createStreamParser((e) => events.push(e)).push(text);
  return events;
}

describe.skipIf(!uri)('conversations', () => {
  let script: ScriptedReply[] = [];
  let fake = fakeChatLlm(script);
  // The app calls through this, so each test scripts its own replies.
  const llm = {
    stream: (...args: Parameters<typeof fake.llm.stream>) =>
      fake.llm.stream(...args),
  };
  const options = { llm, dailyLimit: 3, monthlyBudgetUsd: 15 };
  const app = createApp({ conversations: options });
  const agent = request.agent(app);

  const play = (replies: ScriptedReply[]) => {
    script = replies;
    fake = fakeChatLlm(script);
  };
  const start = async (a = agent): Promise<ConversationResponse> =>
    (await a.post('/api/conversations').send({ scenarioId: 'c1-0001' })).body;

  beforeAll(async () => {
    await mongoose.connect(uri!, {
      dbName: `hanyu-test-conversations-${process.pid}`,
    });
    await Promise.all([ConversationModel.init(), ConversationTurnModel.init()]);
    await WordModel.insertMany([word(1, '茶', 'chá'), word(2, '水', 'shuǐ')]);
    await GrammarPointModel.create({
      _id: 'g1-005',
      level: 1,
      order: 5,
      category: '词类',
      title: 'Helper verbs 想 and 要',
      explanation: 'Go before a verb to say want.',
    } satisfies Partial<GrammarPoint>);
    await ConversationScenarioModel.create(scenario);
    await agent
      .post('/api/auth/sign-up')
      .send({ email: 'talker@example.com', password: 'long enough' });
  });

  afterAll(async () => {
    await dropTestDatabase();
  });

  beforeEach(async () => {
    await Promise.all([
      ConversationModel.deleteMany(),
      ConversationTurnModel.deleteMany(),
      LlmCallModel.deleteMany(),
    ]);
    play([]);
  });

  describe('starting and reading', () => {
    it('lists scenarios without the model’s setup', async () => {
      const res = await agent.get('/api/conversations/scenarios');
      expect(res.status).toBe(200);
      expect(res.body.scenarios).toEqual([
        {
          _id: 'c1-0001',
          level: 1,
          title: 'Ordering a drink',
          theme: 'A tea shop',
          grammarTargets: ['g1-005'],
        },
      ]);
      expect(JSON.stringify(res.body)).not.toContain('Secret');
    });

    it('starts a conversation with the partner’s opening', async () => {
      const res = await agent
        .post('/api/conversations')
        .send({ scenarioId: 'c1-0001' });
      expect(res.status).toBe(201);
      const body = res.body as ConversationResponse;
      expect(body.conversation).toMatchObject({
        title: 'Ordering a drink',
        status: 'active',
        turns: 0,
      });
      expect(body.turns).toHaveLength(1);
      expect(body.turns[0]).toMatchObject({
        index: 0,
        role: 'partner',
        text: '你好！你想喝什么？',
      });
      expect(body.limits).toEqual({
        used: 0,
        dailyLimit: 3,
        unavailable: null,
      });
      expect(JSON.stringify(body)).not.toContain('Secret');

      const read = await agent.get(
        `/api/conversations/${body.conversation._id}`,
      );
      expect(read.body.turns).toHaveLength(1);
    });

    it('rejects a missing or unknown scenario', async () => {
      expect((await agent.post('/api/conversations').send({})).status).toBe(
        400,
      );
      expect(
        (await agent.post('/api/conversations').send({ scenarioId: 'c9-9999' }))
          .status,
      ).toBe(404);
    });

    it('lists a user’s conversations, newest first', async () => {
      await start();
      const second = await start();
      const res = await agent.get('/api/conversations');
      expect(res.body.conversations.map((c: { _id: string }) => c._id)[0]).toBe(
        second.conversation._id,
      );
      expect(res.body.conversations[0].title).toBe('Ordering a drink');
    });

    it('keeps conversations private to their user', async () => {
      const { conversation } = await start();
      const other = request.agent(app);
      await other
        .post('/api/auth/sign-up')
        .send({ email: 'other-talker@example.com', password: 'long enough' });
      expect(
        (await other.get(`/api/conversations/${conversation._id}`)).status,
      ).toBe(404);
      expect(
        (await other.delete(`/api/conversations/${conversation._id}`)).status,
      ).toBe(404);
      expect(
        (await streamTurn(other, conversation._id, { text: '你好' })).status,
      ).toBe(404);
      expect(
        (await other.get('/api/conversations')).body.conversations,
      ).toEqual([]);
    });

    it('deletes a conversation and its turns', async () => {
      const { conversation } = await start();
      expect(
        (await agent.delete(`/api/conversations/${conversation._id}`)).status,
      ).toBe(204);
      expect(await ConversationModel.countDocuments()).toBe(0);
      expect(await ConversationTurnModel.countDocuments()).toBe(0);
      expect(
        (await agent.get(`/api/conversations/${conversation._id}`)).status,
      ).toBe(404);
    });

    it('404s a malformed id', async () => {
      expect((await agent.get('/api/conversations/nope')).status).toBe(404);
    });
  });

  describe('sending a message', () => {
    it('streams the saved message, the reply, and the saved reply', async () => {
      play([{ text: ['好的！', '你要几杯？'] }]);
      const { conversation } = await start();
      const res = await streamTurn(agent, conversation._id, {
        text: '  我想喝茶。 ',
      });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/event-stream/);
      expect(res.headers['cache-control']).toMatch(/no-transform/);

      const events = eventsOf(res.body);
      expect(events.map((e) => e.type)).toEqual([
        'turn',
        'delta',
        'delta',
        'done',
      ]);
      const [learner, , , done] = events as [
        Extract<ConversationStreamEvent, { type: 'turn' }>,
        unknown,
        unknown,
        Extract<ConversationStreamEvent, { type: 'done' }>,
      ];
      expect(learner.turn).toMatchObject({
        index: 1,
        role: 'learner',
        text: '我想喝茶。',
      });
      expect(done.turn).toMatchObject({
        index: 2,
        role: 'partner',
        text: '好的！你要几杯？',
      });
      expect(done.turn.usage).toMatchObject({
        calls: 1,
        model: 'claude-sonnet-5-5',
      });
      expect(done.limits).toMatchObject({ used: 1, unavailable: null });

      const read = await agent.get(`/api/conversations/${conversation._id}`);
      expect(read.body.conversation.turns).toBe(1);
      expect(read.body.turns.map((t: { role: string }) => t.role)).toEqual([
        'partner',
        'learner',
        'partner',
      ]);
      const [log] = await LlmCallModel.find().lean();
      expect(log).toMatchObject({
        role: 'partner',
        status: 'ok',
        model: 'claude-sonnet-5-5',
      });
      expect(log!.costUsd).toBeGreaterThan(0);
    });

    it('cuts partner messages into words for tap-to-look-up, never learner messages', async () => {
      play([{ text: ['茶和水。'] }]);
      const { conversation } = await start();
      const res = await streamTurn(agent, conversation._id, { text: '茶' });
      const done = eventsOf(res.body).at(-1) as Extract<
        ConversationStreamEvent,
        { type: 'done' }
      >;
      expect(done.turn.lookup?.tokens.join('')).toBe('茶和水。');
      expect(done.turn.lookup?.tokens).toContain('茶');
      expect(done.turn.lookup?.words.map((w) => w.simplified)).toEqual([
        '茶',
        '水',
      ]);

      const read = await agent.get(`/api/conversations/${conversation._id}`);
      const [opening, learner, reply] = read.body.turns;
      expect(opening.lookup.tokens.join('')).toBe(scenario.opening);
      expect(learner.lookup).toBeUndefined();
      expect(reply.lookup.words.map((w: WordNote) => w.simplified)).toEqual([
        '茶',
        '水',
      ]);
    });

    it('runs the partner’s tools against the learner’s data and reports them', async () => {
      play([
        { toolUses: [{ name: 'lookup_word', input: { words: ['茶'] } }] },
        { text: ['你喝茶吗？'] },
      ]);
      const { conversation } = await start();
      const res = await streamTurn(agent, conversation._id, { text: '你好' });
      const events = eventsOf(res.body);
      expect(events.map((e) => e.type)).toEqual([
        'turn',
        'tool',
        'delta',
        'done',
      ]);
      expect(events[1]).toMatchObject({
        type: 'tool',
        tool: { name: 'lookup_word', summary: 'Looked up 茶', ok: true },
      });
      const done = events.at(-1) as Extract<
        ConversationStreamEvent,
        { type: 'done' }
      >;
      expect(done.turn.toolCalls).toHaveLength(1);

      // The model saw the opening and the message, and the tool result went back.
      const first = fake.calls[0]!.messages;
      expect(first.map((m) => m.content)).toEqual([
        '[The chat has started.]',
        '你好！你想喝什么？',
        '你好',
      ]);
      expect(fake.calls[1]!.messages).toHaveLength(5);
    });

    it('carries the whole conversation into later replies', async () => {
      play([{ text: ['一'] }, { text: ['二'] }]);
      const { conversation } = await start();
      await streamTurn(agent, conversation._id, { text: '甲' });
      await streamTurn(agent, conversation._id, { text: '乙' });
      expect(fake.calls[1]!.messages.map((m) => m.content)).toEqual([
        '[The chat has started.]',
        '你好！你想喝什么？',
        '甲',
        '一',
        '乙',
      ]);
    });

    it.each([
      ['empty', { text: '   ' }],
      ['missing', {}],
      ['not a string', { text: 5 }],
      ['too long', { text: '字'.repeat(MAX_LEARNER_MESSAGE_LENGTH + 1) }],
    ])('rejects a message that is %s', async (_name, body) => {
      const { conversation } = await start();
      const res = await agent
        .post(`/api/conversations/${conversation._id}/turns`)
        .send(body);
      expect(res.status).toBe(400);
      expect(await LlmCallModel.countDocuments()).toBe(0);
    });

    it('refuses messages once a conversation is full or finished', async () => {
      const { conversation } = await start();
      await ConversationModel.updateOne(
        { _id: conversation._id },
        { turns: MAX_CONVERSATION_TURNS },
      );
      const full = await agent
        .post(`/api/conversations/${conversation._id}/turns`)
        .send({ text: '你好' });
      expect(full.status).toBe(409);
      await ConversationModel.updateOne(
        { _id: conversation._id },
        { turns: 1, status: 'finished' },
      );
      expect(
        (
          await agent
            .post(`/api/conversations/${conversation._id}/turns`)
            .send({ text: '你好' })
        ).status,
      ).toBe(409);
    });

    it('drops the exchange when the model call fails, so the message can be resent', async () => {
      play([{ error: new Error('overloaded') }, { text: ['好的'] }]);
      const { conversation } = await start();
      const failed = await streamTurn(agent, conversation._id, {
        text: '你好',
      });
      const events = eventsOf(failed.body);
      expect(events.map((e) => e.type)).toEqual(['turn', 'error']);
      expect(events[1]).toMatchObject({
        error: 'The partner couldn’t reply. Please try again.',
      });
      expect(await ConversationTurnModel.countDocuments()).toBe(1);
      const [log] = await LlmCallModel.find().lean();
      expect(log).toMatchObject({
        status: 'failed',
        error: expect.any(String),
      });

      // It still counts against the daily limit.
      const retry = await streamTurn(agent, conversation._id, { text: '你好' });
      expect(eventsOf(retry.body).map((e) => e.type)).toEqual([
        'turn',
        'delta',
        'done',
      ]);
      expect((await agent.get('/api/conversations/limits')).body.used).toBe(2);
      // The retry took the same position.
      expect(
        (await ConversationTurnModel.find().sort({ index: 1 }).lean()).map(
          (t) => t.index,
        ),
      ).toEqual([0, 1, 2]);
    });

    it('tells the learner when the model declines', async () => {
      play([{ text: ['…'], stopReason: 'refusal' }]);
      const { conversation } = await start();
      const res = await streamTurn(agent, conversation._id, { text: '你好' });
      expect(eventsOf(res.body).at(-1)).toMatchObject({
        type: 'error',
        error: expect.stringMatching(/another way/),
      });
      expect(await ConversationTurnModel.countDocuments()).toBe(1);
    });

    it('drops an unanswered message left by an interrupted request', async () => {
      play([{ text: ['好的'] }]);
      const { conversation } = await start();
      await ConversationTurnModel.create({
        conversationId: conversation._id,
        userId: (await ConversationModel.findById(conversation._id))!.userId,
        index: 1,
        role: 'learner',
        text: '没有回复',
      });
      const res = await streamTurn(agent, conversation._id, { text: '你好' });
      expect(eventsOf(res.body).at(-1)).toMatchObject({ type: 'done' });
      expect(
        (await ConversationTurnModel.find().sort({ index: 1 }).lean()).map(
          (t) => t.text,
        ),
      ).toEqual(['你好！你想喝什么？', '你好', '好的']);
    });
  });

  describe('corrections', () => {
    const calls: JsonCall[] = [];
    let correctorText: string | Error = JSON.stringify({ corrections: [] });
    const corrector: JsonLlm = {
      async create(params) {
        calls.push(params);
        if (correctorText instanceof Error) throw correctorText;
        return {
          content: [{ type: 'text', text: correctorText }],
          usage: { input_tokens: 1200, output_tokens: 150 },
          stop_reason: 'end_turn',
        };
      },
    };
    const corrected = request.agent(
      createApp({ conversations: { ...options, corrector } }),
    );
    const mistake = {
      corrections: [
        {
          category: 'grammar',
          severity: 'major',
          span: '不有',
          explanation: 'Use 没有 to say you don’t have something.',
          suggestion: '没有',
          grammarPoint: 'g1-005',
        },
      ],
    };

    beforeAll(async () => {
      await corrected
        .post('/api/auth/sign-up')
        .send({ email: 'corrected@example.com', password: 'long enough' });
    });
    beforeEach(() => {
      calls.length = 0;
      correctorText = JSON.stringify({ corrections: [] });
    });

    it('streams the corrections for the message, saves them, and logs the call', async () => {
      correctorText = JSON.stringify(mistake);
      play([{ text: ['好的'] }]);
      const { conversation } = await start(corrected);
      const res = await streamTurn(corrected, conversation._id, {
        text: '我不有钱。',
      });
      const events = eventsOf(res.body);
      expect(events.map((e) => e.type).sort()).toEqual(
        ['correction', 'delta', 'done', 'turn'].sort(),
      );
      const learner = events.find((e) => e.type === 'turn') as Extract<
        ConversationStreamEvent,
        { type: 'turn' }
      >;
      const correction = events.find((e) => e.type === 'correction') as Extract<
        ConversationStreamEvent,
        { type: 'correction' }
      >;
      expect(correction.turnId).toBe(learner.turn._id);
      expect(correction.status).toBe('checked');
      expect(correction.corrections).toEqual([
        {
          ...mistake.corrections[0],
          start: 1,
        },
      ]);

      // The corrector saw the partner's message, the scenario's grammar, and the learner's.
      const prompt = calls[0]!.messages[0]!.content;
      expect(prompt).toContain('你好！你想喝什么？');
      expect(prompt).toContain('g1-005 Helper verbs 想 and 要');
      expect(prompt).toContain('我不有钱。');
      expect(calls[0]!.model).toBe('claude-haiku-5-5');

      const read = await corrected.get(
        `/api/conversations/${conversation._id}`,
      );
      expect(read.body.turns[1].corrections).toHaveLength(1);
      expect(read.body.turns[1].correctionStatus).toBe('checked');
      expect(read.body.turns[2].corrections).toEqual([]);
      expect(read.body.turns[2].correctionStatus).toBeNull();
      const log = await LlmCallModel.findOne({ role: 'corrector' }).lean();
      expect(log).toMatchObject({
        status: 'ok',
        model: 'claude-haiku-5-5',
        usage: { inputTokens: 1200, outputTokens: 150 },
      });
      expect(log!.costUsd).toBeCloseTo(0.000195);
      // Corrections aren't counted as a message against the daily limit.
      expect((await corrected.get('/api/conversations/limits')).body.used).toBe(
        1,
      );
    });

    it('says so when a message has nothing wrong, rather than saying nothing', async () => {
      play([{ text: ['好的'] }]);
      const { conversation } = await start(corrected);
      const res = await streamTurn(corrected, conversation._id, {
        text: '你好',
      });
      const events = eventsOf(res.body);
      expect(events.find((e) => e.type === 'correction')).toMatchObject({
        status: 'checked',
        corrections: [],
      });
      const read = await corrected.get(
        `/api/conversations/${conversation._id}`,
      );
      expect(read.body.turns[1]).toMatchObject({
        correctionStatus: 'checked',
        corrections: [],
      });
    });

    it('goes on, and says the check failed, when the corrector fails', async () => {
      correctorText = new Error('overloaded');
      play([{ text: ['好的'] }]);
      const { conversation } = await start(corrected);
      const res = await streamTurn(corrected, conversation._id, {
        text: '你好',
      });
      const events = eventsOf(res.body);
      expect(events.find((e) => e.type === 'correction')).toMatchObject({
        status: 'failed',
        corrections: [],
      });
      // The verdict may come before or after the reply.
      expect(events.map((e) => e.type)).toContain('done');
      const read = await corrected.get(
        `/api/conversations/${conversation._id}`,
      );
      expect(read.body.turns[1]).toMatchObject({
        correctionStatus: 'failed',
        corrections: [],
      });
      expect(
        await LlmCallModel.findOne({ role: 'corrector' }).lean(),
      ).toMatchObject({
        status: 'failed',
        error: 'overloaded',
      });
    });

    it('drops corrections that don’t quote the message', async () => {
      correctorText = JSON.stringify({
        corrections: [{ ...mistake.corrections[0], span: '前天' }],
      });
      play([{ text: ['好的'] }]);
      const { conversation } = await start(corrected);
      const res = await streamTurn(corrected, conversation._id, {
        text: '我不有钱。',
      });
      expect(
        eventsOf(res.body).find((e) => e.type === 'correction'),
      ).toMatchObject({ corrections: [] });
    });

    it('discards them with the exchange when the reply fails', async () => {
      correctorText = JSON.stringify(mistake);
      play([{ error: new Error('boom') }]);
      const { conversation } = await start(corrected);
      await streamTurn(corrected, conversation._id, { text: '我不有钱。' });
      expect(await ConversationTurnModel.countDocuments()).toBe(1);
    });
  });

  describe('a client that goes away', () => {
    it('aborts the model call and drops the exchange', async () => {
      let sawAbort = false;
      const hanging = createApp({
        conversations: {
          llm: {
            stream(_params, { onText, signal } = {}) {
              onText?.('你');
              return new Promise((_resolve, reject) => {
                signal?.addEventListener('abort', () => {
                  sawAbort = true;
                  reject(signal.reason);
                });
              });
            },
          },
          dailyLimit: 3,
          monthlyBudgetUsd: 15,
        },
      });
      const server = hanging.listen(0);
      try {
        const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        const signUp = await fetch(`${base}/api/auth/sign-up`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            email: 'leaver@example.com',
            password: 'long enough',
          }),
        });
        const cookie = signUp.headers.getSetCookie()[0]!.split(';')[0]!;
        const headers = { 'content-type': 'application/json', cookie };
        const created = await fetch(`${base}/api/conversations`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ scenarioId: 'c1-0001' }),
        });
        const { conversation } = (await created.json()) as ConversationResponse;

        const controller = new AbortController();
        const res = await fetch(
          `${base}/api/conversations/${conversation._id}/turns`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ text: '你好' }),
            signal: controller.signal,
          },
        );
        const reader = res.body!.getReader();
        let seen = '';
        while (!seen.includes('"delta"')) {
          const { value, done } = await reader.read();
          if (done) break;
          seen += new TextDecoder().decode(value);
        }
        controller.abort();

        for (let i = 0; i < 50 && !sawAbort; i++) {
          await new Promise((r) => setTimeout(r, 20));
        }
        expect(sawAbort).toBe(true);
        let log = await LlmCallModel.findOne().lean();
        for (let i = 0; i < 50 && log?.status === 'pending'; i++) {
          await new Promise((r) => setTimeout(r, 20));
          log = await LlmCallModel.findOne().lean();
        }
        expect(log?.status).toBe('aborted');
        // Only the opening is left.
        expect(await ConversationTurnModel.countDocuments()).toBe(1);
      } finally {
        server.close();
      }
    });
  });

  describe('limits', () => {
    it('stops at the daily limit, counting failed attempts', async () => {
      play([{ text: ['一'] }, { error: new Error('boom') }, { text: ['三'] }]);
      const { conversation } = await start();
      for (let i = 0; i < 3; i++) {
        await streamTurn(agent, conversation._id, { text: '你好' });
      }
      const res = await agent
        .post(`/api/conversations/${conversation._id}/turns`)
        .send({ text: '你好' });
      expect(res.status).toBe(429);
      expect(res.body.error).toMatch(/all 3 messages/);
      expect((await agent.get('/api/conversations/limits')).body).toEqual({
        used: 3,
        dailyLimit: 3,
        unavailable: expect.stringMatching(/all 3 messages/),
      });
    });

    it('is unavailable without an LLM, or once the month’s budget is spent', async () => {
      const { conversation } = await start();
      const off = request.agent(
        createApp({
          conversations: { llm: null, dailyLimit: 3, monthlyBudgetUsd: 15 },
        }),
      );
      await off
        .post('/api/auth/sign-up')
        .send({ email: 'offline-talker@example.com', password: 'long enough' });
      expect(
        (await off.get('/api/conversations/limits')).body.unavailable,
      ).toMatch(/aren’t set up/);

      await LlmCallModel.create({
        userId: new mongoose.Types.ObjectId(),
        role: 'partner',
        model: 'm',
        promptVersion: '1',
        status: 'ok',
        costUsd: 14.99,
      });
      const res = await agent
        .post(`/api/conversations/${conversation._id}/turns`)
        .send({ text: '你好' });
      expect(res.status).toBe(503);
      expect(res.body.error).toMatch(/budget/);
    });
  });

  describe('finishing and the lesson report', () => {
    const calls: JsonCall[] = [];
    let analystText: string | Error = '';
    const analyst: JsonLlm = {
      async create(params) {
        calls.push(params);
        if (analystText instanceof Error) throw analystText;
        return {
          content: [{ type: 'text', text: analystText }],
          usage: { input_tokens: 3000, output_tokens: 800 },
          stop_reason: 'end_turn',
        };
      },
    };
    const reported = request.agent(
      createApp({ conversations: { ...options, analyst } }),
    );
    const analysis = {
      summary: 'You ordered a drink.',
      strengths: ['Used 想 correctly'],
      focus: 'Try a longer sentence.',
      grammarTargets: [
        {
          grammarPoint: 'g1-005',
          outcome: 'used-well',
          evidence: '我想喝茶',
          note: 'Good use of 想.',
        },
      ],
      errorPatterns: [],
      recommendedWords: [
        { wordId: 'hsk30-00001', reason: 'You asked for it.' },
        { wordId: 'hsk30-99999', reason: 'Not a real word.' },
      ],
      nextScenario: { scenarioId: 'c1-0002', reason: 'Something new.' },
    };

    beforeAll(async () => {
      await ConversationScenarioModel.create({
        ...scenario,
        _id: 'c1-0002',
        title: 'At the market',
      });
      await reported
        .post('/api/auth/sign-up')
        .send({ email: 'reporter@example.com', password: 'long enough' });
    });
    afterAll(async () => {
      await ConversationScenarioModel.deleteOne({ _id: 'c1-0002' });
    });
    beforeEach(() => {
      calls.length = 0;
      analystText = JSON.stringify(analysis);
    });

    /** A conversation with one exchange, finished. */
    async function finished() {
      play([{ text: ['好的！'] }]);
      const { conversation } = await start(reported);
      await streamTurn(reported, conversation._id, { text: '我想喝茶。' });
      await reported.post(`/api/conversations/${conversation._id}/finish`);
      return conversation._id as string;
    }

    it('won’t finish a conversation with no messages in it', async () => {
      const { conversation } = await start(reported);
      const res = await reported.post(
        `/api/conversations/${conversation._id}/finish`,
      );
      expect(res.status).toBe(409);
      expect(
        (await reported.get(`/api/conversations/${conversation._id}`)).body
          .conversation.status,
      ).toBe('active');
    });

    it('finishes a conversation, after which it takes no more messages', async () => {
      play([{ text: ['好的！'] }]);
      const { conversation } = await start(reported);
      await streamTurn(reported, conversation._id, { text: '我想喝茶。' });
      const res = await reported.post(
        `/api/conversations/${conversation._id}/finish`,
      );
      expect(res.status).toBe(200);
      expect(res.body.conversation.status).toBe('finished');
      expect(res.body.report).toBeNull();
      // Finishing again changes nothing.
      expect(
        (await reported.post(`/api/conversations/${conversation._id}/finish`))
          .body.conversation.status,
      ).toBe('finished');
      const after = await streamTurn(reported, conversation._id, {
        text: '你好',
      });
      expect(after.status).toBe(409);
      expect(after.body).toMatch(/finished/);
    });

    it('writes the report from the transcript, checks it, and keeps it', async () => {
      const id = await finished();
      const res = await reported.post(`/api/conversations/${id}/report`);
      expect(res.status).toBe(200);
      const report = res.body.report as ConversationReport;
      expect(report).toMatchObject({
        model: 'claude-sonnet-5-5',
        summary: 'You ordered a drink.',
        focus: 'Try a longer sentence.',
        strengths: ['Used 想 correctly'],
      });
      expect(report.stats).toMatchObject({
        learnerMessages: 1,
        learnerCharacters: 4,
        // No corrector in this app.
        uncheckedMessages: 1,
      });
      expect(report.grammarTargets).toEqual([
        {
          grammarPoint: 'g1-005',
          title: 'Helper verbs 想 and 要',
          outcome: 'used-well',
          mistakes: 0,
          evidence: '我想喝茶',
          note: 'Good use of 想.',
        },
      ]);
      // The invented word is dropped; 茶 is one of the scenario's words.
      expect(report.recommendedWords).toEqual([
        {
          wordId: 'hsk30-00001',
          simplified: '茶',
          pinyin: 'chá',
          gloss: 'thing',
          level: 1,
          reason: 'You asked for it.',
        },
      ]);
      expect(report.nextScenario).toMatchObject({
        scenarioId: 'c1-0002',
        title: 'At the market',
      });

      // The model saw the transcript, and only the offered words.
      expect(calls).toHaveLength(1);
      const prompt = calls[0].messages[0].content;
      expect(prompt).toContain('Learner: 我想喝茶。');
      expect(prompt).toContain('hsk30-00001 | 茶 chá');
      expect(prompt).not.toContain('Secret');

      const log = await LlmCallModel.findOne({ role: 'analyst' }).lean();
      expect(log).toMatchObject({ status: 'ok', model: 'claude-sonnet-5-5' });
      expect(log!.costUsd).toBeCloseTo((3000 * 2 + 800 * 10) / 1e6);

      // Asking again, or reading the conversation, gives the same report
      // without another call.
      const again = await reported.post(`/api/conversations/${id}/report`);
      expect(again.body.report).toEqual(res.body.report);
      expect(
        (await reported.get(`/api/conversations/${id}`)).body.report,
      ).toEqual(res.body.report);
      expect(calls).toHaveLength(1);
    });

    it('needs the conversation to be finished first', async () => {
      const { conversation } = await start(reported);
      const res = await reported.post(
        `/api/conversations/${conversation._id}/report`,
      );
      expect(res.status).toBe(409);
      expect(calls).toHaveLength(0);
    });

    it('keeps reports private to their user', async () => {
      const id = await finished();
      const other = request.agent(app);
      await other
        .post('/api/auth/sign-up')
        .send({ email: 'other-reporter@example.com', password: 'long enough' });
      expect((await other.post(`/api/conversations/${id}/finish`)).status).toBe(
        404,
      );
      expect((await other.post(`/api/conversations/${id}/report`)).status).toBe(
        404,
      );
    });

    it('can be retried after the analyst fails, and a failure costs nothing it didn’t spend', async () => {
      const id = await finished();
      analystText = new Error('overloaded');
      const failed = await reported.post(`/api/conversations/${id}/report`);
      expect(failed.status).toBe(502);
      expect(failed.body.error).toMatch(/try again/);
      expect(
        (await reported.get(`/api/conversations/${id}`)).body.report,
      ).toBeNull();
      expect(
        await LlmCallModel.findOne({ role: 'analyst' }).lean(),
      ).toMatchObject({ status: 'failed', error: 'overloaded' });

      analystText = JSON.stringify(analysis);
      const retried = await reported.post(`/api/conversations/${id}/report`);
      expect(retried.status).toBe(200);
      expect(retried.body.report.summary).toBe('You ordered a drink.');
      expect(await LlmCallModel.countDocuments({ role: 'analyst' })).toBe(2);
    });

    it('fails, and charges what the call cost, when the reply is unusable', async () => {
      const id = await finished();
      analystText = JSON.stringify({ ...analysis, summary: '' });
      const res = await reported.post(`/api/conversations/${id}/report`);
      expect(res.status).toBe(502);
      const log = await LlmCallModel.findOne({ role: 'analyst' }).lean();
      expect(log).toMatchObject({ status: 'failed' });
      expect(log!.costUsd).toBeGreaterThan(0);
    });

    it('doesn’t start a second report while one is being written', async () => {
      const id = await finished();
      const pending = {
        userId: new mongoose.Types.ObjectId(),
        conversationId: id,
        role: 'analyst',
        model: 'm',
        promptVersion: '1',
        status: 'pending',
      };
      const call = await LlmCallModel.create(pending);
      const res = await reported.post(`/api/conversations/${id}/report`);
      expect(res.status).toBe(409);
      expect(calls).toHaveLength(0);

      // One left by a server that died doesn’t block it for good.
      await LlmCallModel.collection.updateOne(
        { _id: call._id },
        { $set: { createdAt: new Date(Date.now() - 10 * 60 * 1000) } },
      );
      expect(
        (await reported.post(`/api/conversations/${id}/report`)).status,
      ).toBe(200);
    });

    it('is unavailable without an analyst, or once the month’s budget is spent', async () => {
      const id = await finished();
      // The app under test has none.
      const { conversation } = await start();
      await ConversationModel.updateOne(
        { _id: conversation._id },
        { status: 'finished', turns: 1 },
      );
      const none = await agent.post(
        `/api/conversations/${conversation._id}/report`,
      );
      expect(none.status).toBe(503);
      expect(none.body.error).toMatch(/aren’t set up/);

      await LlmCallModel.create({
        userId: new mongoose.Types.ObjectId(),
        role: 'partner',
        model: 'm',
        promptVersion: '1',
        status: 'ok',
        costUsd: 14.99,
      });
      const broke = await reported.post(`/api/conversations/${id}/report`);
      expect(broke.status).toBe(503);
      expect(broke.body.error).toMatch(/budget/);
      expect(calls).toHaveLength(0);
    });
  });

  describe('usage', () => {
    const user = request.agent(app);
    beforeAll(async () => {
      await user
        .post('/api/auth/sign-up')
        .send({ email: 'usage@example.com', password: 'long enough' });
    });

    const call = (
      userId: unknown,
      role: string,
      status: string,
      costUsd: number,
      usage: object | null = null,
    ) =>
      LlmCallModel.create({
        userId,
        role,
        model: role === 'corrector' ? 'claude-haiku-5-5' : 'claude-sonnet-5-5',
        promptVersion: '1',
        status,
        costUsd,
        usage,
      });
    const used = (latencyMs: number) => ({
      inputTokens: 1000,
      outputTokens: 100,
      cacheReadTokens: 500,
      latencyMs,
    });

    it('totals the user’s calls this month by role and model, and the month’s spend', async () => {
      const me = (await UserModel.findOne({ email: 'usage@example.com' }))!._id;
      const someone = new mongoose.Types.ObjectId();
      await call(me, 'partner', 'ok', 0.01, used(4000));
      await call(me, 'partner', 'ok', 0.02, used(6000));
      await call(me, 'partner', 'failed', 0.005, used(1000));
      await call(me, 'corrector', 'ok', 0.0002, used(1500));
      await call(me, 'analyst', 'ok', 0.01, used(5000));
      await call(me, 'analyst', 'pending', 0);
      await call(someone, 'partner', 'ok', 0.5, used(4000));
      // Last month: out of this month’s totals (and out of the 24 hours).
      const old = await call(me, 'partner', 'ok', 7, used(4000));
      await LlmCallModel.collection.updateOne(
        { _id: old._id },
        { $set: { createdAt: new Date(Date.now() - 45 * 24 * 3600 * 1000) } },
      );

      const res = await user.get('/api/conversations/usage');
      expect(res.status).toBe(200);
      const body = res.body as ConversationUsage;
      expect(
        body.month.map((r) => [r.role, r.model, r.calls, r.failed]),
      ).toEqual([
        ['analyst', 'claude-sonnet-5-5', 2, 0],
        ['corrector', 'claude-haiku-5-5', 1, 0],
        ['partner', 'claude-sonnet-5-5', 3, 1],
      ]);
      const partner = body.month.find((r) => r.role === 'partner')!;
      expect(partner).toMatchObject({
        costUsd: 0.035,
        inputTokens: 3000,
        outputTokens: 300,
        cacheReadTokens: 1500,
        // Over the three calls that have a latency.
        avgLatencyMs: 3667,
      });
      // The pending analyst call has no usage yet.
      expect(body.month.find((r) => r.role === 'analyst')!.avgLatencyMs).toBe(
        5000,
      );
      expect(body.reportsLast24h).toBe(1);
      expect(body.limits).toMatchObject({ used: 3, dailyLimit: 3 });
      // Everyone’s spending this month, but not last month’s.
      expect(body.spend.monthUsd).toBeCloseTo(
        0.01 + 0.02 + 0.005 + 0.0002 + 0.01 + 0.5,
      );
      expect(body.spend.budgetUsd).toBe(15);
      // Nothing of anyone else’s calls.
      expect(JSON.stringify(body)).not.toContain(String(someone));
    });

    it('is empty for a user who hasn’t used it', async () => {
      const fresh = request.agent(app);
      await fresh
        .post('/api/auth/sign-up')
        .send({ email: 'unused@example.com', password: 'long enough' });
      const res = await fresh.get('/api/conversations/usage');
      expect(res.body.month).toEqual([]);
      expect(res.body.reportsLast24h).toBe(0);
    });
  });
});
