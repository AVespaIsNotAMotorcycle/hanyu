import {
  createStreamParser,
  type ConversationStreamEvent,
  type ErrorResponse,
} from '@hanyu/shared';
import { ApiError } from './api';

/** Sends a message in a signed-in user's conversation; see streamReply. */
export function streamTurn(
  conversationId: string,
  text: string,
  onEvent: (event: ConversationStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return streamReply(
    `/api/conversations/${encodeURIComponent(conversationId)}/turns`,
    { text },
    onEvent,
    signal,
  );
}

/**
 * Posts a message and reads the reply as it streams. (EventSource can't POST,
 * so this reads the response body itself.) Calls `onEvent` for each event;
 * throws an ApiError if the server refuses the message, and an Error if the
 * stream ends before the reply is done.
 */
export async function streamReply(
  path: string,
  body: object,
  onEvent: (event: ConversationStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as ErrorResponse | null;
    throw new ApiError(
      data?.error ?? `POST ${path} failed with ${res.status}`,
      res.status,
    );
  }
  if (!res.body) throw new Error('This browser can’t stream the reply');

  let finished = false;
  const parser = createStreamParser((event) => {
    if (event.type === 'done' || event.type === 'error') finished = true;
    onEvent(event);
  });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
  } finally {
    // Stops reading if onEvent threw.
    reader.cancel().catch(() => {});
  }
  if (!finished)
    throw new Error('The connection was lost before the reply finished');
}
