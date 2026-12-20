import { useEffect, useState } from 'react';
import type { GradingLimits } from '@hanyu/shared';
import { getJson } from '../api';

/**
 * How many gradings the learner has left, refetched when `refresh` changes.
 * Null until known, and while offline.
 */
export function useGradingLimits(refresh?: unknown): GradingLimits | null {
  const [limits, setLimits] = useState<GradingLimits | null>(null);
  useEffect(() => {
    let cancelled = false;
    getJson<GradingLimits>('/translations/limits')
      .then((next) => !cancelled && setLimits(next))
      .catch(() => !cancelled && setLimits(null));
    return () => {
      cancelled = true;
    };
  }, [refresh]);
  return limits;
}
