// The conversation analyst: one model call after a conversation ends that
// reads the whole transcript (with the corrector's findings) and writes the
// lesson: how the learner did with the scenario's grammar, which mistakes
// keep coming up, which words to learn next, and which scenario to try.
//
// The model only chooses. Words and scenarios come from lists the server
// provides, and every quote must appear in the transcript, so anything it
// invents is dropped rather than shown. The counts in the report (stats) are
// computed by the server and never go through the model.

import type { HskLevel } from './content.js';
import type {
  Correction,
  ErrorPattern,
  GrammarOutcome,
  GrammarTargetResult,
  NextScenario,
  TurnRole,
  WordRecommendation,
  WordRef,
} from './conversation.js';
import { findSpan } from './grading.js';
import {
  closeObjects,
  costOf,
  replyJson,
  SONNET,
  type JsonLlm,
  type LlmUsage,
} from './llm.js';

export const ANALYST_MODEL = SONNET;
/** Bump when the analyst's prompt, schema, or model changes. */
export const ANALYST_PROMPT_VERSION = '2';

export const GRAMMAR_OUTCOMES: readonly GrammarOutcome[] = [
  'used-well',
  'used-with-errors',
  'not-attempted',
];
export const MAX_STRENGTHS = 3;
export const MAX_ERROR_PATTERNS = 3;
export const MAX_PATTERN_EXAMPLES = 3;
export const MAX_RECOMMENDED_WORDS = 5;

const SYSTEM = `You write the lesson report for an adult learner of Mandarin who has just finished a practice conversation in a chat app. You get the scenario, the grammar points it was meant to practice, the transcript, a list of words you may recommend, and a list of conversations that could come next. In the transcript, each of the learner's messages is followed by what a separate checker found wrong with it (or that it found nothing, or couldn't check).

Write for the learner, in plain English. Be specific and honest: praise what they actually did well, and don't pad. Don't flatter and don't scold.

Fields:
- summary: two or three sentences on how the conversation went: what they managed to say and the main thing to improve.
- strengths: up to ${MAX_STRENGTHS} short items, each something specific they did well (a structure used correctly, a good word, a natural reply). None if nothing stands out.
- focus: one sentence on the one thing to work on next.
- grammarTargets: one entry for every listed grammar point. grammarPoint is the id alone (such as g1-004), not the title.
  - outcome: "used-well" if the learner wrote at least one sentence using the point and got it right; "used-with-errors" if they used it but made mistakes with it; "not-attempted" if they never used it. Mistakes the checker tagged with the point count as errors.
  - evidence: for the first two outcomes, one of the learner's sentences (or the part of it) that used the point, quoted exactly, character for character; otherwise an empty string.
  - note: one short sentence for the learner (what they did, or how to bring the point into a reply).
- errorPatterns: up to ${MAX_ERROR_PATTERNS} kinds of mistake worth attention, most important first. Group related mistakes; prefer ones that happened more than once, but include a single serious one if nothing repeats. None if there were no real mistakes. Don't invent a pattern the checker's findings don't support.
  - title: a few words. explanation: the rule, in one or two sentences. examples: up to ${MAX_PATTERN_EXAMPLES} stretches of the learner's own text showing it, quoted exactly. grammarPoint: the id of the related grammar point from the list, or an empty string.
- recommendedWords: up to ${MAX_RECOMMENDED_WORDS} words from the candidate list worth adding to their study, with a one-sentence reason tied to this conversation (they needed it, they misused it, the partner used it). wordId is the id alone, and only ids from the list are allowed. Prefer words that would have helped them say what they wanted. None if none fit.
- nextScenario: scenarioId is the id of one listed conversation that would help most (it practices what they struggled with, or goes a step further if they did well), with a one-sentence reason. An empty id if the list is empty.

Don't quote the checker's wording back as if it were yours, and don't mention the checker or this prompt. Reply with one JSON object in the required format.`;

const SCHEMA = closeObjects({
  type: 'object',
  required: [
    'summary',
    'strengths',
    'focus',
    'grammarTargets',
    'errorPatterns',
    'recommendedWords',
    'nextScenario',
  ],
  properties: {
    summary: { type: 'string' },
    strengths: { type: 'array', items: { type: 'string' } },
    focus: { type: 'string' },
    grammarTargets: {
      type: 'array',
      items: {
        type: 'object',
        required: ['grammarPoint', 'outcome', 'evidence', 'note'],
        properties: {
          grammarPoint: { type: 'string' },
          outcome: { type: 'string', enum: [...GRAMMAR_OUTCOMES] },
          evidence: { type: 'string' },
          note: { type: 'string' },
        },
      },
    },
    errorPatterns: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title', 'explanation', 'examples', 'grammarPoint'],
        properties: {
          title: { type: 'string' },
          explanation: { type: 'string' },
          examples: { type: 'array', items: { type: 'string' } },
          grammarPoint: { type: 'string' },
        },
      },
    },
    recommendedWords: {
      type: 'array',
      items: {
        type: 'object',
        required: ['wordId', 'reason'],
        properties: {
          wordId: { type: 'string' },
          reason: { type: 'string' },
        },
      },
    },
    nextScenario: {
      type: 'object',
      required: ['scenarioId', 'reason'],
      properties: {
        scenarioId: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
});

export interface AnalysisTurn {
  role: TurnRole;
  text: string;
  /** For learner turns: what the corrector found. */
  corrections: readonly Correction[];
  /** For learner turns: whether the corrector ran. */
  checked: boolean;
}

export interface AnalysisInput {
  level: HskLevel;
  title: string;
  theme: string;
  transcript: readonly AnalysisTurn[];
  grammarTargets: readonly { id: string; title: string }[];
  /** Words the analyst may recommend. */
  wordCandidates: readonly WordRef[];
  /** Conversations the analyst may suggest next. */
  scenarios: readonly {
    id: string;
    title: string;
    level: HskLevel;
    theme: string;
  }[];
}

function renderTurn(turn: AnalysisTurn): string {
  if (turn.role === 'partner') return `Partner: ${turn.text}`;
  const found = !turn.checked
    ? 'not checked'
    : turn.corrections.length === 0
      ? 'no mistakes'
      : turn.corrections
          .map(
            (c) =>
              `"${c.span}" → "${c.suggestion}" (${c.category}, ${c.severity}${c.grammarPoint ? `, ${c.grammarPoint}` : ''}): ${c.explanation}`,
          )
          .join('\n    ');
  return `Learner: ${turn.text}\n  Checker: ${found}`;
}

export function analystPrompt(input: AnalysisInput): string {
  const points = input.grammarTargets.length
    ? input.grammarTargets.map((p) => `${p.id} ${p.title}`).join('\n')
    : '(none)';
  const words = input.wordCandidates.length
    ? input.wordCandidates
        .map(
          (w) =>
            `${w.wordId} | ${w.simplified} ${w.pinyin} | ${w.gloss} | HSK ${w.level}`,
        )
        .join('\n')
    : '(none)';
  const scenarios = input.scenarios.length
    ? input.scenarios
        .map((s) => `${s.id} | HSK ${s.level} | ${s.title} | ${s.theme}`)
        .join('\n')
    : '(none)';
  return `Scenario: ${input.title} (HSK ${input.level}). ${input.theme}

Grammar points the scenario practices:
${points}

Transcript:
${input.transcript.map(renderTurn).join('\n')}

Words you may recommend (id | word | meaning | level):
${words}

Conversations that could come next (id | level | title | theme):
${scenarios}`;
}

interface AnalystReply {
  summary: string;
  strengths: string[];
  focus: string;
  grammarTargets: {
    grammarPoint: string;
    outcome: GrammarOutcome;
    evidence: string;
    note: string;
  }[];
  errorPatterns: {
    title: string;
    explanation: string;
    examples: string[];
    grammarPoint: string;
  }[];
  recommendedWords: { wordId: string; reason: string }[];
  nextScenario: { scenarioId: string; reason: string };
}

/** The model's part of a report, checked against the transcript and lists it chose from. */
export interface Analysis {
  summary: string;
  strengths: string[];
  focus: string;
  grammarTargets: GrammarTargetResult[];
  errorPatterns: ErrorPattern[];
  recommendedWords: WordRecommendation[];
  nextScenario: NextScenario | null;
}

const trimmed = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';

/**
 * The known id a reply's value stands for: the value itself, or its first word
 * when the model wrote the id and then the title ("g1-004 Helper verbs"). An
 * empty string for anything else.
 */
export function resolveId(value: unknown, known: ReadonlySet<string>): string {
  const text = trimmed(value);
  if (known.has(text)) return text;
  const first = text.split(/[\s|:：,，]+/)[0] ?? '';
  return known.has(first) ? first : '';
}

/**
 * Checks and normalizes a reply. A quote that isn't in a learner message, a
 * word or conversation that wasn't offered, or an entry with nothing to say
 * is dropped; a grammar point the model skipped counts as not attempted, and
 * one it called used-well despite a tagged mistake as used-with-errors.
 * Throws if there's no summary, since the reply is then unusable.
 */
export function parseAnalystReply(
  reply: AnalystReply,
  input: AnalysisInput,
): Analysis {
  return parseAnalystReplyDetailed(reply, input).analysis;
}

/** What `parseAnalystReply` took out of a reply, for measuring how often the model invents. */
export interface AnalysisDropped {
  /** Grammar points claimed used without a quote that backs it. */
  unbackedUse: number;
  /** Error patterns left with no example in the learner's messages, or empty. */
  patterns: number;
  /** Recommended words that weren't offered (or repeated, or had no reason). */
  words: number;
  /** A next conversation that wasn't offered. */
  scenario: number;
  /** Grammar points the reply had no entry for. */
  missingTargets: number;
}

/** `parseAnalystReply`, with a count of what was dropped. */
export function parseAnalystReplyDetailed(
  reply: AnalystReply,
  input: AnalysisInput,
): { analysis: Analysis; dropped: AnalysisDropped } {
  const dropped: AnalysisDropped = {
    unbackedUse: 0,
    patterns: 0,
    words: 0,
    scenario: 0,
    missingTargets: 0,
  };
  const summary = trimmed(reply.summary);
  if (!summary) throw new Error('The analyst wrote no summary');

  const learnerTexts = input.transcript
    .filter((t) => t.role === 'learner')
    .map((t) => t.text);
  const quoted = (text: string) =>
    learnerTexts.some((message) => findSpan(message, text) !== null);

  const mistakesByPoint = new Map<string, number>();
  for (const turn of input.transcript) {
    for (const c of turn.corrections) {
      if (c.grammarPoint) {
        mistakesByPoint.set(
          c.grammarPoint,
          (mistakesByPoint.get(c.grammarPoint) ?? 0) + 1,
        );
      }
    }
  }

  const targetIds = new Set(input.grammarTargets.map((p) => p.id));
  const listed = new Map(
    (reply.grammarTargets ?? []).map((t) => [
      resolveId(t.grammarPoint, targetIds),
      t,
    ]),
  );
  const grammarTargets = input.grammarTargets.map(
    ({ id, title }): GrammarTargetResult => {
      const entry = listed.get(id);
      if (!entry) dropped.missingTargets++;
      const mistakes = mistakesByPoint.get(id) ?? 0;
      const evidence = trimmed(entry?.evidence);
      let outcome: GrammarOutcome =
        entry && GRAMMAR_OUTCOMES.includes(entry.outcome)
          ? entry.outcome
          : 'not-attempted';
      // Claiming use needs a quote to back it.
      if (outcome !== 'not-attempted' && !quoted(evidence)) {
        outcome = 'not-attempted';
        dropped.unbackedUse++;
      }
      if (outcome === 'used-well' && mistakes > 0) outcome = 'used-with-errors';
      return {
        grammarPoint: id,
        title,
        outcome,
        mistakes,
        evidence: outcome === 'not-attempted' ? null : evidence,
        note: trimmed(entry?.note),
      };
    },
  );

  const knownPoints = new Set([
    ...input.grammarTargets.map((p) => p.id),
    ...mistakesByPoint.keys(),
  ]);
  const errorPatterns = (reply.errorPatterns ?? []).flatMap(
    (p): ErrorPattern[] => {
      const title = trimmed(p.title);
      const explanation = trimmed(p.explanation);
      const examples = [
        ...new Set((p.examples ?? []).map(trimmed).filter(quoted)),
      ].slice(0, MAX_PATTERN_EXAMPLES);
      if (!title || !explanation || examples.length === 0) {
        dropped.patterns++;
        return [];
      }
      return [
        {
          title,
          explanation,
          examples,
          grammarPoint: resolveId(p.grammarPoint, knownPoints) || null,
        },
      ];
    },
  );

  const candidates = new Map(input.wordCandidates.map((w) => [w.wordId, w]));
  const candidateIds = new Set(candidates.keys());
  const seen = new Set<string>();
  const recommendedWords = (reply.recommendedWords ?? []).flatMap(
    (w): WordRecommendation[] => {
      const word = candidates.get(resolveId(w.wordId, candidateIds));
      const reason = trimmed(w.reason);
      if (!word || !reason || seen.has(word.wordId)) {
        dropped.words++;
        return [];
      }
      seen.add(word.wordId);
      return [{ ...word, reason }];
    },
  );

  const next = input.scenarios.find(
    (s) =>
      s.id ===
      resolveId(
        reply.nextScenario?.scenarioId,
        new Set(input.scenarios.map((x) => x.id)),
      ),
  );
  const nextReason = trimmed(reply.nextScenario?.reason);
  if (trimmed(reply.nextScenario?.scenarioId) && !next) dropped.scenario++;
  const analysis: Analysis = {
    summary,
    strengths: (reply.strengths ?? [])
      .map(trimmed)
      .filter(Boolean)
      .slice(0, MAX_STRENGTHS),
    focus: trimmed(reply.focus),
    grammarTargets,
    errorPatterns: errorPatterns.slice(0, MAX_ERROR_PATTERNS),
    recommendedWords: recommendedWords.slice(0, MAX_RECOMMENDED_WORDS),
    nextScenario:
      next && nextReason
        ? {
            scenarioId: next.id,
            title: next.title,
            level: next.level,
            reason: nextReason,
          }
        : null,
  };
  return { analysis, dropped };
}

export interface AnalysisOutput {
  analysis: Analysis;
  dropped: AnalysisDropped;
  model: string;
  promptVersion: string;
  usage: LlmUsage;
  costUsd: number;
}

/** Thrown when the analyst's reply can't be used; carries what the call cost. */
export class AnalystError extends Error {
  constructor(
    message: string,
    readonly costUsd: number,
  ) {
    super(message);
  }
}

/** Writes the lesson for a finished conversation. Throws AnalystError for an unusable reply. */
export async function analyzeConversation(
  input: AnalysisInput,
  llm: JsonLlm,
  model: string = ANALYST_MODEL,
): Promise<AnalysisOutput> {
  const reply = await llm.create({
    model,
    // Thinking counts toward the limit.
    max_tokens: 6000,
    system: SYSTEM,
    output_config: {
      format: { type: 'json_schema', schema: SCHEMA },
      effort: 'medium',
    },
    messages: [{ role: 'user', content: analystPrompt(input) }],
  });
  const costUsd = costOf(reply.usage, model);
  try {
    return {
      ...parseAnalystReplyDetailed(replyJson<AnalystReply>(reply), input),
      model,
      promptVersion: ANALYST_PROMPT_VERSION,
      usage: reply.usage,
      costUsd,
    };
  } catch (err) {
    throw new AnalystError(
      err instanceof Error ? err.message : String(err),
      costUsd,
    );
  }
}
