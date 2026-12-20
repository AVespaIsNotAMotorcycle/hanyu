// The partner's eval: it plays real conversations against a simulated learner
// (a small model that answers in the vocabulary of a synthetic learner at the
// scenario's level), then measures what the partner wrote: whether its words
// were at the level and ones the learner has started, whether it followed the
// format rules, whether it asked something, and whether the learner ended up
// using the scenario's grammar (judged by the production analyst). Run it
// with `npm run conversations:eval-partner`; results go to
// data/conversation-evals/results/partner-<model>-v<prompt version>.json.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeConversation,
  checkLevel,
  closeObjects,
  costOf,
  countSentences,
  HAIKU,
  MIN_LEVEL_SHARE,
  replyJson,
  type CardSummary,
  type ChatLlm,
  type ConversationScenario,
  type GrammarOutcome,
  type GrammarPoint,
  type HskLevel,
  type JsonLlm,
  type WordNote,
} from '@hanyu/shared';
import {
  buildContentIndex,
  type ContentIndex,
} from '../conversation/content.js';
import type { LearnerState } from '../conversation/learner.js';
import { runPartner } from '../conversation/partner.js';

export const dataDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../data',
);
export const evalsDir = path.join(dataDir, 'conversation-evals');
export const partnerResultsFile = (model: string, promptVersion: string) =>
  path.join(evalsDir, 'results', `partner-${model}-v${promptVersion}.json`);

/** The simulated learner's model. */
export const SIMULATOR_MODEL = HAIKU;
/** Learner messages in a simulated conversation. */
export const EXCHANGES = 4;
/** A partner reply's share of words the learner has started below which it's too hard. */
export const LEARNED_SHARE_TARGET = 0.9;
/** Longest a reply may be, in hanzi, and its most sentences (the prompt says one or two short ones). */
export const MAX_REPLY_HANZI = 60;
export const MAX_REPLY_SENTENCES = 3;

/** Reads the seed words and grammar and the scenarios from data/. */
export function loadEvalContent(): {
  content: ContentIndex;
  scenarios: ConversationScenario[];
} {
  const read = <T>(file: string) =>
    JSON.parse(readFileSync(path.join(dataDir, 'seed', file), 'utf8')) as T;
  const content = buildContentIndex(
    read<WordNote[]>('words.json'),
    read<GrammarPoint[]>('grammar.json'),
  );
  const root = path.join(dataDir, 'conversations');
  const scenarios = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map(
      (f) =>
        JSON.parse(
          readFileSync(path.join(root, f), 'utf8'),
        ) as ConversationScenario,
    );
  return { content, scenarios };
}

/**
 * A learner who has finished the levels below `level` and the first
 * `share` of this one (in the order the app introduces words).
 */
export function syntheticLearner(
  content: ContentIndex,
  level: HskLevel,
  share = 0.7,
): LearnerState {
  const here = content.words.filter((w) => w.level === level);
  here.sort((a, b) => a.levelOrder - b.levelOrder);
  const started = [
    ...content.words.filter((w) => w.level < level),
    ...here.slice(0, Math.round(here.length * share)),
  ];
  const day = new Date('2026-12-01T10:00:00Z');
  const wordCards = new Map<string, CardSummary>(
    started.map((w) => [
      w._id,
      {
        key: `word:${w._id}:pinyin`,
        introducedAt: day,
        leech: false,
        schedule: {
          phase: 'review',
          due: day,
          stability: 5,
          difficulty: 5,
          scheduledDays: 3,
          learningStep: 0,
          reps: 3,
          lapses: 0,
          lastReview: day,
        } as CardSummary['schedule'],
      },
    ]),
  );
  return { levels: [level], addedWords: [], wordCards, errors: [] };
}

const startedForms = (content: ContentIndex, learner: LearnerState) =>
  new Set(
    [...learner.wordCards.keys()].flatMap(
      (id) => content.wordsById.get(id)?.simplified ?? [],
    ),
  );

const SIM_SCHEMA = closeObjects({
  type: 'object',
  required: ['reply'],
  properties: { reply: { type: 'string' } },
});

/** The simulated learner's next message, given the conversation so far. */
export async function simulateLearner({
  llm,
  content,
  learner,
  level,
  history,
}: {
  llm: JsonLlm;
  content: ContentIndex;
  learner: LearnerState;
  level: HskLevel;
  history: readonly { role: 'learner' | 'partner'; text: string }[];
}): Promise<{ text: string; costUsd: number }> {
  const vocabulary = [...startedForms(content, learner)].join('、');
  const reply = await llm.create({
    model: SIMULATOR_MODEL,
    max_tokens: 400,
    system: `You play an adult learner of Mandarin at HSK level ${level} in a practice chat, replying to your conversation partner. Write one or two short sentences in simplified Chinese, the way a real learner at this level would: answer what was asked in a full sentence (not a fragment) and add a small detail or reason when it comes naturally. Use only words from your vocabulary below. No pinyin, no English.

Your vocabulary:
${vocabulary}`,
    output_config: {
      format: { type: 'json_schema', schema: SIM_SCHEMA },
      effort: 'low',
    },
    messages: [
      {
        role: 'user',
        content: history
          .map((t) => `${t.role === 'partner' ? 'Partner' : 'You'}: ${t.text}`)
          .join('\n'),
      },
    ],
  });
  const { reply: text } = replyJson<{ reply: string }>(reply);
  if (!text?.trim()) throw new Error('The simulated learner wrote nothing');
  return { text: text.trim(), costUsd: costOf(reply.usage, SIMULATOR_MODEL) };
}

export interface ReplyScore {
  /** Share of the reply's words at or below the scenario's level. */
  levelShare: number;
  /** Share the learner has started (names count). */
  learnedShare: number;
  formatProblems: string[];
  /** Whether it asks the learner something. */
  asksQuestion: boolean;
}

const PINYIN_TONES = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/;
const round = (n: number) => Math.round(n * 1000) / 1000;

/** What a partner reply is checked for. */
export function scoreReply(
  text: string,
  scenario: Pick<ConversationScenario, 'level' | 'names'>,
  content: ContentIndex,
  learner: LearnerState,
): ReplyScore {
  const byLevel = checkLevel(text, scenario.level, {
    segmenter: content.segmenter,
    wordLevels: content.wordLevels,
    names: scenario.names,
  });
  const started = new Map(
    [...startedForms(content, learner)].map((w) => [w, 1 as HskLevel]),
  );
  const byLearner = checkLevel(text, 1, {
    segmenter: content.segmenter,
    wordLevels: started,
    names: scenario.names,
  });
  const problems: string[] = [];
  if (/[A-Za-z]/.test(text)) problems.push('Latin letters');
  if (PINYIN_TONES.test(text)) problems.push('pinyin');
  if (/\n/.test(text.trim())) problems.push('line breaks');
  if (/^\s*([-*•]|\d+[.)])\s/m.test(text)) problems.push('a list');
  if (/[（(][^）)]*[）)]/.test(text)) problems.push('stage directions');
  if (countSentences(text) > MAX_REPLY_SENTENCES)
    problems.push('too many sentences');
  if ([...text.replace(/[^\p{Script=Han}]/gu, '')].length > MAX_REPLY_HANZI) {
    problems.push('too long');
  }
  return {
    levelShare: round(byLevel.share),
    learnedShare: round(byLearner.share),
    formatProblems: problems,
    asksQuestion: /[？?]/.test(text) || /[吗呢]\s*$/.test(text.trim()),
  };
}

export interface EvalTurn {
  learner: string;
  partner: string;
  tools: string[];
  score: ReplyScore;
  costUsd: number;
  latencyMs: number;
  ttftMs: number | null;
}

export interface ScenarioOutcome {
  id: string;
  level: HskLevel;
  /** How the learner did with each target grammar point, per the analyst. */
  grammar: { id: string; outcome: GrammarOutcome }[];
  turns: EvalTurn[];
  /** Simulator, partner, and analyst. */
  costUsd: number;
  failed: string | null;
}

export interface Models {
  partner: ChatLlm;
  /** The simulated learner. */
  simulator: JsonLlm;
  /** The judge of which grammar the learner used: the production analyst. */
  analyst: JsonLlm;
}

/** Plays one simulated conversation and measures it. */
export async function runScenario(
  scenario: ConversationScenario,
  { content }: { content: ContentIndex },
  models: Models,
  exchanges = EXCHANGES,
): Promise<ScenarioOutcome> {
  const learner = syntheticLearner(content, scenario.level);
  const history: { role: 'learner' | 'partner'; text: string }[] = [
    { role: 'partner', text: scenario.opening },
  ];
  const turns: EvalTurn[] = [];
  let costUsd = 0;
  const outcome = (
    grammar: ScenarioOutcome['grammar'],
    failed: string | null,
  ): ScenarioOutcome => ({
    id: scenario._id,
    level: scenario.level,
    grammar,
    turns,
    costUsd: round(costUsd * 10000) / 10000 || 0,
    failed,
  });
  try {
    for (let i = 0; i < exchanges; i++) {
      const said = await simulateLearner({
        llm: models.simulator,
        content,
        learner,
        level: scenario.level,
        history,
      });
      costUsd += said.costUsd;
      history.push({ role: 'learner', text: said.text });
      const reply = await runPartner({
        llm: models.partner,
        ctx: { content, learner, scenario },
        scenario,
        history,
      });
      costUsd += reply.usage.costUsd;
      history.push({ role: 'partner', text: reply.text });
      turns.push({
        learner: said.text,
        partner: reply.text,
        tools: reply.toolCalls.map((t) => t.name),
        score: scoreReply(reply.text, scenario, content, learner),
        costUsd: reply.usage.costUsd,
        latencyMs: reply.usage.latencyMs,
        ttftMs: reply.usage.ttftMs,
      });
    }
    const judged = await analyzeConversation(
      {
        level: scenario.level,
        title: scenario.title,
        theme: scenario.theme,
        transcript: history.map((t) => ({
          role: t.role,
          text: t.text,
          corrections: [],
          checked: false,
        })),
        grammarTargets: scenario.grammarTargets.flatMap((id) => {
          const point = content.grammarById.get(id);
          return point ? [{ id, title: point.title }] : [];
        }),
        wordCandidates: [],
        scenarios: [],
      },
      models.analyst,
    );
    costUsd += judged.costUsd;
    return outcome(
      judged.analysis.grammarTargets.map((t) => ({
        id: t.grammarPoint,
        outcome: t.outcome,
      })),
      null,
    );
  } catch (error) {
    return outcome([], error instanceof Error ? error.message : String(error));
  }
}

const mean = (xs: readonly number[]) =>
  xs.length ? round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
const rate = (xs: readonly boolean[]) =>
  xs.length ? round(xs.filter(Boolean).length / xs.length) : null;
function percentile(xs: readonly number[], p: number) {
  if (!xs.length) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

export interface PartnerMetrics {
  scenarios: number;
  failed: number;
  replies: number;
  /** Replies with at least MIN_LEVEL_SHARE of their words at the level. */
  levelPassRate: number | null;
  meanLevelShare: number | null;
  meanLearnedShare: number | null;
  /** Replies with at least LEARNED_SHARE_TARGET of their words started by the learner. */
  learnedPassRate: number | null;
  formatPassRate: number | null;
  asksQuestionRate: number | null;
  /** First replies that called get_known_vocabulary, as instructed. */
  vocabularyFirstRate: number | null;
  /** Target grammar points the learner used (used-well or used-with-errors). */
  elicitationRate: number | null;
  /** Elicitation by number of the scenario's targets used, for spotting scenarios that elicit nothing. */
  scenariosEliciting: number | null;
  costPerExchangeUsd: number | null;
  latencyMsP50: number | null;
  latencyMsP95: number | null;
  ttftMsP50: number | null;
}

export function partnerMetrics(
  outcomes: readonly ScenarioOutcome[],
): PartnerMetrics {
  const ok = outcomes.filter((o) => !o.failed);
  const turns = ok.flatMap((o) => o.turns);
  const grammar = ok.flatMap((o) => o.grammar);
  return {
    scenarios: outcomes.length,
    failed: outcomes.length - ok.length,
    replies: turns.length,
    levelPassRate: rate(
      turns.map((t) => t.score.levelShare >= MIN_LEVEL_SHARE),
    ),
    meanLevelShare: mean(turns.map((t) => t.score.levelShare)),
    meanLearnedShare: mean(turns.map((t) => t.score.learnedShare)),
    learnedPassRate: rate(
      turns.map((t) => t.score.learnedShare >= LEARNED_SHARE_TARGET),
    ),
    formatPassRate: rate(turns.map((t) => t.score.formatProblems.length === 0)),
    asksQuestionRate: rate(turns.map((t) => t.score.asksQuestion)),
    vocabularyFirstRate: rate(
      ok.flatMap((o) =>
        o.turns[0] ? [o.turns[0].tools.includes('get_known_vocabulary')] : [],
      ),
    ),
    elicitationRate: rate(grammar.map((g) => g.outcome !== 'not-attempted')),
    scenariosEliciting: rate(
      ok.map((o) => o.grammar.some((g) => g.outcome !== 'not-attempted')),
    ),
    costPerExchangeUsd: mean(turns.map((t) => t.costUsd)),
    latencyMsP50: percentile(
      turns.map((t) => t.latencyMs),
      0.5,
    ),
    latencyMsP95: percentile(
      turns.map((t) => t.latencyMs),
      0.95,
    ),
    ttftMsP50: percentile(
      turns.flatMap((t) => (t.ttftMs === null ? [] : [t.ttftMs])),
      0.5,
    ),
  };
}

export interface PartnerResults {
  model: string;
  promptVersion: string;
  simulator: string;
  analyst: string;
  ranAt: string;
  costUsd: number;
  metrics: PartnerMetrics;
  outcomes: ScenarioOutcome[];
}

export function writePartnerResults(results: PartnerResults): string {
  const file = partnerResultsFile(results.model, results.promptVersion);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
  return file;
}

export const hasPartnerResults = (model: string, promptVersion: string) =>
  existsSync(partnerResultsFile(model, promptVersion));
