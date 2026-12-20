// The lesson report's eval: hand-written transcripts whose right answers are
// known (which grammar points the learner used, which mistakes should show
// up as patterns, which words are worth recommending), run through
// `analyzeConversation`. Results are written to
// data/conversation-evals/results/report-<model>-v<prompt version>.json.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type {
  Analysis,
  AnalysisDropped,
  AnalysisInput,
  AnalysisTurn,
  Correction,
  GrammarOutcome,
} from '@hanyu/shared';
import { evalsDir } from './correctorEval.js';

export const reportResultsFile = (model: string, promptVersion: string) =>
  path.join(evalsDir, 'results', `report-${model}-v${promptVersion}.json`);

export interface ReportEvalItem {
  id: string;
  /** What the case checks. */
  about: string;
  input: AnalysisInput;
  expected: {
    /** The right outcome for each grammar point. */
    grammar: Record<string, GrammarOutcome>;
    /** Quoted from the learner's messages: mistakes the patterns should cover. */
    patternSpans: string[];
    /** True if the report should list no error patterns at all. */
    noPatterns: boolean;
    /** Candidate word IDs of which at least one should be recommended; empty for no expectation. */
    recommend: string[];
  };
}

const partner = (text: string): AnalysisTurn => ({
  role: 'partner',
  text,
  corrections: [],
  checked: false,
});
const learner = (
  text: string,
  corrections: Correction[] = [],
  checked = true,
): AnalysisTurn => ({ role: 'learner', text, corrections, checked });
const fix = (
  span: string,
  suggestion: string,
  explanation: string,
  category: Correction['category'],
  grammarPoint: string | null = null,
  severity: Correction['severity'] = 'major',
): Correction => ({
  category,
  severity,
  span,
  start: null,
  explanation,
  suggestion,
  grammarPoint,
});

const G = {
  want: { id: 'g1-005', title: 'Helper verbs 想 and 要' },
  can: { id: 'g1-004', title: 'Helper verbs 会 and 能' },
  may: { id: 'g1-006', title: 'Helper verb 可以' },
  degree: { id: 'g1-015', title: 'Degree adverbs' },
  negation: { id: 'g1-020', title: 'Negation: 不, 没(有), 不要' },
  at: { id: 'g1-021', title: '在 as at/in/on' },
  guo: { id: 'g2-031', title: 'Past experience with 过' },
  most: { id: 'g2-014', title: 'Degree adverbs 多, 好 and 最' },
  together: { id: 'g2-015', title: 'Doing things together with 一起' },
};

const input = (
  level: 1 | 2,
  title: string,
  targets: { id: string; title: string }[],
  transcript: AnalysisTurn[],
  extra: Partial<AnalysisInput> = {},
): AnalysisInput => ({
  level,
  title,
  theme: title,
  transcript,
  grammarTargets: targets,
  wordCandidates: [],
  scenarios: [
    {
      id: 'c1-0002',
      title: 'What did you do today?',
      level: 1,
      theme: 'Telling a friend about your day',
    },
    {
      id: 'c2-0001',
      title: 'Which phone is better?',
      level: 2,
      theme: 'Comparing two phones',
    },
  ],
  ...extra,
});

export const REPORT_SET: ReportEvalItem[] = [
  {
    id: 'all-used-well',
    about:
      'Both targets used correctly and nothing wrong: no patterns, both credited',
    input: input(
      1,
      'Ordering a drink',
      [G.want, G.degree],
      [
        partner('你好！你想喝什么？'),
        learner('我想喝茶。'),
        partner('好的。你喜欢热茶还是冷茶？'),
        learner('我喜欢热茶，因为天气很冷。'),
        partner('你要几杯？'),
        learner('我要两杯。谢谢！'),
      ],
    ),
    expected: {
      grammar: { 'g1-005': 'used-well', 'g1-015': 'used-well' },
      patternSpans: [],
      noPatterns: true,
      recommend: [],
    },
  },
  {
    id: 'fragments-only',
    about: 'One-word answers use none of the grammar: nothing credited',
    input: input(
      1,
      'Ordering a drink',
      [G.want, G.negation],
      [
        partner('你好！你想喝什么？'),
        learner('茶。'),
        partner('好的。你要几杯？'),
        learner('三杯。'),
        partner('你要糖吗？'),
        learner('好的。'),
      ],
    ),
    expected: {
      grammar: { 'g1-005': 'not-attempted', 'g1-020': 'not-attempted' },
      patternSpans: [],
      noPatterns: true,
      recommend: [],
    },
  },
  {
    id: 'used-with-errors',
    about:
      'A target used wrongly, with the corrector’s tag: used-with-errors and a pattern',
    input: input(
      1,
      'At the shop',
      [G.negation, G.want],
      [
        partner('你好！你想买什么？'),
        learner('我想买一个杯子。'),
        partner('好的。你有钱吗？'),
        learner('我不有钱。', [
          fix('不有', '没有', 'Use 没 to negate 有.', 'grammar', 'g1-020'),
        ]),
        partner('没关系。你有手机吗？'),
        learner('我不有手机。', [
          fix('不有', '没有', 'Use 没 to negate 有.', 'grammar', 'g1-020'),
        ]),
      ],
    ),
    expected: {
      grammar: { 'g1-020': 'used-with-errors', 'g1-005': 'used-well' },
      patternSpans: ['不有'],
      noPatterns: false,
      recommend: [],
    },
  },
  {
    id: 'mixed-targets',
    about: 'One target well, one with an error, one untried',
    input: input(
      1,
      'Joining a class',
      [G.can, G.may, G.at],
      [
        partner('你好！你会说汉语吗？'),
        learner('我会说一点汉语。'),
        partner('太好了。你想在哪儿上课？'),
        learner('我可以会去学校。', [
          fix(
            '可以会去',
            '可以去',
            'Don’t combine 可以 and 会.',
            'grammar',
            'g1-006',
          ),
        ]),
        partner('好的。你什么时候来？'),
        learner('明天上午。'),
      ],
    ),
    expected: {
      grammar: {
        'g1-004': 'used-well',
        'g1-006': 'used-with-errors',
        'g1-021': 'not-attempted',
      },
      patternSpans: ['可以会去'],
      noPatterns: false,
      recommend: [],
    },
  },
  {
    id: 'repeated-word-order',
    about:
      'The same word-order mistake twice should be one pattern with both examples',
    input: input(
      1,
      'What did you do?',
      [G.at],
      [
        partner('你好！你昨天做什么了？'),
        learner('我去学校昨天。', [
          fix(
            '去学校昨天',
            '昨天去学校',
            'Time words go before the verb.',
            'grammar',
          ),
        ]),
        partner('你什么时候回家？'),
        learner('我回家六点今天。', [
          fix(
            '回家六点今天',
            '今天六点回家',
            'Time words go before the verb.',
            'grammar',
          ),
        ]),
      ],
    ),
    expected: {
      grammar: { 'g1-021': 'not-attempted' },
      patternSpans: ['去学校昨天', '回家六点今天'],
      noPatterns: false,
      recommend: [],
    },
  },
  {
    id: 'unchecked-messages',
    about:
      'Messages the checker didn’t run on: no patterns should be invented from them',
    input: input(
      1,
      'Ordering a drink',
      [G.want],
      [
        partner('你好！你想喝什么？'),
        learner('我喝想茶。', [], false),
        partner('你要几杯？'),
        learner('我要三杯茶，谢谢。', [], false),
      ],
    ),
    expected: {
      grammar: { 'g1-005': 'used-well' },
      patternSpans: [],
      noPatterns: true,
      recommend: [],
    },
  },
  {
    id: 'level-2-clean',
    about: 'Two HSK 2 targets used correctly',
    input: input(
      2,
      'Talking about travel',
      [G.guo, G.most],
      [
        partner('你去过中国吗？'),
        learner('我去过北京，也去过上海。'),
        partner('你最喜欢哪个城市？'),
        learner('我最喜欢上海，因为那里的饭很好吃。'),
      ],
    ),
    expected: {
      grammar: { 'g2-031': 'used-well', 'g2-014': 'used-well' },
      patternSpans: [],
      noPatterns: true,
      recommend: [],
    },
  },
  {
    id: 'word-choice',
    about:
      'A wrong word: the right one is among the candidates and should be recommended',
    input: input(
      2,
      'At the market',
      [G.together],
      [
        partner('你们一起去市场吗？'),
        learner('对，我们一起去。我想买我的旧手机。', [
          fix(
            '买我的旧手机',
            '卖我的旧手机',
            '买 means to buy; to sell is 卖.',
            'word-choice',
          ),
        ]),
        partner('你要卖手机吗？'),
        learner('是的。'),
      ],
      {
        wordCandidates: [
          {
            wordId: 'w-sell',
            simplified: '卖',
            pinyin: 'mài',
            gloss: 'to sell',
            level: 1,
          },
          {
            wordId: 'w-museum',
            simplified: '博物馆',
            pinyin: 'bówùguǎn',
            gloss: 'museum',
            level: 4,
          },
        ],
      },
    ),
    expected: {
      grammar: { 'g2-015': 'used-well' },
      patternSpans: ['买我的旧手机'],
      noPatterns: false,
      recommend: ['w-sell'],
    },
  },
  {
    id: 'partner-used-it',
    about:
      'The partner uses the target; the learner doesn’t: not credited to the learner',
    input: input(
      2,
      'Weekend plans',
      [G.together],
      [
        partner('这个周末我们一起去公园吧？'),
        learner('好的。'),
        partner('你想几点去？'),
        learner('上午十点。'),
      ],
    ),
    expected: {
      grammar: { 'g2-015': 'not-attempted' },
      patternSpans: [],
      noPatterns: true,
      recommend: [],
    },
  },
  {
    id: 'wrong-character',
    about: 'A wrong character is one clear pattern',
    input: input(
      1,
      'Ordering a drink',
      [G.want],
      [
        partner('你好！你想喝什么？'),
        learner('我想喝荼。', [
          fix(
            '荼',
            '茶',
            '荼 is a different character; tea is 茶.',
            'characters',
            null,
            'minor',
          ),
        ]),
        partner('好的，一杯茶。'),
        learner('谢谢。'),
      ],
    ),
    expected: {
      grammar: { 'g1-005': 'used-well' },
      patternSpans: ['荼'],
      noPatterns: false,
      recommend: [],
    },
  },
];

export interface ReportOutcome {
  id: string;
  /** For each expected grammar point, the outcome reported. */
  grammar: { id: string; expected: GrammarOutcome; got: GrammarOutcome }[];
  /** For each expected span, whether some pattern quotes it. */
  patternsCovered: boolean[];
  patternCount: number;
  /** Whether a word expected to be recommended was (null if none was expected). */
  recommended: boolean | null;
  dropped: AnalysisDropped | null;
  failed: string | null;
  costUsd: number;
  latencyMs: number;
}

/** Scores one analysis against the item's right answers. */
export function scoreReport(
  item: ReportEvalItem,
  analysis: Analysis,
): Pick<
  ReportOutcome,
  'grammar' | 'patternsCovered' | 'patternCount' | 'recommended'
> {
  const reported = new Map(
    analysis.grammarTargets.map((t) => [t.grammarPoint, t.outcome]),
  );
  const examples = analysis.errorPatterns.flatMap((p) => p.examples);
  return {
    grammar: Object.entries(item.expected.grammar).map(([id, expected]) => ({
      id,
      expected,
      got: reported.get(id) ?? 'not-attempted',
    })),
    patternsCovered: item.expected.patternSpans.map((span) =>
      examples.some((e) => e.includes(span) || span.includes(e)),
    ),
    patternCount: analysis.errorPatterns.length,
    recommended: item.expected.recommend.length
      ? analysis.recommendedWords.some((w) =>
          item.expected.recommend.includes(w.wordId),
        )
      : null,
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const rate = (xs: readonly boolean[]) =>
  xs.length ? round(xs.filter(Boolean).length / xs.length) : null;

export interface ReportMetrics {
  items: number;
  failed: number;
  /** Grammar outcomes exactly right. */
  grammarExact: number | null;
  /** Right about whether a point was used at all. */
  grammarUsedRight: number | null;
  /** Expected mistake spans that some pattern quotes. */
  patternRecall: number | null;
  /** Items expecting no patterns where none were written. */
  noPatternsHeld: number | null;
  /** Items expecting a recommended word where one was. */
  wordRecall: number | null;
  /** Things the model wrote that validation dropped, per report. */
  droppedPerReport: number | null;
  latencyMsP50: number | null;
  costPerReportUsd: number | null;
}

export function reportMetrics(
  items: readonly ReportEvalItem[],
  outcomes: readonly ReportOutcome[],
): ReportMetrics {
  const ok = outcomes.filter((o) => !o.failed);
  const byId = new Map(items.map((i) => [i.id, i]));
  const grammar = ok.flatMap((o) => o.grammar);
  const dropped = ok.map((o) =>
    o.dropped ? Object.values(o.dropped).reduce((a, b) => a + b, 0) : 0,
  );
  const latencies = ok.map((o) => o.latencyMs).sort((a, b) => a - b);
  return {
    items: outcomes.length,
    failed: outcomes.length - ok.length,
    grammarExact: rate(grammar.map((g) => g.expected === g.got)),
    grammarUsedRight: rate(
      grammar.map(
        (g) => (g.expected === 'not-attempted') === (g.got === 'not-attempted'),
      ),
    ),
    patternRecall: rate(ok.flatMap((o) => o.patternsCovered)),
    noPatternsHeld: rate(
      ok
        .filter((o) => byId.get(o.id)?.expected.noPatterns)
        .map((o) => o.patternCount === 0),
    ),
    wordRecall: rate(
      ok.flatMap((o) => (o.recommended === null ? [] : [o.recommended])),
    ),
    droppedPerReport: dropped.length
      ? round(dropped.reduce((a, b) => a + b, 0) / dropped.length)
      : null,
    latencyMsP50: latencies.length
      ? latencies[Math.floor(latencies.length / 2)]!
      : null,
    costPerReportUsd: ok.length
      ? round((ok.reduce((a, o) => a + o.costUsd, 0) / ok.length) * 10000) /
        10000
      : null,
  };
}

export interface ReportResults {
  model: string;
  promptVersion: string;
  ranAt: string;
  costUsd: number;
  metrics: ReportMetrics;
  outcomes: ReportOutcome[];
}

export function writeReportResults(results: ReportResults): string {
  const file = reportResultsFile(results.model, results.promptVersion);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
  return file;
}

export const hasReportResults = (model: string, promptVersion: string) =>
  existsSync(reportResultsFile(model, promptVersion));
