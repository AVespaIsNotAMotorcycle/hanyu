import {
  listeningCandidate,
  readingCandidate,
  sessionPassages,
  translateCandidate,
  type CardSummary,
  type ExerciseCandidate,
  type ExerciseType,
  type GradingLimits,
  levelLocked,
  type AuthUser,
  type HskLevel,
  type ListeningListResponse,
  type PassagesResponse,
  type TranslateListResponse,
} from '@hanyu/shared';
import { getJson } from '../api';

/** How long a session waits for the exercise lists before starting without them. */
const TIMEOUT_MS = 4000;

/** The result, or null if the request fails or is slow (offline, say). */
function orNull<T>(request: Promise<T>): Promise<T | null> {
  return Promise.race([
    request.catch(() => null),
    new Promise<null>((resolve) => setTimeout(resolve, TIMEOUT_MS, null)),
  ]);
}

export interface ExerciseOptions {
  exercises: ExerciseCandidate[];
  /**
   * Types that can't be finished now. Translating needs a grading, and so
   * does finishing a reading chunk, so both wait when none is left.
   */
  unavailable: ExerciseType[];
}

/**
 * The reading, listening, and translate exercises a session could include,
 * at the learner's levels, and which types can't be done right now.
 * Exercises need the server, so whatever can't be fetched is left out:
 * offline, a session is just cards.
 */
export async function loadExercises(
  levels: readonly HskLevel[],
  summaries: ReadonlyMap<string, CardSummary>,
  plan?: AuthUser['plan'],
): Promise<ExerciseOptions> {
  const [passages, listening, translate, limits] = await Promise.all([
    orNull(getJson<PassagesResponse>('/passages')),
    orNull(getJson<ListeningListResponse>('/listening')),
    orNull(getJson<TranslateListResponse>('/translate')),
    orNull(getJson<GradingLimits>('/translations/limits')),
  ]);
  return {
    exercises: [
      ...sessionPassages(passages?.passages ?? []).map((p) =>
        readingCandidate(p, summaries),
      ),
      ...(listening?.exercises ?? []).map(listeningCandidate),
      ...(translate?.exercises ?? []).map(translateCandidate),
    ].filter(
      (exercise) =>
        levels.includes(exercise.level as HskLevel) &&
        !levelLocked(plan, exercise.level),
    ),
    // Used-up AI closes translating, but reading goes on without its translation step.
    unavailable: !limits?.unavailable
      ? []
      : limits.allowanceBlocked
        ? ['translate']
        : ['reading', 'translate'],
  };
}
