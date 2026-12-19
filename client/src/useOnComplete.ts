import { useEffect, useRef } from 'react';

/**
 * Calls `onComplete` when `done` turns true while the view is open. Opening a
 * view that was already finished doesn't count, so a replayed exercise waits
 * for the learner. `done` is null until it's known (still loading).
 */
export function useOnComplete(done: boolean | null, onComplete?: () => void) {
  const was = useRef<boolean | null>(null);
  const callback = useRef(onComplete);
  callback.current = onComplete;
  useEffect(() => {
    if (done === null) return;
    if (was.current === false && done) callback.current?.();
    was.current = done;
  }, [done]);
}
