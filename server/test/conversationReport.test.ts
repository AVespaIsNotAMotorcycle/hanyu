import type { ConversationScenario, Correction } from '@hanyu/shared';
import { describe, expect, it } from 'vitest';
import {
  reportStats,
  wordRef,
  wordCandidates,
  wordsIn,
  type ReportTurn,
} from '../src/conversation/report.js';
import { content, learner } from './conversationFixtures.js';

// Words: 我 喝 茶 (started) 水 喜欢 咖啡 (added, so waiting) 比 去 博物馆 (HSK 4).
const scenario: Pick<ConversationScenario, 'level' | 'names' | 'targetWords'> =
  {
    level: 1,
    names: [],
    // 水 and 去.
    targetWords: ['hsk30-00004', 'hsk30-00009'],
  };

const fix: Correction = {
  category: 'word-choice',
  severity: 'major',
  span: '喝',
  start: 2,
  explanation: 'Use 去 for going to a place.',
  suggestion: '去',
  grammarPoint: null,
};

const turns: ReportTurn[] = [
  {
    role: 'partner',
    text: '你想喝茶吗？',
    corrections: [],
    correctionStatus: null,
  },
  {
    role: 'learner',
    text: '我想喝水，也喜欢比。',
    corrections: [],
    correctionStatus: 'checked',
  },
  {
    role: 'partner',
    text: '我们去吧。',
    corrections: [],
    correctionStatus: null,
  },
  {
    role: 'learner',
    text: '我喝博物馆。',
    corrections: [fix, { ...fix, severity: 'minor', category: 'naturalness' }],
    correctionStatus: 'checked',
  },
  { role: 'learner', text: '好', corrections: [], correctionStatus: 'failed' },
  { role: 'learner', text: '我', corrections: [], correctionStatus: null },
];

describe('wordsIn', () => {
  it('lists each HSK word once, in order, and skips what isn’t one', () => {
    expect(
      wordsIn('我喝茶，我也喝茶。', scenario, content).map((w) => w.simplified),
    ).toEqual(['我', '喝', '茶']);
  });
});

describe('reportStats', () => {
  const stats = reportStats(turns, scenario, content, learner);

  it('counts messages and hanzi', () => {
    expect(stats.learnerMessages).toBe(4);
    // 我想喝水也喜欢比 (8) + 我喝博物馆 (5) + 好 + 我.
    expect(stats.learnerCharacters).toBe(15);
    // 你想喝茶吗 (5) + 我们去吧 (4).
    expect(stats.partnerCharacters).toBe(9);
  });

  it('tells a clean message from a flawed one and from one that wasn’t checked', () => {
    expect(stats.cleanMessages).toBe(1);
    expect(stats.mistakeMessages).toBe(1);
    // One failed, one never ran.
    expect(stats.uncheckedMessages).toBe(2);
  });

  it('tallies mistakes by severity and category', () => {
    expect(stats.mistakes).toEqual({
      total: 2,
      major: 1,
      byCategory: {
        grammar: 0,
        'word-choice': 1,
        characters: 0,
        naturalness: 1,
      },
    });
  });

  it('counts the words the learner wrote, and those the partner hadn’t said first', () => {
    // 我 喝 水 喜欢 比 博物馆 (好 isn’t in the fixture).
    expect(stats.distinctWords).toBe(6);
    // 喝 was the partner’s, 我 wasn’t.
    expect(stats.ownWords).toBe(5);
  });

  it('lists the words they used but haven’t started', () => {
    // 我 and 喝 are started; 茶 wasn’t used.
    expect(stats.usedUnstarted.map((w) => w.simplified)).toEqual([
      '水',
      '喜欢',
      '比',
      '博物馆',
    ]);
    expect(stats.usedUnstarted[0]).toEqual({
      wordId: 'hsk30-00004',
      simplified: '水',
      pinyin: 'shuǐ',
      gloss: 'water',
      level: 1,
    });
  });
});

describe('wordCandidates', () => {
  const candidates = wordCandidates(turns, scenario, content, learner);
  const forms = candidates.map((w) => w.simplified);

  it('starts with words from the fixes, then the scenario’s, then those the learner reached for', () => {
    expect(forms).toEqual(['去', '水', '喜欢', '比']);
  });

  it('leaves out started and already-added words, and ones far above the level', () => {
    expect(forms).not.toContain('我');
    expect(forms).not.toContain('喝');
    // Waiting among the added words.
    expect(forms).not.toContain('咖啡');
    // HSK 4, for a level 1 scenario.
    expect(forms).not.toContain('博物馆');
  });

  it('gives each word with its meaning', () => {
    expect(candidates[0]).toMatchObject({
      simplified: '去',
      gloss: 'to go',
      level: 1,
    });
  });
});

describe('wordRef', () => {
  it('glosses a word with its first few senses, however the definitions are split', () => {
    const [cha] = content.words;
    expect(
      wordRef({
        ...cha,
        definitions: [
          'to think; to want to; to miss; to think (about)',
          'to suppose',
        ],
      }).gloss,
    ).toBe('to think; to want to; to miss');
  });
});
