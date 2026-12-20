import { useEffect, useState } from 'react';
import type { ConversationLimits } from '@hanyu/shared';
import { getJson } from '../api';

const EVENT = 'hanyu:conversation-limits';

/** Tells the header to refetch the conversation limits (after a message is sent). */
export function announceConversationLimits() {
  window.dispatchEvent(new Event(EVENT));
}

/**
 * How many conversation messages the learner has left, refetched when
 * `refresh` changes or a conversation announces a change. Null until known,
 * and while offline.
 */
export function useConversationLimits(
  refresh?: unknown,
): ConversationLimits | null {
  const [limits, setLimits] = useState<ConversationLimits | null>(null);
  const [announced, setAnnounced] = useState(0);
  useEffect(() => {
    const bump = () => setAnnounced((n) => n + 1);
    window.addEventListener(EVENT, bump);
    return () => window.removeEventListener(EVENT, bump);
  }, []);
  useEffect(() => {
    let cancelled = false;
    getJson<ConversationLimits>('/conversations/limits')
      .then((next) => !cancelled && setLimits(next))
      .catch(() => !cancelled && setLimits(null));
    return () => {
      cancelled = true;
    };
  }, [refresh, announced]);
  return limits;
}
