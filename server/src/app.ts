import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express, { type ErrorRequestHandler } from 'express';
import { requireAuth } from './auth/requireAuth.js';
import type { ConversationOptions } from './conversation/limits.js';
import type { EmbedOptions } from './embed/limits.js';
import type { PushOptions } from './reminders.js';
import { activityRouter } from './routes/activity.js';
import type { MailSettings } from './mail/mailer.js';
import { allowanceRouter } from './routes/allowance.js';
import { audioRouter } from './routes/audio.js';
import { createAuthRouter } from './routes/auth.js';
import { createEmbedRouter } from './routes/embed.js';
import { grammarRouter } from './routes/grammar.js';
import { healthRouter } from './routes/health.js';
import { listeningRouter } from './routes/listening.js';
import { createConversationsRouter } from './routes/conversations.js';
import { createPushRouter } from './routes/push.js';
import { reviewsRouter } from './routes/reviews.js';
import { settingsRouter } from './routes/settings.js';
import { contentRouter } from './routes/content.js';
import { passagesRouter } from './routes/passages.js';
import { createTranslateRouter } from './routes/translate.js';
import { pagesRouter } from './pages.js';
import { reportRouteErrors } from './monitoring.js';
import { securityHeaders } from './security.js';
import {
  createTranslationsRouter,
  type GradingOptions,
} from './routes/translations.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(here, '../../client/dist');
// License texts for the data sent to browsers (stroke data must travel with
// the Arphic Public License).
const licenses = path.resolve(here, '../../data/seed/LICENSES');

export interface AppOptions {
  /** Serve the React build from client/dist (production). */
  serveClient?: boolean;
  /**
   * Trust one proxy hop for X-Forwarded-For (Heroku's router), so rate limits
   * see the client's IP instead of the router's.
   */
  trustProxy?: boolean;
  /** Translation grading. Off (no LLM) unless given. */
  grading?: GradingOptions;
  /** Conversations with the AI partner. Off (no LLM) unless given. */
  conversations?: ConversationOptions;
  /** Daily reminders. Off unless given. */
  push?: PushOptions | null;
  /** Verification and password-reset emails. Off (no mailer) unless given. */
  mail?: MailSettings;
  /** The /embed pages and their public API. Off unless given. */
  embed?: EmbedOptions | null;
  /** Send unexpected (5xx) route errors to Sentry; see initMonitoring. */
  reportErrors?: boolean;
}

export function createApp({
  serveClient = false,
  trustProxy = false,
  grading = { llm: null, dailyLimit: 20, monthlyBudgetUsd: 10 },
  conversations = { llm: null, dailyLimit: 15, monthlyBudgetUsd: 15 },
  push = null,
  embed = null,
  reportErrors = false,
  mail = { mailer: null, appUrl: '' },
}: AppOptions = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    securityHeaders({
      indexHtmlPath: serveClient
        ? path.join(clientDist, 'index.html')
        : undefined,
      production: serveClient,
      embedOrigins: embed?.origins,
    }),
  );
  // Word lists for the offline cache compress about 6×.
  app.use(compression());
  if (trustProxy) app.set('trust proxy', 1);
  app.use(express.json());

  const api = express.Router();
  api.use('/auth', createAuthRouter(mail));
  // Public: other sites' visitors have no accounts.
  if (embed) api.use('/embed', createEmbedRouter(embed));
  // Everything below requires a signed-in user.
  api.use(requireAuth);
  api.use('/health', healthRouter);
  api.use('/activity', activityRouter);
  api.use('/push', createPushRouter(push));
  api.use('/reviews', reviewsRouter);
  api.use('/settings', settingsRouter);
  api.use(contentRouter);
  api.use('/passages', passagesRouter);
  api.use('/grammar', grammarRouter);
  api.use('/listening', listeningRouter);
  api.use('/audio', audioRouter);
  api.use('/allowance', allowanceRouter);
  api.use('/translations', createTranslationsRouter(grading));
  api.use('/translate', createTranslateRouter(grading));
  api.use('/conversations', createConversationsRouter(conversations));
  api.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  app.use('/api', api);
  app.use('/licenses', express.static(licenses));
  app.use(pagesRouter());

  // In production, one dyno serves both the API and the React build.
  if (serveClient) {
    app.use(express.static(clientDist));
    if (embed) {
      app.get('/embed/{*splat}', (_req, res) => {
        res.sendFile(path.join(clientDist, 'embed.html'));
      });
    }
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  if (reportErrors) reportRouteErrors(app);

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    // Client errors that are safe to show: validation failures thrown by
    // routes, and malformed or oversized JSON from express.json().
    const status = Number(err?.status);
    if (err?.expose && status >= 400 && status < 500) {
      res.status(status).json({
        error: err.message,
        ...(typeof err.code === 'string' && { code: err.code }),
      });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  };
  app.use(errorHandler);

  return app;
}
