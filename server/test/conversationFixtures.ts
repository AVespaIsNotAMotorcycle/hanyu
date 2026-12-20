import type {
  CardSchedule,
  CardSummary,
  ConversationScenario,
  GrammarPoint,
  HskLevel,
  WordNote,
} from '@hanyu/shared';
import { buildContentIndex } from '../src/conversation/content.js';
import type { LearnerState } from '../src/conversation/learner.js';
import type { ToolContext } from '../src/conversation/tools.js';

// A few words, grammar points, and a learner, for testing the conversation tools and partner.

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

export const words = [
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

export const grammar: GrammarPoint[] = [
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

export const content = buildContentIndex(words, grammar);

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

export const learner: LearnerState = {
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

export const scenario: ConversationScenario = {
  _id: 'c2-0001',
  level: 2,
  title: 'Drinks',
  theme: 'Ordering drinks',
  setup: 'You work at a tea shop.',
  grammarTargets: ['g2-001'],
  targetWords: [words[2]!._id],
  names: ['小明'],
  opening: '你好！你想喝什么？',
  verification: { tokens: 4, atOrBelowLevel: 4, share: 1, offLevel: [] },
};

export const ctx: ToolContext = { content, learner, scenario };
