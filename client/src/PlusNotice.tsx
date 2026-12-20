import { HSK_LEVEL_LABELS, type HskLevel } from '@hanyu/shared';

/** Stands in for a level's exercises that the free plan doesn't include. */
export function PlusNotice({ level }: { level: HskLevel }) {
  return (
    <p className="notice">
      Reading, listening, and translation exercises at HSK{' '}
      {HSK_LEVEL_LABELS[level]} are part of Plus. Flashcards stay free at every
      level.
    </p>
  );
}
