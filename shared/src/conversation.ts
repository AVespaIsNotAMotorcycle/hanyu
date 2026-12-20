// Conversations: a short chat in Chinese with an AI partner, organised around
// a scenario (a theme and the grammar it reinforces). The partner writes mostly
// in words the learner has started; a separate call corrects each learner
// message, and an analysis at the end turns the chat into a lesson. Scenarios
// are generated offline (like passages) and seeded; the turns are written at
// request time through the Express API.

import type { HskLevel, WordNote } from './content.js';
import { SONNET } from './llm.js';
import type { LevelCheck } from './passages.js';

export interface ConversationScenario {
  /** `c1-0001`: level, then a sequence number. */
  _id: string;
  level: HskLevel;
  /** A short English title for the list, e.g. "Ordering at a café". */
  title: string;
  /** The theme, in English. */
  theme: string;
  /**
   * Who the partner is and the situation, in English. Goes to the model,
   * not the learner.
   */
  setup: string;
  /** Grammar points (`g1-001`) the conversation should draw the learner into. */
  grammarTargets: string[];
  /** Words (HSK word IDs) worth using in this scenario. */
  targetWords: string[];
  /** Names the partner may use (not HSK words; counted as known). */
  names: string[];
  /** The partner's first message, in Chinese. */
  opening: string;
  /** The level check on the opening. */
  verification: LevelCheck;
  /** How a generated scenario was made; absent on hand-written ones. */
  generation?: {
    model: string;
    promptVersion: string;
    generatedAt: string;
    attempts: number;
    costUsd: number;
  };
}

/** What a list shows of a scenario: nothing the model alone should see. */
export type ConversationScenarioSummary = Pick<
  ConversationScenario,
  '_id' | 'level' | 'title' | 'theme' | 'grammarTargets'
>;

/** The conversation partner's model. */
export const PARTNER_MODEL = SONNET;
/**
 * Bump for any change to the partner's instructions or tools, then run
 * `npm run conversations:eval-partner` (a test fails until results exist for
 * the version).
 */
export const PARTNER_PROMPT_VERSION = '2';

export type ConversationStatus = 'active' | 'finished';

export interface ConversationSummary {
  _id: string;
  scenarioId: string;
  /** The scenario's title. */
  title: string;
  status: ConversationStatus;
  /** Learner messages so far. */
  turns: number;
  createdAt: string;
  updatedAt: string;
}

export type TurnRole = 'learner' | 'partner';

export type CorrectionCategory =
  'grammar' | 'word-choice' | 'characters' | 'naturalness';

/** A problem the corrector found in one learner message. */
export interface Correction {
  category: CorrectionCategory;
  /** Major if it changes the meaning or isn't grammatical; minor otherwise. */
  severity: 'major' | 'minor';
  /** Quoted from the message, character for character. */
  span: string;
  /** Where the span is (UTF-16 offset), or null if it isn't found verbatim. */
  start: number | null;
  /** A short explanation for the learner, in English. */
  explanation: string;
  /** How a native speaker would put it. */
  suggestion: string;
  /** The grammar point this relates to, if it matches one the app teaches. */
  grammarPoint: string | null;
}

/**
 * How the corrector did on a learner message: it found nothing wrong or
 * something (`checked`), or its call failed (`failed`). A message it hasn't
 * been run on (still waiting, or conversations without a corrector) has none.
 */
export type CorrectionStatus = 'checked' | 'failed';

/** A tool the partner called while writing a reply. */
export interface ToolCallRecord {
  name: string;
  /** The input as the model sent it. */
  input: unknown;
  /** A one-line description of the result, for the UI. */
  summary: string;
  ok: boolean;
}

/** What one turn's model calls cost. */
export interface TurnUsage {
  model: string;
  /** Model calls, including each round of a tool loop. */
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  /** Request to last token, in milliseconds. */
  latencyMs: number;
  /** Request to first streamed text, or null if none was streamed. */
  ttftMs: number | null;
}

/** A partner message cut into words, for tap-to-look-up. */
export interface TurnLookup {
  /** Joins back into the message; paragraph breaks are `\n` tokens. */
  tokens: string[];
  /** The HSK entries for the words in it (homographs included). */
  words: WordNote[];
  /** The scenario's names that appear in it (not HSK words). */
  names: string[];
}

export interface ConversationTurn {
  _id: string;
  conversationId: string;
  /** 0-based position in the conversation. */
  index: number;
  role: TurnRole;
  text: string;
  /** For learner turns: what the corrector found (empty if the message was fine). */
  corrections: Correction[];
  /** For learner turns: whether the corrector ran, so "no mistakes" isn't mistaken for a failure. */
  correctionStatus: CorrectionStatus | null;
  /** For partner turns: the tools it called. */
  toolCalls: ToolCallRecord[];
  /** For partner turns. */
  usage: TurnUsage | null;
  /** For partner turns: the message cut into words, added when it is served. */
  lookup?: TurnLookup;
  createdAt: string;
}

/** How many learner messages one conversation allows. */
export const MAX_CONVERSATION_TURNS = 20;
/** Longest learner message, in characters. */
export const MAX_LEARNER_MESSAGE_LENGTH = 400;

/** How many conversation messages a user has left. */
export interface ConversationLimits {
  /** Messages sent in the last 24 hours. */
  used: number;
  dailyLimit: number;
  /** Why conversations are unavailable now, or null if they're available. */
  unavailable: string | null;
  /** Set when the reason is the user's AI allowance (answered with 402). */
  allowanceBlocked?: boolean;
}

/** A word, as the lesson report shows it. */
export interface WordRef {
  wordId: string;
  simplified: string;
  pinyin: string;
  /** A short English gloss. */
  gloss: string;
  level: HskLevel;
}

/** What the conversation showed, counted from the transcript (no model involved). */
export interface ReportStats {
  learnerMessages: number;
  /** Hanzi the learner wrote. */
  learnerCharacters: number;
  /** Hanzi the partner wrote. */
  partnerCharacters: number;
  /** Distinct HSK words the learner wrote. */
  distinctWords: number;
  /** Of those, the words the partner hadn't used before the learner did. */
  ownWords: number;
  /** Messages the corrector found nothing wrong with. */
  cleanMessages: number;
  /** Messages with at least one mistake. */
  mistakeMessages: number;
  /** Messages the corrector didn't check (it failed, or wasn't running). */
  uncheckedMessages: number;
  mistakes: {
    total: number;
    major: number;
    byCategory: Record<CorrectionCategory, number>;
  };
  /** HSK words the learner wrote that they haven't started studying. */
  usedUnstarted: WordRef[];
}

/** How the learner did with one of the scenario's grammar points. */
export type GrammarOutcome = 'used-well' | 'used-with-errors' | 'not-attempted';

export interface GrammarTargetResult {
  grammarPoint: string;
  /** The point's English title. */
  title: string;
  outcome: GrammarOutcome;
  /** Corrections tagged with this point. */
  mistakes: number;
  /** A learner sentence that used it, quoted; null if they didn't. */
  evidence: string | null;
  /** A short note for the learner, in English. */
  note: string;
}

/** A kind of mistake the learner made more than once, or one worth a closer look. */
export interface ErrorPattern {
  title: string;
  explanation: string;
  /** Quoted from the learner's messages. */
  examples: string[];
  grammarPoint: string | null;
}

export interface WordRecommendation extends WordRef {
  /** Why it's worth learning, from this conversation. */
  reason: string;
}

export interface NextScenario {
  scenarioId: string;
  title: string;
  level: HskLevel;
  reason: string;
}

/**
 * The lesson after a finished conversation: counts from the transcript, and
 * the analyst's reading of it. Everything it points at (words, grammar
 * points, scenarios, quotes) is checked against real records before it's kept.
 */
export interface ConversationReport {
  generatedAt: string;
  model: string;
  promptVersion: string;
  /** Two or three sentences, in English. */
  summary: string;
  strengths: string[];
  /** The one thing to work on next. */
  focus: string;
  stats: ReportStats;
  grammarTargets: GrammarTargetResult[];
  errorPatterns: ErrorPattern[];
  recommendedWords: WordRecommendation[];
  nextScenario: NextScenario | null;
}

/** What one kind of call (a role on a model) has used. */
export interface UsageRow {
  role: 'partner' | 'corrector' | 'analyst';
  model: string;
  calls: number;
  /** Of those, calls that failed or were aborted (they still cost what they used). */
  failed: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** Mean time from request to last token, over calls that finished. */
  avgLatencyMs: number | null;
}

/**
 * GET /api/conversations/usage: the signed-in user's own calls, and the
 * month's spending across everyone against the budget (nothing about anyone
 * else's calls).
 */
export interface ConversationUsage {
  limits: ConversationLimits;
  /** Reports written in the last 24 hours. */
  reportsLast24h: number;
  /** The user's calls since the start of the month (UTC), by role and model. */
  month: UsageRow[];
  /** Everyone's conversation spending this month, and the cap. */
  spend: { monthUsd: number; budgetUsd: number };
}

/** GET /api/conversations/scenarios */
export interface ConversationScenariosResponse {
  scenarios: ConversationScenarioSummary[];
}

/** GET /api/conversations */
export interface ConversationListResponse {
  conversations: ConversationSummary[];
}

/**
 * POST /api/conversations (body: { scenarioId }), GET /api/conversations/:id,
 * and POST /api/conversations/:id/finish and /report (which return the
 * conversation as it is then).
 */
export interface ConversationResponse {
  conversation: ConversationSummary;
  scenario: ConversationScenarioSummary;
  /** In order, starting with the partner's opening. */
  turns: ConversationTurn[];
  limits: ConversationLimits;
  /** Once the conversation is finished and its report written. */
  report: ConversationReport | null;
}

/**
 * What POST /api/conversations/:id/turns (body: { text }) streams, one
 * `data: <json>` event at a time: the saved message, the reply as it's
 * written, the tools the partner uses, the corrections to the message, then
 * the saved reply (or an error).
 */
export type ConversationStreamEvent =
  | { type: 'turn'; turn: ConversationTurn }
  | { type: 'delta'; text: string }
  | { type: 'tool'; tool: ToolCallRecord }
  /** The corrector's verdict on a learner message; may arrive before or after the reply. */
  | {
      type: 'correction';
      turnId: string;
      status: CorrectionStatus;
      /** Empty when the check failed. */
      corrections: Correction[];
    }
  | { type: 'done'; turn: ConversationTurn; limits: ConversationLimits }
  | { type: 'error'; error: string };

/** One event on the wire. */
export function encodeStreamEvent(event: ConversationStreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/**
 * Parses a server-sent event stream arriving in arbitrary chunks. Comment
 * lines (the server's keep-alive pings) are ignored.
 */
export function createStreamParser(
  onEvent: (event: ConversationStreamEvent) => void,
) {
  let buffer = '';
  return {
    push(chunk: string) {
      buffer += chunk;
      let end;
      while ((end = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, '');
        const data = block
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, ''))
          .join('\n');
        if (data) onEvent(JSON.parse(data) as ConversationStreamEvent);
      }
    },
  };
}
