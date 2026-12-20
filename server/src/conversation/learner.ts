// What the conversation tools know about the signed-in learner: which words
// they've started, their settings, and the mistakes they've made lately.

import {
  parseCardKey,
  type CardSummary,
  type CorrectionCategory,
  type GradingResult,
  type HskLevel,
} from '@hanyu/shared';
import { loadCardSummaries } from '../scheduling.js';
import {
  ConversationTurnModel,
  TranslationGradingModel,
} from '../models/index.js';
import type { UserDocument } from '../models/user.js';

export interface LearnerError {
  /** Where it was caught: a graded translation or an earlier conversation. */
  source: 'translation' | 'conversation';
  category: string;
  severity: 'major' | 'minor';
  /** What the learner wrote. */
  span: string;
  explanation: string;
  suggestion: string;
  at: Date;
}

export interface LearnerState {
  /** The HSK levels the learner studies. */
  levels: readonly HskLevel[];
  /** Added words (IDs), oldest first, started or not. */
  addedWords: readonly string[];
  /** Word pinyin cards by word ID. */
  wordCards: ReadonlyMap<string, CardSummary>;
  /** Newest first. */
  errors: readonly LearnerError[];
}

/** Word cards by word ID, from the cards keyed `word:<id>:pinyin`. */
export function wordCardsById(
  cards: ReadonlyMap<string, CardSummary>,
): Map<string, CardSummary> {
  const byId = new Map<string, CardSummary>();
  for (const [key, summary] of cards) {
    const parsed = parseCardKey(key);
    if (parsed?.noteType === 'word' && parsed.kind === 'pinyin') {
      byId.set(parsed.noteId, summary);
    }
  }
  return byId;
}

const ERROR_LIMIT = 30;

export async function loadLearnerState(
  user: UserDocument,
): Promise<LearnerState> {
  const [cards, gradings, turns] = await Promise.all([
    loadCardSummaries(user._id),
    // Chinese the learner wrote: English → Chinese translations.
    TranslationGradingModel.find(
      { userId: user._id, direction: 'en-zh', status: 'graded' },
      { result: 1, createdAt: 1 },
    )
      .sort({ createdAt: -1 })
      .limit(10)
      .lean<{ result: GradingResult | null; createdAt: Date }[]>(),
    ConversationTurnModel.find(
      { userId: user._id, role: 'learner', 'corrections.0': { $exists: true } },
      { corrections: 1, createdAt: 1 },
    )
      .sort({ createdAt: -1 })
      .limit(20)
      .lean<
        {
          corrections: {
            category: CorrectionCategory;
            severity: 'major' | 'minor';
            span: string;
            explanation: string;
            suggestion: string;
          }[];
          createdAt: Date;
        }[]
      >(),
  ]);

  const errors: LearnerError[] = [
    ...gradings.flatMap(({ result, createdAt }) =>
      (result?.errors ?? []).map((e) => ({
        source: 'translation' as const,
        category: e.criterion,
        severity: e.severity,
        span: e.translationSpan,
        explanation: e.explanation,
        suggestion: e.suggestion,
        at: createdAt,
      })),
    ),
    ...turns.flatMap(({ corrections, createdAt }) =>
      corrections.map((c) => ({
        source: 'conversation' as const,
        category: c.category,
        severity: c.severity,
        span: c.span,
        explanation: c.explanation,
        suggestion: c.suggestion,
        at: createdAt,
      })),
    ),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, ERROR_LIMIT);

  return {
    levels: (user.settings?.levels ?? [1]) as HskLevel[],
    addedWords: user.settings?.addedWords ?? [],
    wordCards: wordCardsById(cards),
    errors,
  };
}
