import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ConversationScenario,
  GrammarPoint,
  WordNote,
} from '@hanyu/shared';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadContentIndex } from '../src/conversation/content.js';
import { loadLearnerState } from '../src/conversation/learner.js';
import { seedConversations } from '../src/passages.js';
import {
  ConversationModel,
  ConversationScenarioModel,
  ConversationTurnModel,
  GrammarPointModel,
  ReviewLogModel,
  TranslationGradingModel,
  UserModel,
  WordModel,
} from '../src/models/index.js';
import { dropTestDatabase } from './testDatabase.js';

// Integration tests: set MONGODB_TEST_URI (e.g. mongodb://localhost:27017) to run.
const uri = process.env.MONGODB_TEST_URI;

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
    definitions: ['thing'],
    zipf: 5,
    levelOrder: 1,
    cedictMatch: 'exact',
  }) as WordNote;

describe.skipIf(!uri)('conversation state', () => {
  beforeAll(async () => {
    await mongoose.connect(uri!, {
      dbName: `hanyu-test-conversation-state-${process.pid}`,
    });
    await Promise.all([ConversationModel.init(), ConversationTurnModel.init()]);
    await WordModel.insertMany([
      word('hsk30-00001', '茶', 1),
      word('hsk30-00002', '水', 1),
      word('hsk30-00003', '茶', 2),
    ]);
    await GrammarPointModel.create({
      _id: 'g1-001',
      level: 1,
      order: 1,
      category: '词类',
      title: 'Degree adverbs',
      explanation: 'Words like 很.',
    } satisfies Partial<GrammarPoint>);
  });

  afterAll(async () => {
    await dropTestDatabase();
  });

  it('loads the content index with each form’s lowest level', async () => {
    const content = await loadContentIndex();
    expect(content.words).toHaveLength(3);
    expect(content.wordLevels.get('茶')).toBe(1);
    expect(content.wordsByForm.get('茶')?.map((w) => w.level)).toEqual([1, 2]);
    expect(content.grammarById.get('g1-001')?.title).toBe('Degree adverbs');
    expect(content.segmenter.has('水')).toBe(true);
  });

  it('loads a learner’s cards, settings, and errors from their own data', async () => {
    const user = await UserModel.create({
      email: 'state@example.com',
      passwordHash: 'x',
      settings: { levels: [1, 2], addedWords: ['hsk30-00002'] },
    });
    const other = await UserModel.create({
      email: 'other@example.com',
      passwordHash: 'x',
    });
    const reviewedAt = new Date('2026-12-10T10:00:00Z');
    await ReviewLogModel.insertMany([
      {
        _id: 'a1',
        userId: user._id,
        cardKey: 'word:hsk30-00001:pinyin',
        rating: 3,
        reviewedAt,
      },
      // Another learner's card, and a handwriting card, aren't this user's words.
      {
        _id: 'a2',
        userId: other._id,
        cardKey: 'word:hsk30-00002:pinyin',
        rating: 3,
        reviewedAt,
      },
      {
        _id: 'a3',
        userId: user._id,
        cardKey: 'character:茶:handwriting',
        rating: 3,
        reviewedAt,
      },
    ]);
    const grading = (userId: unknown, direction: string, at: string) => ({
      userId,
      passageId: 't1-0001',
      paragraph: 1,
      direction,
      source: 's',
      reference: 'r',
      translation: 't',
      status: 'graded',
      model: 'm',
      promptVersion: '1',
      createdAt: new Date(at),
      result: {
        errors: [
          {
            criterion: 'grammar',
            severity: 'major',
            translationSpan: '我喝了茶每天',
            sourceSpan: '',
            explanation: 'Time words go before the verb.',
            suggestion: '我每天喝茶',
          },
        ],
      },
    });
    await TranslationGradingModel.insertMany([
      grading(user._id, 'en-zh', '2026-12-01T09:00:00Z'),
      // Chinese → English gradings are about their English, not their Chinese.
      grading(user._id, 'zh-en', '2026-12-02T09:00:00Z'),
      grading(other._id, 'en-zh', '2026-12-03T09:00:00Z'),
    ]);
    const conversation = await ConversationModel.create({
      userId: user._id,
      scenarioId: 'c1-0001',
    });
    await ConversationTurnModel.create({
      conversationId: conversation._id,
      userId: user._id,
      index: 0,
      role: 'learner',
      text: '我很喜欢茶了',
      corrections: [
        {
          category: 'grammar',
          severity: 'minor',
          span: '了',
          start: 5,
          explanation: 'No 了 for a habit.',
          suggestion: '我很喜欢茶',
          grammarPoint: null,
        },
      ],
    });

    const state = await loadLearnerState(user);
    expect(state.levels).toEqual([1, 2]);
    expect(state.addedWords).toEqual(['hsk30-00002']);
    expect([...state.wordCards.keys()]).toEqual(['hsk30-00001']);
    // Newest first: the conversation correction was made now, the grading earlier.
    expect(state.errors.map((e) => [e.source, e.span])).toEqual([
      ['conversation', '了'],
      ['translation', '我喝了茶每天'],
    ]);
  });

  describe('seeding scenarios', () => {
    const scenario = (id: string, share = 1): ConversationScenario => ({
      _id: id,
      level: 1,
      title: 'Ordering a drink',
      theme: 'A tea shop',
      setup: 'You work at a tea shop.',
      grammarTargets: ['g1-001'],
      targetWords: [],
      names: [],
      opening: '你好！',
      verification: { tokens: 1, atOrBelowLevel: 1, share, offLevel: [] },
    });
    let dir: string;
    beforeAll(async () => {
      dir = await mkdtemp(path.join(os.tmpdir(), 'scenarios-'));
    });
    afterAll(() => rm(dir, { recursive: true, force: true }));

    async function write(s: ConversationScenario) {
      await mkdir(path.join(dir, 'hsk1'), { recursive: true });
      await writeFile(
        path.join(dir, 'hsk1', `${s._id}.json`),
        JSON.stringify(s),
      );
    }

    it('loads scenarios without an answer key, and refuses ones below the level share', async () => {
      await write(scenario('c1-0001'));
      const log = () => {};
      expect(await seedConversations({ dir, log })).toMatchObject({
        loaded: 1,
      });
      expect((await ConversationScenarioModel.findById('c1-0001'))?.title).toBe(
        'Ordering a drink',
      );
      // Unchanged files are skipped.
      expect(await seedConversations({ dir, log })).toMatchObject({
        skipped: true,
      });
      await write(scenario('c1-0002', 0.5));
      await expect(seedConversations({ dir, log })).rejects.toThrow(
        /fails the level check/,
      );
    });
  });

  describe('conversation turns', () => {
    it('are written once, with only the corrections settable later', async () => {
      const userId = new mongoose.Types.ObjectId();
      const conversation = await ConversationModel.create({
        userId,
        scenarioId: 'c1-0002',
      });
      const turn = await ConversationTurnModel.create({
        conversationId: conversation._id,
        userId,
        index: 0,
        role: 'learner',
        text: '你好',
      });
      expect(turn.corrections).toEqual([]);

      await ConversationTurnModel.updateOne(
        { _id: turn._id },
        { text: 'changed', corrections: [{ span: '你' }] },
      );
      const stored = await ConversationTurnModel.findById(turn._id).lean();
      expect(stored?.text).toBe('你好');
      expect(stored?.corrections).toEqual([{ span: '你' }]);
    });

    it('refuse a second turn at the same position', async () => {
      const userId = new mongoose.Types.ObjectId();
      const conversation = await ConversationModel.create({
        userId,
        scenarioId: 'c1-0003',
      });
      const make = () =>
        ConversationTurnModel.create({
          conversationId: conversation._id,
          userId,
          index: 0,
          role: 'partner',
          text: '你好！',
        });
      await make();
      await expect(make()).rejects.toThrow(/duplicate key/);
    });
  });
});
