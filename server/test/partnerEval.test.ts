import type { ConversationScenario, JsonCall, JsonLlm } from '@hanyu/shared';
import { describe, expect, it } from 'vitest';
import {
  partnerMetrics,
  runScenario,
  scoreReply,
  simulateLearner,
  type ScenarioOutcome,
} from '../src/eval/partnerEval.js';
import { syntheticLearner } from '../src/conversation/learner.js';
import { content } from './conversationFixtures.js';
import { fakeChatLlm } from './fakeChatLlm.js';

// Words: 我 喝 茶 水 喜欢 (HSK 1), 咖啡 比 (HSK 2), 博物馆 (HSK 4), 去 (HSK 1).
const scenario: ConversationScenario = {
  _id: 'c1-0001',
  level: 1,
  title: 'Ordering a drink',
  theme: 'A tea shop',
  setup: 'Be a tea shop worker.',
  grammarTargets: ['g1-001'],
  targetWords: [],
  names: [],
  opening: '你好！你想喝什么？',
  verification: { tokens: 4, atOrBelowLevel: 4, share: 1, offLevel: [] },
};

describe('syntheticLearner', () => {
  it('has started every lower level and the first share of this one', () => {
    const level2 = syntheticLearner(content, 2, 0.5);
    const forms = [...level2.wordCards.keys()].map(
      (id) => content.wordsById.get(id)!.simplified,
    );
    // All of HSK 1, and the first of the two HSK 2 words.
    expect(forms.sort()).toEqual(
      ['去', '喝', '喜欢', '我', '水', '茶', '咖啡'].sort(),
    );
    expect(level2.levels).toEqual([2]);
    // Seventy percent of the six HSK 1 words by default.
    expect(syntheticLearner(content, 1).wordCards.size).toBe(4);
  });
});

describe('scoreReply', () => {
  const learner = syntheticLearner(content, 1, 1);

  it('scores a good reply: at the level, learned words, a question', () => {
    expect(scoreReply('我喝茶？', scenario, content, learner)).toEqual({
      levelShare: 1,
      learnedShare: 1,
      formatProblems: [],
      asksQuestion: true,
    });
  });

  it('separates words at the level from words the learner has started', () => {
    // 咖啡 is HSK 2: above this level, and not started.
    const score = scoreReply('我喝咖啡？', scenario, content, learner);
    expect(score.levelShare).toBeLessThan(1);
    expect(score.learnedShare).toBeLessThan(1);
    // 去 is HSK 1 but unknown to a learner who hasn't started it.
    const noGo = {
      ...learner,
      wordCards: new Map(
        [...learner.wordCards].filter(
          ([id]) => content.wordsById.get(id)!.simplified !== '去',
        ),
      ),
    };
    const mixed = scoreReply('我去喝茶？', scenario, content, noGo);
    expect(mixed.levelShare).toBe(1);
    expect(mixed.learnedShare).toBeLessThan(1);
  });

  it('flags replies that break the format rules', () => {
    const problems = (text: string) =>
      scoreReply(text, scenario, content, learner).formatProblems;
    expect(problems('Nǐ hǎo! 你想喝茶吗？')).toEqual([
      'Latin letters',
      'pinyin',
    ]);
    expect(problems('（笑）你想喝茶吗？')).toEqual(['stage directions']);
    expect(problems('你想喝茶。我想喝水。你喜欢茶。我喜欢水。')).toEqual([
      'too many sentences',
    ]);
    expect(problems('你想喝茶吗？\n你想喝水吗？')).toEqual(['line breaks']);
  });

  it('notices a reply that asks nothing', () => {
    expect(
      scoreReply('好的，我去拿茶。', scenario, content, learner).asksQuestion,
    ).toBe(false);
    expect(
      scoreReply('你想喝茶吗', scenario, content, learner).asksQuestion,
    ).toBe(true);
  });
});

const usage = { input_tokens: 1000, output_tokens: 100 };
const jsonLlm = (replies: (params: JsonCall) => unknown): JsonLlm => ({
  async create(params) {
    return {
      content: [{ type: 'text', text: JSON.stringify(replies(params)) }],
      usage,
      stop_reason: 'end_turn',
    };
  },
});

describe('simulateLearner', () => {
  it('asks a small model to answer in the learner’s vocabulary', async () => {
    const seen: JsonCall[] = [];
    const llm = jsonLlm((params) => {
      seen.push(params);
      return { reply: ' 我想喝茶。 ' };
    });
    const out = await simulateLearner({
      llm,
      content,
      learner: syntheticLearner(content, 1, 1),
      level: 1,
      history: [{ role: 'partner', text: '你想喝什么？' }],
    });
    expect(out.text).toBe('我想喝茶。');
    expect(out.costUsd).toBeGreaterThan(0);
    expect(seen[0]!.system).toContain('HSK level 1');
    expect(seen[0]!.system).toContain('喜欢');
    expect(seen[0]!.messages[0]!.content).toBe('Partner: 你想喝什么？');
  });

  it('fails on an empty reply', async () => {
    await expect(
      simulateLearner({
        llm: jsonLlm(() => ({ reply: ' ' })),
        content,
        learner: syntheticLearner(content, 1),
        level: 1,
        history: [],
      }),
    ).rejects.toThrow(/wrote nothing/);
  });
});

describe('runScenario', () => {
  const analysis = (outcome: string) => ({
    summary: 'A chat.',
    strengths: [],
    focus: '',
    grammarTargets: [
      { grammarPoint: 'g1-001', outcome, evidence: '我想喝茶', note: '' },
    ],
    errorPatterns: [],
    recommendedWords: [],
    nextScenario: { scenarioId: '', reason: '' },
  });
  const simulator = jsonLlm(() => ({ reply: '我想喝茶。' }));

  it('plays the exchanges, scores each reply, and asks the analyst about the grammar', async () => {
    const partner = fakeChatLlm([
      { text: ['你想喝水吗？'] },
      { text: ['好的，你喜欢茶吗？'] },
    ]);
    const outcome = await runScenario(
      scenario,
      { content },
      {
        partner: partner.llm,
        simulator,
        analyst: jsonLlm(() => analysis('used-well')),
      },
      2,
    );
    expect(outcome.failed).toBeNull();
    expect(outcome.turns.map((t) => t.partner)).toEqual([
      '你想喝水吗？',
      '好的，你喜欢茶吗？',
    ]);
    expect(outcome.turns[0]!.learner).toBe('我想喝茶。');
    expect(outcome.turns[0]!.score.asksQuestion).toBe(true);
    expect(outcome.grammar).toEqual([{ id: 'g1-001', outcome: 'used-well' }]);
    expect(outcome.costUsd).toBeGreaterThan(0);
    // The second call saw the first exchange.
    expect(JSON.stringify(partner.calls[1]!.messages)).toContain(
      '你想喝水吗？',
    );
  });

  it('records a failure instead of throwing', async () => {
    const outcome = await runScenario(
      scenario,
      { content },
      {
        partner: fakeChatLlm([{ error: new Error('overloaded') }]).llm,
        simulator,
        analyst: jsonLlm(() => analysis('used-well')),
      },
      1,
    );
    expect(outcome.failed).toMatch(/model call failed/);
  });
});

describe('partnerMetrics', () => {
  const turn = (
    learnedShare: number,
    over: Partial<ScenarioOutcome['turns'][0]> = {},
  ) => ({
    learner: '我',
    partner: '你',
    tools: [],
    score: {
      levelShare: 1,
      learnedShare,
      formatProblems: [],
      asksQuestion: true,
    },
    costUsd: 0.01,
    latencyMs: 4000,
    ttftMs: 3000,
    ...over,
  });
  const outcomes: ScenarioOutcome[] = [
    {
      id: 'a',
      level: 1,
      grammar: [
        { id: 'g1', outcome: 'used-well' },
        { id: 'g2', outcome: 'not-attempted' },
      ],
      turns: [turn(1, { tools: ['get_known_vocabulary'] }), turn(0.8)],
      costUsd: 0.05,
      failed: null,
    },
    {
      id: 'b',
      level: 1,
      grammar: [{ id: 'g3', outcome: 'not-attempted' }],
      turns: [turn(0.95)],
      costUsd: 0.05,
      failed: null,
    },
    {
      id: 'c',
      level: 1,
      grammar: [],
      turns: [],
      costUsd: 0.01,
      failed: 'boom',
    },
  ];

  it('summarizes replies and grammar, leaving out failed scenarios', () => {
    expect(partnerMetrics(outcomes)).toMatchObject({
      scenarios: 3,
      failed: 1,
      replies: 3,
      levelPassRate: 1,
      meanLearnedShare: 0.917,
      // 1 and 0.95 pass; 0.8 doesn't.
      learnedPassRate: 0.667,
      formatPassRate: 1,
      asksQuestionRate: 1,
      // One of two scenarios called it in the first reply.
      vocabularyFirstRate: 0.5,
      elicitationRate: 0.333,
      scenariosEliciting: 0.5,
      costPerExchangeUsd: 0.01,
      latencyMsP50: 4000,
    });
  });
});
