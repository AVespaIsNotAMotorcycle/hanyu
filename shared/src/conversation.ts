// Conversations: a short chat in Chinese with an AI partner, organised around
// a scenario (a theme and the grammar it reinforces). The partner writes mostly
// in words the learner has started; a separate call corrects each learner
// message, and an analysis at the end turns the chat into a lesson. Scenarios
// are generated offline (like passages) and seeded; the turns are written at
// request time through the Express API.

import type { HskLevel } from './content.js';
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
}

/** What a list shows of a scenario: nothing the model alone should see. */
export type ConversationScenarioSummary = Pick<
  ConversationScenario,
  '_id' | 'level' | 'title' | 'theme' | 'grammarTargets'
>;

export type ConversationStatus = 'active' | 'finished';

export interface ConversationSummary {
  _id: string;
  scenarioId: string;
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

export interface ConversationTurn {
  _id: string;
  conversationId: string;
  /** 0-based position in the conversation. */
  index: number;
  role: TurnRole;
  text: string;
  /** For learner turns: what the corrector found (empty if the message was fine). */
  corrections: Correction[];
  /** For partner turns: the tools it called. */
  toolCalls: ToolCallRecord[];
  /** For partner turns. */
  usage: TurnUsage | null;
  createdAt: string;
}

/** How many learner messages one conversation allows. */
export const MAX_CONVERSATION_TURNS = 20;
/** Longest learner message, in characters. */
export const MAX_LEARNER_MESSAGE_LENGTH = 400;
