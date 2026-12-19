import type { AuthUser, CardSummary, ExerciseCandidate } from '@hanyu/shared';
import { ListeningView } from './Listening';
import { PassageView } from './Reading';
import { TranslateView } from './Translate';

/**
 * One exercise inside a session: a reading, listening, or translate
 * exercise without the list page or back link around it. `onComplete` is
 * called once the learner finishes it (not when it was already finished).
 */
export function ExerciseItem({
  exercise,
  user,
  summaries,
  onUserChange,
  onComplete,
}: {
  exercise: ExerciseCandidate;
  user: AuthUser;
  summaries: ReadonlyMap<string, CardSummary>;
  onUserChange: (user: AuthUser) => void;
  onComplete: () => void;
}) {
  switch (exercise.type) {
    case 'reading':
      return (
        <PassageView
          key={exercise.id}
          id={exercise.id}
          user={user}
          summaries={summaries}
          onUserChange={onUserChange}
          onComplete={onComplete}
        />
      );
    case 'listening':
      return (
        <ListeningView
          key={exercise.id}
          id={exercise.id}
          user={user}
          onComplete={onComplete}
        />
      );
    case 'translate':
      return (
        <TranslateView
          key={exercise.id}
          id={exercise.id}
          user={user}
          onUserChange={onUserChange}
          onComplete={onComplete}
        />
      );
  }
}
