// Reading passages: generated offline (data/src/passages), verified, stored
// as JSON in data/passages, loaded into MongoDB, and read in the client.

import {
  cardKey,
  type GrammarPoint,
  type HskLevel,
  type WordNote,
} from './content.js';
import type { CardSummary } from './queue.js';

/** Marks the gap in a cloze sentence. */
export const CLOZE_BLANK = '＿＿';

/** Share of a passage's tokens that must be at or below its level. */
export const MIN_LEVEL_SHARE = 0.95;

/** A grammar point the passage exercises, with the text that shows it. */
export interface PassageGrammarUse {
  /** Grammar point ID (`g1-008`). */
  grammarId: string;
  /** A span quoted from the passage that uses it. */
  example: string;
}

export interface ChoiceQuestion {
  id: string;
  type: 'choice';
  /** The question, in Chinese at the passage's level. */
  prompt: string;
  /** English translation of the prompt, shown on request. */
  promptEnglish: string;
  /** Four options, in Chinese. */
  options: string[];
  /** Index of the correct option. */
  answer: number;
  /** Why it's right, in English, shown after answering. */
  explanation: string;
}

export interface ClozeQuestion {
  id: string;
  type: 'cloze';
  /** A sentence from the passage with CLOZE_BLANK where the answer goes. */
  sentence: string;
  /** The missing word: an HSK word at or below the level. */
  answer: string;
  /** Other words that fit just as well. */
  alsoAccepted: string[];
  /** An English hint for the missing word. */
  hint: string;
}

export type PassageQuestion = ChoiceQuestion | ClozeQuestion;

export interface LevelCheck {
  /** Hanzi tokens from the segmenter. */
  tokens: number;
  /** Tokens that are (or split into) HSK words at or below the level, or declared names. */
  atOrBelowLevel: number;
  share: number;
  /** Distinct tokens above the level or outside HSK. */
  offLevel: string[];
}

/**
 * The automated answer-key check: a second model call answers the questions
 * from the passage alone, without the key, and reports problems. Passages
 * load only if it passed.
 */
export interface AnswerKeyCheck {
  model: string;
  promptVersion: string;
  checkedAt: string;
  passed: boolean;
  /** The checker's answer to each question, in question order. */
  answers: {
    questionId: string;
    /** The option it picked, or the word it filled in. */
    given: string;
    agrees: boolean;
    /** Other options it found defensible, or other words that fit. */
    alternatives: string[];
  }[];
  /** Problems with the passage or questions. A major one fails the check. */
  issues: { severity: 'major' | 'minor'; description: string }[];
  costUsd: number;
}

/** A spot-check by hand (npm run passages:review). */
export interface PassageReview {
  verdict: 'approved';
  reviewedAt: string;
  note: string;
}

/**
 * `passage`: a text of several paragraphs with six questions, read in the
 * library. `chunk`: one short paragraph with one choice and one cloze
 * question, small enough to be one step in a practice session.
 */
export type PassageFormat = 'passage' | 'chunk';

export interface Passage {
  /** `p1-0001`: level, then a sequence number. */
  _id: string;
  level: HskLevel;
  /** Missing in files from before chunks: a `passage`. */
  format?: PassageFormat;
  title: string;
  titleEnglish: string;
  /** Paragraphs separated by blank lines. */
  text: string;
  /** Names used in the passage (not HSK words; counted as known). */
  names: string[];
  grammar: PassageGrammarUse[];
  questions: PassageQuestion[];
  /**
   * The text segmented into words, one list per paragraph (each list joins
   * back into its paragraph). Compounds jieba groups are split into HSK
   * words, so each token can be looked up.
   */
  tokens: string[][];
  /**
   * A reference English translation per paragraph, for translation
   * exercises (`npm run passages:translate`). Null until generated.
   */
  translation: string[] | null;
  verification: LevelCheck;
  /** Null until `npm run passages:check` has run. */
  answerKeyCheck: AnswerKeyCheck | null;
  /** Null until spot-checked by hand. */
  review: PassageReview | null;
  generation: {
    model: string;
    promptVersion: string;
    generatedAt: string;
    attempts: number;
    costUsd: number;
  };
}

/** For lists: everything but the text and questions. */
export interface PassageSummary {
  _id: string;
  level: HskLevel;
  format: PassageFormat;
  title: string;
  titleEnglish: string;
  /** Characters in the text. */
  length: number;
  grammarIds: string[];
  questionCount: number;
  /** Paragraphs that have a reference translation (translation exercises). */
  translatable: boolean;
  /** How many paragraphs have one. */
  translationCount: number;
  /** The words in the text (names left out), for recommendations. */
  vocabulary: PassageWord[];
  /**
   * The signed-in user's questions answered so far, answered right, and
   * paragraphs with a graded translation.
   */
  progress: { answered: number; correct: number; translated: number };
}

/**
 * The passages a practice session can use: chunks, at each level that has
 * any, and otherwise that level's whole passages. The library lists
 * everything.
 */
export function sessionPassages<
  T extends Pick<PassageSummary, 'level' | 'format'>,
>(passages: readonly T[]): T[] {
  const chunkLevels = new Set(
    passages.filter((p) => p.format === 'chunk').map((p) => p.level),
  );
  return passages.filter(
    (p) => p.format === 'chunk' || !chunkLevels.has(p.level),
  );
}

/** Paragraphs with a translation exercise: those with a reference translation. */
export function translationCount(
  passage: Pick<Passage, 'text' | 'translation'>,
): number {
  return Math.min(
    paragraphs(passage.text).length,
    passage.translation?.length ?? 0,
  );
}

/**
 * How much of a passage is finished, from 0 to 100: every question answered
 * and every paragraph translated. Rounds down, so 100 means all of it.
 */
export function passageCompletion({
  questionCount,
  translationCount,
  progress,
}: Pick<
  PassageSummary,
  'questionCount' | 'translationCount' | 'progress'
>): number {
  const total = questionCount + translationCount;
  if (total === 0) return 0;
  return Math.floor(((progress.answered + progress.translated) / total) * 100);
}

/** A distinct token in a passage and the HSK words it could be. */
export interface PassageWord {
  text: string;
  /** Word IDs with this simplified form (several for homographs); empty outside HSK. */
  wordIds: string[];
  /** Occurrences in the text. */
  count: number;
}

/** GET /api/passages, or GET /api/passages?level=N for one level. */
export interface PassagesResponse {
  passages: PassageSummary[];
}

/** GET /api/grammar: the grammar points reading passages exercise. */
export interface GrammarResponse {
  points: GrammarPoint[];
}

/** GET /api/passages/:id */
export interface PassageResponse {
  passage: Passage;
  /** The grammar points the passage exercises, for display. */
  grammarPoints: GrammarPoint[];
  /** Every HSK word whose simplified form is a token, for tap-to-look-up. */
  words: WordNote[];
  /** The signed-in user's record on each question answered before. */
  progress: QuestionProgress[];
}

/** How a question was answered: picking an option, typing, or writing. */
export type AnswerMethod = 'choice' | 'typed' | 'handwriting';

/**
 * A user's record on one question. Only whether each answer was right is
 * kept, not the answer, so a question always starts blank.
 */
export interface QuestionProgress {
  questionId: string;
  attempts: number;
  /** Best grade: answered right at least once. */
  correct: boolean;
  lastAnsweredAt: string;
}

export interface RecordAnswerRequest {
  questionId: string;
  method: AnswerMethod;
  correct: boolean;
}

export interface RecordAnswerResponse {
  progress: QuestionProgress;
}

/** Strips what shouldn't decide a typed answer: spaces, punctuation, width. */
export function normalizeHanziAnswer(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .trim();
}

/** Whether typed text answers a cloze question. */
export function checkClozeAnswer(
  typed: string,
  question: Pick<ClozeQuestion, 'answer' | 'alsoAccepted'>,
): boolean {
  const answer = normalizeHanziAnswer(typed);
  return (
    answer !== '' &&
    [question.answer, ...question.alsoAccepted].some(
      (accepted) => normalizeHanziAnswer(accepted) === answer,
    )
  );
}

/** The passage paragraphs. */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Whether a token has hanzi, i.e. is a word to look up rather than punctuation. */
export function isHanziToken(token: string): boolean {
  return /\p{Script=Han}/u.test(token);
}

// --- Recommendations ------------------------------------------------------------

export interface Familiarity {
  /** Token occurrences whose word is in review (learned). */
  known: number;
  /** Token occurrences whose word is started but still in (re)learning. */
  learning: number;
  total: number;
  /** (known + learning / 2) / total: 0 to 1. */
  score: number;
}

/**
 * How much of a passage's text a learner knows, from their pinyin cards. A
 * homograph counts as known if any of its words is.
 */
export function passageFamiliarity(
  vocabulary: readonly PassageWord[],
  summaries: ReadonlyMap<string, CardSummary>,
): Familiarity {
  let known = 0;
  let learning = 0;
  let total = 0;
  for (const { wordIds, count } of vocabulary) {
    total += count;
    const phases = wordIds.flatMap((id) => {
      const summary = summaries.get(cardKey('word', id, 'pinyin'));
      return summary ? [summary.schedule.phase] : [];
    });
    if (phases.includes('review')) known += count;
    else if (phases.length) learning += count;
  }
  return {
    known,
    learning,
    total,
    score: total ? (known + learning / 2) / total : 0,
  };
}

export interface Recommendation {
  passage: PassageSummary;
  familiarity: Familiarity;
}

/**
 * Passages to read next: unread ones (all of them, once everything is read),
 * most familiar first, then lower levels. Mostly-known vocabulary makes for
 * reading practice rather than decoding.
 */
export function recommendPassages(
  passages: readonly PassageSummary[],
  summaries: ReadonlyMap<string, CardSummary>,
  read: ReadonlySet<string>,
  limit = 3,
): Recommendation[] {
  const unread = passages.filter((p) => !read.has(p._id));
  return (unread.length ? unread : passages)
    .map((passage) => ({
      passage,
      familiarity: passageFamiliarity(passage.vocabulary, summaries),
    }))
    .sort(
      (a, b) =>
        b.familiarity.score - a.familiarity.score ||
        a.passage.level - b.passage.level ||
        a.passage._id.localeCompare(b.passage._id),
    )
    .slice(0, limit);
}

/** The share of a text's words that are known, from 0 to 1. */
export function knownShare({ known, total }: Familiarity): number {
  return total ? known / total : 0;
}

export interface GrammarIndexEntry {
  point: GrammarPoint;
  /** The passages that exercise it, the highest share of known words first. */
  passages: PassageSummary[];
  /** The highest share of known words among them, from 0 to 1. */
  bestKnown: number;
}

/**
 * The grammar points passages exercise, by each point's best passage for this
 * learner: the highest share of known words first, then lower levels.
 */
export function grammarIndex(
  points: readonly GrammarPoint[],
  passages: readonly PassageSummary[],
  summaries: ReadonlyMap<string, CardSummary>,
): GrammarIndexEntry[] {
  const known = new Map(
    passages.map((p) => [
      p._id,
      knownShare(passageFamiliarity(p.vocabulary, summaries)),
    ]),
  );
  return points
    .map((point): GrammarIndexEntry => {
      const using = passages
        .filter((p) => p.grammarIds.includes(point._id))
        .sort(
          (a, b) =>
            known.get(b._id)! - known.get(a._id)! || a._id.localeCompare(b._id),
        );
      return {
        point,
        passages: using,
        bestKnown: using[0] ? known.get(using[0]._id)! : 0,
      };
    })
    .filter((entry) => entry.passages.length > 0)
    .sort(
      (a, b) =>
        b.bestKnown - a.bestKnown ||
        a.point.level - b.point.level ||
        a.point.order - b.point.order,
    );
}
