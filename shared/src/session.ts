// The practice session: SRS cards with exercises (reading, listening,
// translation) worked in among them. Pure functions, like the queue they
// build on, so every device plans the same session from the same inputs.

import type { ListeningSummary } from './listening.js';
import {
  passageCompletion,
  passageFamiliarity,
  knownShare,
  type PassageSummary,
} from './passages.js';
import type { ChecklistItem } from './activity.js';
import type { CardSummary, QueueItem } from './queue.js';
import type { TranslateSummary } from './translate.js';

export type ExerciseType = 'reading' | 'listening' | 'translate';

/** In the order the daily checklist lists them. */
export const EXERCISE_TYPES: readonly ExerciseType[] = [
  'reading',
  'listening',
  'translate',
];

/** An exercise a session could include, from its list entry. */
export interface ExerciseCandidate {
  type: ExerciseType;
  /** Passage (`p…`), listening (`l…`), or translate (`t…`) ID. */
  id: string;
  level: number;
  /** Share of the exercise's words the learner knows, 0 to 1; null when the list doesn't say. */
  known: number | null;
  /** Everything in it has been done (questions answered, translation graded). */
  completed: boolean;
}

export function readingCandidate(
  passage: PassageSummary,
  summaries: ReadonlyMap<string, CardSummary>,
): ExerciseCandidate {
  return {
    type: 'reading',
    id: passage._id,
    level: passage.level,
    known: knownShare(passageFamiliarity(passage.vocabulary, summaries)),
    completed: passageCompletion(passage) >= 100,
  };
}

export function listeningCandidate(
  exercise: ListeningSummary,
): ExerciseCandidate {
  return {
    type: 'listening',
    id: exercise._id,
    level: exercise.level,
    known: null,
    completed:
      exercise.questionCount > 0 &&
      exercise.progress.answered >= exercise.questionCount,
  };
}

export function translateCandidate(
  exercise: TranslateSummary,
): ExerciseCandidate {
  return {
    type: 'translate',
    id: exercise._id,
    level: exercise.level,
    known: null,
    completed: exercise.progress.gradings > 0,
  };
}

/** A step in a session. `key` is stable, for rendering. */
export type SessionItem =
  | { kind: 'card'; key: string; card: QueueItem }
  | { kind: 'exercise'; key: string; exercise: ExerciseCandidate };

/** One exercise after this many cards, by default. */
export const DEFAULT_EXERCISE_EVERY = 5;
/** Most exercises in a mixed session, however many cards are due. */
export const MAX_SESSION_EXERCISES = 6;
/** Exercises in a session that focuses on one type. */
export const FOCUS_EXERCISES = 3;

export interface SessionInput {
  /** The cards to study (buildQueue's `cards`, for the chosen mode). */
  cards: readonly QueueItem[];
  exercises: readonly ExerciseCandidate[];
  /** Today's checklist: types not yet done today get a place in the session. */
  checklist?: readonly Pick<ChecklistItem, 'id' | 'done'>[];
  /** Types that can't be done now: offline, or out of gradings. Default all available. */
  unavailable?: readonly ExerciseType[];
  /** One exercise after this many cards; 0 for cards only. */
  exerciseEvery?: number;
  /** `cards`: no exercises. A type: only exercises of that type. Default: a mix. */
  focus?: 'cards' | ExerciseType;
  /** An exercise type to open the session with, e.g. from tapping its checklist row. */
  lead?: ExerciseType;
}

/**
 * Plans a session. Cards keep their order, with an exercise after every
 * `exerciseEvery` of them. Types not yet done today come first, then the rest
 * take turns. Within a type, unfinished exercises go first (the best known
 * vocabulary first, then lower levels); a finished one is only repeated to
 * fill a type that's still missing from today. With no cards due, the session
 * is today's missing exercises.
 */
export function buildSession({
  cards,
  exercises,
  checklist = [],
  unavailable = [],
  exerciseEvery = DEFAULT_EXERCISE_EVERY,
  focus,
  lead,
}: SessionInput): SessionItem[] {
  const cardItems = (): SessionItem[] =>
    cards.map((card) => ({ kind: 'card', key: card.key, card }));
  if (focus === 'cards') return cardItems();

  const missing = new Set(
    EXERCISE_TYPES.filter(
      (type) => checklist.find((item) => item.id === type)?.done === false,
    ),
  );
  const usable = EXERCISE_TYPES.filter(
    (type) => !unavailable.includes(type) && (!focus || type === focus),
  );

  // Each type's candidates, best first.
  const queues = new Map<ExerciseType, ExerciseCandidate[]>();
  for (const type of usable) {
    const ofType = exercises
      .filter((e) => e.type === type)
      .sort(
        (a, b) =>
          Number(a.completed) - Number(b.completed) ||
          (b.known ?? -1) - (a.known ?? -1) ||
          a.level - b.level ||
          a.id.localeCompare(b.id),
      );
    queues.set(
      type,
      missing.has(type) ? ofType : ofType.filter((e) => !e.completed),
    );
  }

  // Which types fill the slots: the lead, then types missing today, then
  // every type in turn.
  const order = [
    ...(lead && usable.includes(lead) ? [lead] : []),
    ...usable.filter((type) => missing.has(type)),
    ...usable,
  ].filter((type, i, all) => all.indexOf(type) === i);
  const slots = focus
    ? FOCUS_EXERCISES
    : Math.min(
        MAX_SESSION_EXERCISES,
        Math.max(
          order.filter((type) => lead === type || missing.has(type)).length,
          exerciseEvery > 0 ? Math.floor(cards.length / exerciseEvery) : 0,
        ),
      );

  // Take turns through the types until the slots are filled or none is left.
  const picked: SessionItem[] = [];
  for (let progressed = true; progressed && picked.length < slots;) {
    progressed = false;
    for (const type of order) {
      if (picked.length >= slots) break;
      const next = queues.get(type)?.shift();
      if (!next) continue;
      picked.push({
        kind: 'exercise',
        key: `${next.type}:${next.id}`,
        exercise: next,
      });
      progressed = true;
    }
  }

  // Place them: the lead first, the rest after each block of cards.
  const items = focus ? [] : cardItems();
  const out: SessionItem[] = [];
  let slot = 0;
  if (
    lead &&
    picked[0]?.kind === 'exercise' &&
    picked[0].exercise.type === lead
  ) {
    out.push(picked[slot++]!);
  }
  const every = exerciseEvery > 0 ? exerciseEvery : items.length + 1;
  items.forEach((item, i) => {
    out.push(item);
    if ((i + 1) % every === 0 && slot < picked.length)
      out.push(picked[slot++]!);
  });
  while (slot < picked.length) out.push(picked[slot++]!);
  return out;
}
