import Anthropic from '@anthropic-ai/sdk';
import { createApp } from './app.js';
import { config } from './config.js';
import { anthropicChat } from './conversation/anthropicChat.js';
import { connectDb } from './db.js';
import { consoleMailer, isValidSender, resendMailer } from './mail/mailer.js';
import { initMonitoring } from './monitoring.js';
import { createPushOptions, startReminders } from './reminders.js';

const monitoring = initMonitoring(config.sentryDsn, config.nodeEnv);
if (!monitoring) console.warn('SENTRY_DSN is not set: errors are only logged.');

await connectDb(config.mongodbUri);

// The web app's LLM calls: translation grading and conversations.
const anthropic = config.anthropicApiKey
  ? new Anthropic({ apiKey: config.anthropicApiKey })
  : null;
if (!anthropic)
  console.warn(
    'ANTHROPIC_API_KEY is not set: grading and conversations are off.',
  );

const push = config.vapid && createPushOptions(config.vapid);
if (push) startReminders(push.send);
else console.warn('VAPID keys are not set: reminders are off.');

// Emails: Resend when configured; printed to the console in development.
if (config.mailFrom && !isValidSender(config.mailFrom)) {
  console.error(
    `MAIL_FROM must look like "Hanyu <hello@example.com>" or "hello@example.com"; got ${JSON.stringify(config.mailFrom)}. Emails are off.`,
  );
}
const mailer =
  config.resendApiKey && config.mailFrom && isValidSender(config.mailFrom)
    ? resendMailer({
        apiKey: config.resendApiKey,
        from: config.mailFrom,
        replyTo: config.mailReplyTo,
      })
    : config.isProduction
      ? null
      : consoleMailer();
if (!mailer) {
  console.warn(
    'RESEND_API_KEY and MAIL_FROM are not set: verification and password reset emails are off.',
  );
}

const app = createApp({
  mail: { mailer, appUrl: config.appUrl },
  serveClient: config.isProduction,
  trustProxy: config.isProduction,
  grading: {
    llm: anthropic && { create: (params) => anthropic.messages.create(params) },
    ...config.grading,
  },
  conversations: {
    llm: anthropic && anthropicChat(anthropic),
    corrector: anthropic && {
      create: (params) => anthropic.messages.create(params),
    },
    analyst: anthropic && {
      create: (params) => anthropic.messages.create(params),
    },
    ...config.conversation,
  },
  push,
  reportErrors: monitoring,
});

app.listen(config.port, () => {
  console.log(`Server listening on http://localhost:${config.port}`);
});
