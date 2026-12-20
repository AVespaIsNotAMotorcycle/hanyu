import { describe, expect, it } from 'vitest';
import {
  ANALYST_MODEL,
  ANALYST_PROMPT_VERSION,
  analyzeConversation,
  AnalystError,
  analystPrompt,
  parseAnalystReply,
  parseAnalystReplyDetailed,
  type AnalysisInput,
} from './analysis.js';
import type { Correction } from './conversation.js';
import type { JsonCall, JsonLlm } from './llm.js';

const mistake: Correction = {
  category: 'grammar',
  severity: 'major',
  span: '昨天',
  start: 4,
  explanation: 'Time words go before the verb.',
  suggestion: '昨天我去学校',
  grammarPoint: 'g1-020',
};

const input: AnalysisInput = {
  level: 1,
  title: 'A day out',
  theme: 'Talking about yesterday',
  transcript: [
    {
      role: 'partner',
      text: '你昨天做什么了？',
      corrections: [],
      checked: false,
    },
    {
      role: 'learner',
      text: '我去学校昨天。',
      corrections: [mistake],
      checked: true,
    },
    {
      role: 'partner',
      text: '你喜欢学校吗？',
      corrections: [],
      checked: false,
    },
    {
      role: 'learner',
      text: '我喜欢茶，也喜欢水。',
      corrections: [],
      checked: true,
    },
    { role: 'learner', text: '好的', corrections: [], checked: false },
  ],
  grammarTargets: [
    { id: 'g1-020', title: 'Negation' },
    { id: 'g1-030', title: 'Also: 也' },
    { id: 'g1-040', title: 'Degree adverbs' },
  ],
  wordCandidates: [
    {
      wordId: 'w1',
      simplified: '学校',
      pinyin: 'xuéxiào',
      gloss: 'school',
      level: 1,
    },
    {
      wordId: 'w2',
      simplified: '昨天',
      pinyin: 'zuótiān',
      gloss: 'yesterday',
      level: 1,
    },
  ],
  scenarios: [
    { id: 'c1-0002', title: 'At the market', level: 1, theme: 'Buying fruit' },
  ],
};

const reply = (over: Record<string, unknown> = {}) => ({
  summary: 'You managed a short chat about yesterday.',
  strengths: ['Used 也 naturally'],
  focus: 'Put time words before the verb.',
  grammarTargets: [
    {
      grammarPoint: 'g1-020',
      outcome: 'used-well',
      evidence: '我去学校昨天',
      note: 'Almost.',
    },
    {
      grammarPoint: 'g1-030',
      outcome: 'used-well',
      evidence: '也喜欢水',
      note: 'Nice use of 也.',
    },
  ],
  errorPatterns: [
    {
      title: 'Time word position',
      explanation: 'Time words go before the verb.',
      examples: ['我去学校昨天'],
      grammarPoint: 'g1-020',
    },
  ],
  recommendedWords: [{ wordId: 'w1', reason: 'You needed it.' }],
  nextScenario: { scenarioId: 'c1-0002', reason: 'More everyday practice.' },
  ...over,
});

describe('analystPrompt', () => {
  const prompt = analystPrompt(input);

  it('shows each learner message with what the checker found', () => {
    expect(prompt).toContain('Learner: 我去学校昨天。');
    expect(prompt).toContain(
      '"昨天" → "昨天我去学校" (grammar, major, g1-020): Time words go before the verb.',
    );
    expect(prompt).toContain(
      'Learner: 我喜欢茶，也喜欢水。\n  Checker: no mistakes',
    );
    // Not the same as finding nothing.
    expect(prompt).toContain('Learner: 好的\n  Checker: not checked');
  });

  it('lists the grammar points, words, and scenarios to choose from', () => {
    expect(prompt).toContain('g1-030 Also: 也');
    expect(prompt).toContain('w1 | 学校 xuéxiào | school | HSK 1');
    expect(prompt).toContain('c1-0002 | HSK 1 | At the market | Buying fruit');
  });

  it('says so when a list is empty', () => {
    const empty = analystPrompt({
      ...input,
      wordCandidates: [],
      scenarios: [],
    });
    expect(empty).toContain('(id | word | meaning | level):\n(none)');
    expect(empty).toContain('(id | level | title | theme):\n(none)');
  });
});

describe('parseAnalystReply', () => {
  it('keeps a well-formed reply, with a result for every grammar point', () => {
    const out = parseAnalystReply(reply(), input);
    expect(out.summary).toBe('You managed a short chat about yesterday.');
    expect(out.strengths).toEqual(['Used 也 naturally']);
    expect(out.grammarTargets.map((t) => [t.grammarPoint, t.outcome])).toEqual([
      // Called used-well, but a mistake was tagged with it.
      ['g1-020', 'used-with-errors'],
      ['g1-030', 'used-well'],
      // The model said nothing about it.
      ['g1-040', 'not-attempted'],
    ]);
    expect(out.grammarTargets[0]).toMatchObject({
      title: 'Negation',
      mistakes: 1,
      evidence: '我去学校昨天',
    });
    expect(out.grammarTargets[2]).toMatchObject({
      mistakes: 0,
      evidence: null,
      note: '',
    });
    expect(out.errorPatterns).toEqual([
      {
        title: 'Time word position',
        explanation: 'Time words go before the verb.',
        examples: ['我去学校昨天'],
        grammarPoint: 'g1-020',
      },
    ]);
    expect(out.recommendedWords).toEqual([
      { ...input.wordCandidates[0], reason: 'You needed it.' },
    ]);
    expect(out.nextScenario).toEqual({
      scenarioId: 'c1-0002',
      title: 'At the market',
      level: 1,
      reason: 'More everyday practice.',
    });
  });

  it('accepts an id followed by its title, as the model sometimes writes it', () => {
    const out = parseAnalystReply(
      reply({
        grammarTargets: [
          {
            grammarPoint: 'g1-030 Also: 也',
            outcome: 'used-well',
            evidence: '也喜欢水',
            note: 'Nice.',
          },
        ],
        errorPatterns: [
          {
            title: 'T',
            explanation: 'x',
            examples: ['我去学校昨天'],
            grammarPoint: 'g1-020 Negation',
          },
        ],
        recommendedWords: [{ wordId: 'w1 | 学校 xuéxiào', reason: 'Needed.' }],
        nextScenario: {
          scenarioId: 'c1-0002 | HSK 1 | At the market',
          reason: 'More.',
        },
      }),
      input,
    );
    expect(out.grammarTargets[1]).toMatchObject({
      outcome: 'used-well',
      evidence: '也喜欢水',
    });
    expect(out.errorPatterns[0]!.grammarPoint).toBe('g1-020');
    expect(out.recommendedWords.map((w) => w.wordId)).toEqual(['w1']);
    expect(out.nextScenario?.scenarioId).toBe('c1-0002');
  });

  it('doesn’t credit a grammar point without a quote that backs it', () => {
    const out = parseAnalystReply(
      reply({
        grammarTargets: [
          {
            grammarPoint: 'g1-030',
            outcome: 'used-well',
            evidence: '我也喜欢咖啡',
            note: 'Good.',
          },
          {
            grammarPoint: 'g1-040',
            outcome: 'used-well',
            evidence: '',
            note: '',
          },
        ],
      }),
      input,
    );
    expect(out.grammarTargets[1]).toMatchObject({
      outcome: 'not-attempted',
      evidence: null,
    });
    expect(out.grammarTargets[2].outcome).toBe('not-attempted');
  });

  it('doesn’t take a quote from the partner’s messages', () => {
    const out = parseAnalystReply(
      reply({
        grammarTargets: [
          {
            grammarPoint: 'g1-030',
            outcome: 'used-well',
            evidence: '你喜欢学校吗',
            note: '',
          },
        ],
      }),
      input,
    );
    expect(out.grammarTargets[1].outcome).toBe('not-attempted');
  });

  it('drops examples that aren’t in the learner’s messages, and patterns left with none', () => {
    const out = parseAnalystReply(
      reply({
        errorPatterns: [
          {
            title: 'A',
            explanation: 'x',
            examples: ['我去学校昨天', '我昨天去了学校', '我去学校昨天'],
            grammarPoint: 'g9-999',
          },
          {
            title: 'B',
            explanation: 'y',
            examples: ['不在这里'],
            grammarPoint: '',
          },
          {
            title: '',
            explanation: 'z',
            examples: ['我去学校昨天'],
            grammarPoint: '',
          },
        ],
      }),
      input,
    );
    expect(out.errorPatterns).toEqual([
      {
        title: 'A',
        explanation: 'x',
        examples: ['我去学校昨天'],
        // Not a point the conversation knows.
        grammarPoint: null,
      },
    ]);
  });

  it('only recommends offered words, once each, and only offered scenarios', () => {
    const out = parseAnalystReply(
      reply({
        recommendedWords: [
          { wordId: 'w-made-up', reason: 'Useful.' },
          { wordId: 'w2', reason: '' },
          { wordId: 'w2', reason: 'Misplaced.' },
          { wordId: 'w2', reason: 'Again.' },
        ],
        nextScenario: { scenarioId: 'c9-9999', reason: 'Fun.' },
      }),
      input,
    );
    expect(out.recommendedWords.map((w) => [w.wordId, w.reason])).toEqual([
      ['w2', 'Misplaced.'],
    ]);
    expect(out.nextScenario).toBeNull();
  });

  it('caps the lists', () => {
    const many = parseAnalystReply(
      reply({
        strengths: ['a', 'b', 'c', 'd', ' '],
        errorPatterns: Array.from({ length: 6 }, (_, i) => ({
          title: `P${i}`,
          explanation: 'x',
          examples: ['我去学校昨天'],
          grammarPoint: '',
        })),
      }),
      input,
    );
    expect(many.strengths).toEqual(['a', 'b', 'c']);
    expect(many.errorPatterns).toHaveLength(3);
  });

  it('tolerates missing optional parts but not a missing summary', () => {
    const bare = parseAnalystReply(
      { summary: 'Short chat.' } as Parameters<typeof parseAnalystReply>[0],
      input,
    );
    expect(bare).toMatchObject({
      strengths: [],
      errorPatterns: [],
      recommendedWords: [],
      nextScenario: null,
    });
    expect(bare.grammarTargets).toHaveLength(3);
    expect(() => parseAnalystReply(reply({ summary: ' ' }), input)).toThrow(
      /no summary/,
    );
  });
});

describe('parseAnalystReplyDetailed', () => {
  it('counts what it took out of the reply', () => {
    const { dropped } = parseAnalystReplyDetailed(
      reply({
        grammarTargets: [
          {
            grammarPoint: 'g1-030',
            outcome: 'used-well',
            evidence: '我也喜欢咖啡',
            note: '',
          },
        ],
        errorPatterns: [
          {
            title: 'A',
            explanation: 'x',
            examples: ['不在这里'],
            grammarPoint: '',
          },
        ],
        recommendedWords: [
          { wordId: 'w-made-up', reason: 'Useful.' },
          { wordId: 'w1', reason: 'Fine.' },
        ],
        nextScenario: { scenarioId: 'c9-9999', reason: 'Fun.' },
      }),
      input,
    );
    expect(dropped).toEqual({
      unbackedUse: 1,
      patterns: 1,
      words: 1,
      scenario: 1,
      // It had entries for g1-030 only; the other two were never mentioned.
      missingTargets: 2,
    });
    expect(parseAnalystReplyDetailed(reply(), input).dropped).toEqual({
      unbackedUse: 0,
      patterns: 0,
      words: 0,
      scenario: 0,
      missingTargets: 1,
    });
  });
});

describe('analyzeConversation', () => {
  const fake = (text: string, stop = 'end_turn') => {
    const calls: JsonCall[] = [];
    const llm: JsonLlm = {
      async create(params) {
        calls.push(params);
        return {
          content: [{ type: 'text', text }],
          usage: { input_tokens: 3000, output_tokens: 800 },
          stop_reason: stop,
        };
      },
    };
    return { llm, calls };
  };

  it('asks Sonnet for the report as structured JSON and prices the call', async () => {
    const { llm, calls } = fake(JSON.stringify(reply()));
    const out = await analyzeConversation(input, llm);
    expect(out.model).toBe(ANALYST_MODEL);
    expect(out.promptVersion).toBe(ANALYST_PROMPT_VERSION);
    expect(out.analysis.summary).toContain('short chat');
    // 3000 input and 800 output tokens at Sonnet's prices.
    expect(out.costUsd).toBeCloseTo((3000 * 2 + 800 * 10) / 1e6);
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBe(ANALYST_MODEL);
    expect(calls[0].output_config.format.type).toBe('json_schema');
    expect(calls[0].messages[0].content).toContain('Learner: 我去学校昨天。');
  });

  it('throws an error that carries the cost when the reply is unusable', async () => {
    for (const text of [
      '{"summary":',
      JSON.stringify(reply({ summary: '' })),
    ]) {
      const error = await analyzeConversation(input, fake(text).llm).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(AnalystError);
      expect((error as AnalystError).costUsd).toBeGreaterThan(0);
    }
  });
});
