import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Passage, WordNote } from '@hanyu/shared';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  GrammarPointModel,
  PassageModel,
  TranslationGradingModel,
  WordModel,
} from '../src/models/index.js';
import { seedPassages } from '../src/passages.js';
import { dropTestDatabase } from './testDatabase.js';

describe('passage routes without a session', () => {
  it.each(['/api/passages?level=1', '/api/passages/p1-0001', '/api/grammar'])(
    'GET %s requires a session',
    async (url) => {
      expect((await request(createApp()).get(url)).status).toBe(401);
    },
  );
});

// Integration tests: set MONGODB_TEST_URI (e.g. mongodb://localhost:27017) to run.
const uri = process.env.MONGODB_TEST_URI;

const passage = (id: string, overrides: Partial<Passage> = {}): Passage => ({
  _id: id,
  level: Number(id[1]) as 1,
  title: '买东西',
  titleEnglish: 'Shopping',
  text: '小明是大学生。\n\n他买了一本书。',
  names: ['小明'],
  grammar: [{ grammarId: 'g1-001', example: '第一天' }],
  questions: [
    {
      id: 'c1',
      type: 'choice',
      prompt: '小明是做什么的？',
      promptEnglish: 'What does Xiaoming do?',
      options: ['大学生', '老师', '医生', '学生'],
      answer: 0,
      explanation: 'He is a university student.',
    },
    {
      id: 'z1',
      type: 'cloze',
      sentence: '他买了一本＿＿。',
      answer: '书',
      alsoAccepted: [],
      hint: 'book',
    },
  ],
  tokens: [
    ['小明', '是', '大学生', '。'],
    ['他', '买', '了', '一', '本', '书', '。'],
  ],
  translation: ['Xiaoming is a university student.', 'He bought a book.'],
  verification: { tokens: 10, atOrBelowLevel: 10, share: 1, offLevel: [] },
  answerKeyCheck: {
    model: 'claude-sonnet-5-5',
    promptVersion: '1',
    checkedAt: '2026-10-17T00:00:00.000Z',
    passed: true,
    answers: [
      { questionId: 'c1', given: '大学生', agrees: true, alternatives: [] },
      { questionId: 'z1', given: '书', agrees: true, alternatives: [] },
    ],
    issues: [],
    costUsd: 0.01,
  },
  review: null,
  generation: {
    model: 'claude-sonnet-5-5',
    promptVersion: '1',
    generatedAt: '2026-10-17T00:00:00.000Z',
    attempts: 1,
    costUsd: 0.02,
  },
  ...overrides,
});

describe.skipIf(!uri)('passages', () => {
  let dir: string;
  const agent = request.agent(createApp());
  const quiet = () => {};

  async function write(p: Passage) {
    const levelDir = path.join(dir, `hsk${p.level}`);
    await mkdir(levelDir, { recursive: true });
    await writeFile(path.join(levelDir, `${p._id}.json`), JSON.stringify(p));
  }

  beforeAll(async () => {
    await mongoose.connect(uri!, {
      dbName: `hanyu-test-passages-${process.pid}`,
    });
    await agent
      .post('/api/auth/sign-up')
      .send({ email: 'reader@example.com', password: 'long enough' });
  });

  afterAll(async () => {
    await dropTestDatabase();
  });

  beforeEach(async () => {
    await PassageModel.deleteMany();
    await mongoose.connection.collection('datasetmeta').deleteMany({});
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = await mkdtemp(path.join(os.tmpdir(), 'hanyu-passages-'));
  });

  it('loads passage files, skipping unchanged ones, and prunes on request', async () => {
    await write(passage('p1-0001'));
    await write(passage('p1-0002', { title: '我的家' }));
    await write(passage('p2-0001'));

    expect(await seedPassages({ dir, log: quiet })).toMatchObject({
      loaded: 3,
    });
    expect(await PassageModel.countDocuments()).toBe(3);
    expect((await seedPassages({ dir, log: quiet })).skipped).toBe(true);

    await rm(path.join(dir, 'hsk2'), { recursive: true });
    expect(await seedPassages({ dir, log: quiet })).toMatchObject({
      loaded: 2,
      stale: 1,
    });
    await seedPassages({ dir, force: true, prune: true, log: quiet });
    expect(await PassageModel.countDocuments()).toBe(2);
  });

  it('refuses a passage that fails the level check', async () => {
    await write(
      passage('p1-0001', {
        verification: {
          tokens: 10,
          atOrBelowLevel: 8,
          share: 0.8,
          offLevel: ['博物馆'],
        },
      }),
    );
    await expect(seedPassages({ dir, log: quiet })).rejects.toThrow(
      /fails the level check/,
    );
    expect(await PassageModel.countDocuments()).toBe(0);
  });

  it('refuses passages that failed or skipped the answer-key check', async () => {
    const failed = passage('p1-0001');
    failed.answerKeyCheck!.passed = false;
    await write(failed);
    await expect(seedPassages({ dir, log: quiet })).rejects.toThrow(
      /failed the answer-key check/,
    );
    await write(passage('p1-0001', { answerKeyCheck: null }));
    await expect(seedPassages({ dir, log: quiet })).rejects.toThrow(
      /hasn't been checked; run npm run passages:check/,
    );
    expect(await PassageModel.countDocuments()).toBe(0);
  });

  it('works with no passages directory yet', async () => {
    expect(
      await seedPassages({ dir: path.join(dir, 'missing'), log: quiet }),
    ).toMatchObject({ loaded: 0 });
  });

  it('lists passages by level and serves one with its questions', async () => {
    await write(passage('p1-0002', { title: '我的家' }));
    await write(passage('p1-0001'));
    await write(passage('p2-0001'));
    await seedPassages({ dir, log: quiet });
    await GrammarPointModel.create({
      _id: 'g1-001',
      level: 1,
      order: 1,
      category: '语素',
      name: '前缀',
      item: '',
      content: '小—、第—',
      title: 'Prefixes',
      explanation: '小 (xiǎo, little) and 第 (dì, ordinal) go before a word.',
    });
    const word = (id: string, simplified: string, level: 1 | 2) =>
      ({
        _id: id,
        hskId: Number(id.slice(-5)),
        level,
        levelLabel: String(level),
        simplified,
        traditional: simplified,
        pinyin: 'x',
        citationPinyin: 'x1',
        zipf: 5,
        levelOrder: 1,
        cedictMatch: 'exact',
      }) as WordNote;
    await WordModel.insertMany([
      word('hsk30-00002', '本', 1),
      word('hsk30-00001', '本', 1),
      word('hsk30-00003', '书', 1),
      word('hsk30-00004', '大学生', 2),
      word('hsk30-00005', '咖啡', 2),
    ]);

    const list = await agent.get('/api/passages').query({ level: 1 });
    expect(list.status).toBe(200);
    expect(list.body.passages).toEqual([
      {
        _id: 'p1-0001',
        level: 1,
        format: 'passage',
        title: '买东西',
        titleEnglish: 'Shopping',
        length: 14,
        grammarIds: ['g1-001'],
        questionCount: 2,
        translatable: true,
        translationCount: expect.any(Number),
        // Names left out; homographs list every word with the form.
        vocabulary: [
          { text: '是', wordIds: [], count: 1 },
          { text: '大学生', wordIds: ['hsk30-00004'], count: 1 },
          { text: '他', wordIds: [], count: 1 },
          { text: '买', wordIds: [], count: 1 },
          { text: '了', wordIds: [], count: 1 },
          { text: '一', wordIds: [], count: 1 },
          { text: '本', wordIds: ['hsk30-00001', 'hsk30-00002'], count: 1 },
          { text: '书', wordIds: ['hsk30-00003'], count: 1 },
        ],
        progress: { answered: 0, correct: 0, translated: 0 },
      },
      expect.objectContaining({ _id: 'p1-0002', title: '我的家' }),
    ]);
    const all = await agent.get('/api/passages');
    expect(all.body.passages.map((p: Passage) => p._id)).toEqual([
      'p1-0001',
      'p1-0002',
      'p2-0001',
    ]);

    const one = await agent.get('/api/passages/p1-0001');
    expect(one.body.passage).toEqual({
      ...passage('p1-0001'),
      format: 'passage',
    });
    expect(one.body.progress).toEqual([]);
    expect(one.body.grammarPoints).toEqual([
      expect.objectContaining({ _id: 'g1-001', title: 'Prefixes' }),
    ]);
    // Every word a token could be, for tap-to-look-up.
    expect(one.body.words.map((w: WordNote) => w._id)).toEqual([
      'hsk30-00001',
      'hsk30-00002',
      'hsk30-00003',
      'hsk30-00004',
    ]);

    expect((await agent.get('/api/passages/p9-0001')).status).toBe(404);
    expect((await agent.get('/api/passages').query({ level: 0 })).status).toBe(
      400,
    );
  });

  it('lists only the grammar points passages exercise', async () => {
    await write(passage('p1-0001'));
    await seedPassages({ dir, log: quiet });
    const point = (id: string, order: number) => ({
      _id: id,
      level: 1,
      order,
      category: '语素',
      title: id,
      explanation: 'An explanation.',
    });
    await GrammarPointModel.deleteMany({});
    await GrammarPointModel.create([point('g1-001', 1), point('g1-002', 2)]);

    const { status, body } = await agent.get('/api/grammar');
    expect(status).toBe(200);
    expect(body.points.map((p: { _id: string }) => p._id)).toEqual(['g1-001']);
  });

  it('records answers and reports attempts and the best grade', async () => {
    await write(passage('p1-0001'));
    await seedPassages({ dir, log: quiet });
    const answer = (body: object) =>
      agent.post('/api/passages/p1-0001/answers').send(body);

    const wrong = await answer({
      questionId: 'c1',
      method: 'choice',
      correct: false,
    });
    expect(wrong.status).toBe(201);
    expect(wrong.body.progress).toMatchObject({
      questionId: 'c1',
      attempts: 1,
      correct: false,
    });
    await answer({ questionId: 'c1', method: 'choice', correct: true });
    // A later wrong answer doesn't lower the best grade.
    const again = await answer({
      questionId: 'c1',
      method: 'choice',
      correct: false,
    });
    expect(again.body.progress).toMatchObject({ attempts: 3, correct: true });
    await answer({ questionId: 'z1', method: 'handwriting', correct: false });

    const one = await agent.get('/api/passages/p1-0001');
    expect(one.body.progress).toEqual([
      expect.objectContaining({ questionId: 'c1', attempts: 3, correct: true }),
      expect.objectContaining({
        questionId: 'z1',
        attempts: 1,
        correct: false,
      }),
    ]);
    const list = await agent.get('/api/passages');
    expect(list.body.passages[0].progress).toEqual({
      answered: 2,
      correct: 1,
      translated: 0,
    });

    // Another user starts fresh.
    const other = request.agent(createApp());
    await other
      .post('/api/auth/sign-up')
      .send({ email: 'other-reader@example.com', password: 'long enough' });
    expect((await other.get('/api/passages/p1-0001')).body.progress).toEqual(
      [],
    );
  });

  it('counts paragraphs with a graded translation', async () => {
    await write({
      ...passage('p1-0001'),
      text: '第一段。\n\n第二段。',
      translation: ['One.', 'Two.'],
    });
    await seedPassages({ dir, log: quiet });
    const { user } = (await agent.get('/api/auth/me')).body;
    const grading = (paragraph: number, status: string) => ({
      userId: user.id,
      passageId: 'p1-0001',
      paragraph,
      source: '你好',
      reference: 'Hello',
      translation: 'Hi',
      status,
      model: 'test',
      promptVersion: 'test',
    });
    await TranslationGradingModel.create([
      grading(0, 'graded'),
      // A retry of the same paragraph, one that failed, and one out of range.
      grading(0, 'graded'),
      grading(1, 'failed'),
      grading(99, 'graded'),
    ]);
    const list = await agent.get('/api/passages');
    const [summary] = list.body.passages;
    expect(summary.translationCount).toBe(2);
    expect(summary.progress.translated).toBe(1);
  });

  it('rejects answers to unknown questions or in the wrong way', async () => {
    await write(passage('p1-0001'));
    await seedPassages({ dir, log: quiet });
    const answer = (id: string, body: object) =>
      agent.post(`/api/passages/${id}/answers`).send(body);
    expect(
      (
        await answer('p9-0001', {
          questionId: 'c1',
          method: 'choice',
          correct: true,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await answer('p1-0001', {
          questionId: 'x',
          method: 'choice',
          correct: true,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await answer('p1-0001', {
          questionId: 'c1',
          method: 'typed',
          correct: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await answer('p1-0001', {
          questionId: 'z1',
          method: 'typed',
          correct: 'yes',
        })
      ).status,
    ).toBe(400);
  });
});
