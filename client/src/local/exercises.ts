import {
  listeningCandidate,
  readingCandidate,
  sessionPassages,
  translateCandidate,
  type CardSummary,
  type ExerciseCandidate,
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

/**
 * The reading, listening, and translate exercises a session could include,
 * at the learner's levels. Exercises need the server, so whatever can't be
 * fetched is left out: offline, a session is just cards.
 */
export async function loadExercises(
  levels: readonly HskLevel[],
  summaries: ReadonlyMap<string, CardSummary>,
): Promise<ExerciseCandidate[]> {
  const [passages, listening, translate] = await Promise.all([
    orNull(getJson<PassagesResponse>('/passages')),
    orNull(getJson<ListeningListResponse>('/listening')),
    orNull(getJson<TranslateListResponse>('/translate')),
  ]);
  return [
    ...sessionPassages(passages?.passages ?? []).map((p) => readingCandidate(p, summaries)),
    ...(listening?.exercises ?? []).map(listeningCandidate),
    ...(translate?.exercises ?? []).map(translateCandidate),
  ].filter((exercise) => levels.includes(exercise.level as HskLevel));
}
