// The embeds: handwriting, graded translation, and conversation, framed by
// other sites and usable without an account (/embed/... pages over
// /api/embed). Nothing here reads or writes a user's data.

import type {
  ConversationLimits,
  ConversationScenarioSummary,
  TurnLookup,
} from './conversation.js';
import type { WordNote } from './content.js';
import type { CharacterContent } from './dataset.js';
import type { GradingLimits, TranslationGrading } from './grading.js';
import type { TranslatePrompt } from './translate.js';

/** The characters the drawing embed goes through when the page names none. */
export const EMBED_CHARACTERS = [...'你好我人大小中国水茶学生'];

/** GET /api/embed/characters/:character? */
export interface EmbedCharacterResponse {
  character: CharacterContent;
  /** The most common early word written with it, for the prompt. */
  word: Pick<
    WordNote,
    '_id' | 'simplified' | 'citationPinyin' | 'definitions'
  > | null;
  /** The character to offer after this one. */
  next: string;
}

/** GET /api/embed/translate/:id? */
export interface EmbedTranslateResponse {
  /** Never includes the reference translation. */
  exercise: TranslatePrompt;
  limits: GradingLimits;
  /** The exercise to offer after this one (it may be the same one). */
  next: string;
}

/** POST /api/embed/translate/:id/gradings (body: { translation }) */
export interface EmbedGradingResponse {
  grading: TranslationGrading;
  limits: GradingLimits;
}

/** GET /api/embed/conversations/:scenarioId? */
export interface EmbedConversationResponse {
  scenario: ConversationScenarioSummary;
  /** What the partner says first. */
  opening: string;
  lookup: TurnLookup;
  limits: ConversationLimits;
  /** The scenario to offer after this one (it may be the same one). */
  next: string;
}

/**
 * POST /api/embed/conversations/:scenarioId/turns. Streams the same
 * ConversationStreamEvents as a signed-in conversation. The first message
 * leaves `conversationId` out; later ones send the one its turns carry.
 */
export interface EmbedTurnRequest {
  text: string;
  conversationId?: string;
}
