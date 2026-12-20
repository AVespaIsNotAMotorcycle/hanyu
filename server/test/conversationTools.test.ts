import type {
  CardSchedule,
  CardSummary,
  GrammarPoint,
  HskLevel,
  WordNote,
} from '@hanyu/shared';
import { describe, expect, it } from 'vitest';
import { buildContentIndex } from '../src/conversation/content.js';
import type { LearnerState } from '../src/conversation/learner.js';
import {
  CONVERSATION_TOOLS,
  runTool,
  type ToolContext,
} from '../src/conversation/tools.js';

let hskId = 0;
function word(
  simplified: string,
  pinyin: string,
  level: HskLevel,
  definitions: string[],
  levelOrder = hskId + 1,
): WordNote {
  hskId++;
  return {
    _id: `hsk30-${String(hskId).padStart(5, '0')}`,
    hskId,
    level,
    levelLabel: String(level),
    simplified,
    traditional: simplified,
    traditionalVariants: [],
    homograph: null,
    pinyin,
    citationPinyin: pinyin,
    alternatePinyin: [],
    syllables: null,
    partsOfSpeech: ['v'],
    definitions,
    zipf: 5,
    levelOrder,
    characters: [...simplified],
    cedictMatch: 'exact',
  };
}

const words = [
  word('我', 'wǒ', 1, ['I', 'me']),
  word('喝', 'hē', 1, ['to drink']),
  word('茶', 'chá', 1, ['tea']),
  word('水', 'shuǐ', 1, ['water']),
  word('喜欢', 'xǐhuan', 1, ['to like']),
  word('咖啡', 'kāfēi', 2, ['coffee']),
  word('比', 'bǐ', 2, ['to compare', 'than']),
  word('博物馆', 'bówùguǎn', 4, ['museum']),
  word('去', 'qù', 1, ['to go']),
];
const [wo, he, cha, , , kafei] = words as [
  WordNote,
  WordNote,
  WordNote,
  WordNote,
  WordNote,
  WordNote,
];

const grammar: GrammarPoint[] = [
  {
    _id: 'g1-001',
    level: 1,
    order: 1,
    category: '词类',
    name: '副词',
    item: '程度副词',
    content: '很、太',
    title: 'Degree adverbs',
    explanation: 'Words like 很 and 太 go before adjectives.',
  },
  {
    _id: 'g2-001',
    level: 2,
    order: 1,
    category: '句型',
    name: '比较句',
    item: '',
    content: '比',
    title: 'Comparisons with 比',
    explanation: 'A 比 B + adjective: A is more adjective than B.',
  },
  {
    _id: 'g4-001',
    level: 4,
    order: 1,
    category: '句型',
    name: '把字句',
    item: '',
    content: '把',
    title: 'The 把 construction',
    explanation: 'Moves the object before the verb.',
  },
];

const content = buildContentIndex(words, grammar);

function card(
  id: string,
  { phase = 'review', leech = false }: { phase?: string; leech?: boolean } = {},
): [string, CardSummary] {
  return [
    id,
    {
      key: `word:${id}:pinyin`,
      introducedAt: new Date('2026-12-01T10:00:00Z'),
      leech,
      schedule: {
        phase,
        due: new Date('2026-12-20T10:00:00Z'),
        stability: 5,
        difficulty: 5,
        scheduledDays: 3,
        learningStep: 0,
        reps: 3,
        lapses: leech ? 4 : 0,
        lastReview: new Date('2026-12-10T10:00:00Z'),
      } as CardSchedule,
    },
  ];
}

const learner: LearnerState = {
  levels: [1],
  addedWords: [kafei._id],
  // Started: 我, 喝 (a leech), 茶 (still being learned).
  wordCards: new Map([
    card(wo._id),
    card(he._id, { leech: true }),
    card(cha._id, { phase: 'learning' }),
  ]),
  errors: [
    {
      source: 'conversation',
      category: 'grammar',
      severity: 'major',
      span: '我很喜欢喝茶了',
      explanation: '了 doesn’t belong in a habitual statement.',
      suggestion: '我很喜欢喝茶',
      at: new Date('2026-12-15T09:00:00Z'),
    },
    {
      source: 'translation',
      category: 'accuracy',
      severity: 'minor',
      span: '买',
      explanation: 'You wrote 买 (buy) where 卖 (sell) was meant.',
      suggestion: '卖',
      at: new Date('2026-12-01T09:00:00Z'),
    },
  ],
};

const ctx: ToolContext = {
  content,
  learner,
  scenario: { level: 2, grammarTargets: ['g2-001'], names: ['小明'] },
};

const call = (name: string, input: unknown) => {
  const result = runTool(ctx, name, input);
  return { ...result, data: JSON.parse(result.content) };
};

describe('CONVERSATION_TOOLS', () => {
  it('declares strict tools with closed schemas', () => {
    expect(CONVERSATION_TOOLS.map((t) => t.name)).toEqual([
      'get_known_vocabulary',
      'lookup_word',
      'get_grammar_point',
      'find_grammar_points',
      'get_learner_errors',
      'check_level',
    ]);
    for (const tool of CONVERSATION_TOOLS) {
      expect(tool.strict).toBe(true);
      expect(tool.input_schema.additionalProperties).toBe(false);
    }
  });
});

describe('get_known_vocabulary', () => {
  it('lists learned words, struggling ones first', () => {
    const { data, isError } = call('get_known_vocabulary', {
      scope: 'learned',
    });
    expect(isError).toBe(false);
    expect(data.total).toBe(3);
    expect(
      data.words.map((w: { word: string; state: string }) => [w.word, w.state]),
    ).toEqual([
      ['喝', 'leech'],
      ['茶', 'learning'],
      ['我', 'known'],
    ]);
    expect(data.words[0]).toMatchObject({
      pinyin: 'hē',
      meaning: 'to drink',
      level: 1,
    });
  });

  it('filters by keyword and honors the limit', () => {
    const drink = call('get_known_vocabulary', {
      scope: 'learned',
      query: 'DRINK',
    });
    expect(drink.data.words.map((w: { word: string }) => w.word)).toEqual([
      '喝',
    ]);
    const one = call('get_known_vocabulary', { scope: 'learned', limit: 1 });
    expect(one.data.words).toHaveLength(1);
    expect(one.data.total).toBe(3);
  });

  it('lists upcoming words: added ones first, then the enabled levels', () => {
    const { data } = call('get_known_vocabulary', { scope: 'next' });
    // 咖啡 was added (level 2, not enabled); the level 1 words follow.
    expect(data.words.map((w: { word: string }) => w.word)).toEqual([
      '咖啡',
      '水',
      '喜欢',
      '去',
    ]);
  });

  it('rejects a bad scope or limit without throwing', () => {
    const bad = call('get_known_vocabulary', { scope: 'everything' });
    expect(bad.isError).toBe(true);
    expect(bad.data.error).toMatch(/scope/);
    expect(
      call('get_known_vocabulary', { scope: 'learned', limit: 0 }).isError,
    ).toBe(true);
  });
});

describe('lookup_word', () => {
  it('reports each word’s status for this learner', () => {
    const { data } = call('lookup_word', {
      words: ['茶', '水', '咖啡', '博物馆'],
    });
    expect(
      data.results.map((r: { word: string; status: string }) => [
        r.word,
        r.status,
      ]),
    ).toEqual([
      ['茶', 'started'],
      ['水', 'upcoming'],
      ['咖啡', 'upcoming'], // added
      ['博物馆', 'above-level'],
    ]);
    expect(data.results[0].entries[0]).toMatchObject({
      pinyin: 'chá',
      meaning: 'tea',
    });
  });

  it('breaks a non-HSK word into HSK words', () => {
    const { data } = call('lookup_word', { words: ['喝茶水'] });
    expect(data.results[0].status).toBe('not-hsk');
    expect(data.results[0].parts).toEqual([
      { word: '喝', status: 'started', level: 1 },
      { word: '茶', status: 'started', level: 1 },
      { word: '水', status: 'upcoming', level: 1 },
    ]);
  });

  it('validates the word list', () => {
    expect(call('lookup_word', { words: [] }).isError).toBe(true);
    expect(call('lookup_word', { words: [3] }).isError).toBe(true);
    expect(
      call('lookup_word', { words: Array.from({ length: 11 }, () => '我') })
        .isError,
    ).toBe(true);
  });
});

describe('grammar tools', () => {
  it('returns one point with its explanation and whether it is a target', () => {
    const { data } = call('get_grammar_point', { id: 'g2-001' });
    expect(data).toMatchObject({
      id: 'g2-001',
      title: 'Comparisons with 比',
      chinese: '比较句 · 比',
      target: true,
    });
    expect(data.explanation).toMatch(/more adjective/);
  });

  it('tells the model when an id is unknown', () => {
    const missing = call('get_grammar_point', { id: 'g9-999' });
    expect(missing.isError).toBe(true);
    expect(missing.data.error).toMatch(/g9-999/);
  });

  it('searches up to the scenario level, targets first', () => {
    const all = call('find_grammar_points', {});
    // The scenario is level 2, so the level 4 point is left out.
    expect(all.data.points.map((p: { id: string }) => p.id)).toEqual([
      'g2-001',
      'g1-001',
    ]);
    const byQuery = call('find_grammar_points', { query: 'adjective' });
    expect(byQuery.data.points.map((p: { id: string }) => p.id)).toEqual([
      'g2-001',
      'g1-001',
    ]);
    expect(
      call('find_grammar_points', { query: '把', level: 4 }).data.points,
    ).toHaveLength(1);
  });
});

describe('get_learner_errors', () => {
  it('returns recent mistakes, newest first', () => {
    const { data } = call('get_learner_errors', {});
    expect(data.total).toBe(2);
    expect(data.errors[0]).toMatchObject({
      source: 'conversation',
      wrote: '我很喜欢喝茶了',
      date: '2026-12-15',
    });
    expect(call('get_learner_errors', { limit: 1 }).data.errors).toHaveLength(
      1,
    );
  });
});

describe('check_level', () => {
  it('measures a draft against the level and the learner’s own words', () => {
    // 我喝茶 is all learned; 喜欢 is HSK 1 but unstarted; 咖啡 is HSK 2.
    const learned = call('check_level', { text: '我喝茶。' });
    expect(learned.data).toMatchObject({
      levelShare: 1,
      learnedShare: 1,
      notYetLearned: [],
    });
    const stretch = call('check_level', { text: '我喜欢喝咖啡。' });
    expect(stretch.data.levelShare).toBe(1);
    expect(stretch.data.learnedShare).toBeLessThan(1);
    expect(stretch.data.notYetLearned).toEqual(
      expect.arrayContaining(['喜欢', '咖啡']),
    );
  });

  it('lists words above the scenario level, and counts names as known', () => {
    const { data } = call('check_level', { text: '小明去博物馆。' });
    expect(data.aboveLevel).toEqual(['博物馆']);
    expect(data.notYetLearned).not.toContain('小明');
  });

  it('needs text', () => {
    expect(call('check_level', { text: '  ' }).isError).toBe(true);
    expect(call('check_level', {}).isError).toBe(true);
  });
});

describe('runTool', () => {
  it('returns an error result for an unknown tool or non-object input', () => {
    expect(call('make_coffee', {}).isError).toBe(true);
    expect(call('lookup_word', 'tea').isError).toBe(true);
    expect(call('lookup_word', null).isError).toBe(true);
  });

  it('summarizes each call for the learner’s view', () => {
    expect(call('lookup_word', { words: ['茶', '水'] }).summary).toBe(
      'Looked up 茶、水',
    );
    expect(call('get_known_vocabulary', { scope: 'learned' }).summary).toBe(
      '3 learned words',
    );
  });
});
