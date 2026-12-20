import * as Sentry from '@sentry/node';
import type { Express } from 'express';

/**
 * Takes everything personal off an event before it leaves the server: request
 * bodies (passwords, conversation text), cookies (session tokens), headers,
 * and the user. What's left is the error, its stack, and the route.
 */
export function scrubEvent<T extends Sentry.ErrorEvent>(event: T): T {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
  }
  delete event.user;
  return event;
}

/** Starts error reporting. Off (a no-op) without a DSN. */
export function initMonitoring(dsn: string | null, environment: string) {
  if (!dsn) return false;
  Sentry.init({
    dsn,
    environment,
    // Everything is collected by default in this SDK version, including the
    // inputs and outputs of Anthropic calls (conversation text): turn it all off.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      graphQL: { document: false, variables: false },
    },
    // Errors only: no performance traces.
    tracesSampleRate: 0,
    beforeSend: scrubEvent,
  });
  return true;
}

/** Reports errors thrown by routes. Mount after the routes, before the error handler. */
export function reportRouteErrors(app: Express) {
  Sentry.setupExpressErrorHandler(app);
}
