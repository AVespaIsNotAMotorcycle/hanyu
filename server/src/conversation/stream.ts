import type { Response } from 'express';
import { encodeStreamEvent, type ConversationStreamEvent } from '@hanyu/shared';

/** Keeps idle connections open through Heroku's 55-second timeout. */
const HEARTBEAT_MS = 15_000;

/**
 * Switches the response to a server-sent event stream, with a heartbeat until
 * it ends.
 */
export function openStream(res: Response) {
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    // no-transform keeps compression from buffering the events.
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // Tells nginx-style proxies not to buffer.
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  return {
    send(event: ConversationStreamEvent) {
      if (!res.writableEnded) res.write(encodeStreamEvent(event));
    },
    end() {
      clearInterval(heartbeat);
      res.end();
    },
  };
}
