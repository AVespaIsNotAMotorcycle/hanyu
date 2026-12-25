// The app as the smoke tests run it: the real server and client build, on a
// throwaway database loaded with the seed data, with the AI partner replaced by
// a stub (no API key, no cost, no waiting) and sent emails kept where the
// tests can read them. Started by playwright.config.ts.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import mongoose from 'mongoose';
import type { ChatLlm, JsonLlm } from '@hanyu/shared';
import { createApp } from '../server/src/app.js';
import { seedConversations, seedTranslate } from '../server/src/passages.js';
import { seedDatabase } from '../server/src/seed.js';
import type { Mail } from '../server/src/mail/mailer.js';

const port = Number(process.env.E2E_PORT ?? 5100);
const uri =
  process.env.E2E_MONGODB_URI ?? 'mongodb://localhost:27017/hanyu-e2e';
const data = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../data',
);

await mongoose.connect(uri);
// A clean slate every run: the tests sign up their own users.
await mongoose.connection.dropDatabase();
const quiet = () => {};
await seedDatabase({
  seedDir: path.join(data, 'seed'),
  force: true,
  log: quiet,
});
await seedConversations({ dir: path.join(data, 'conversations'), log: quiet });
await seedTranslate({ dir: path.join(data, 'translate'), log: quiet });

/** The partner's reply, whatever the learner says. */
export const STUB_REPLY = '你好！你今天想喝茶吗？';
const llm: ChatLlm = {
  async stream(_params, { onText, signal } = {}) {
    for (const piece of ['你好！', '你今天想喝茶吗？']) {
      signal?.throwIfAborted();
      onText?.(piece);
    }
    return {
      content: [{ type: 'text', text: STUB_REPLY }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1000, output_tokens: 20 },
    };
  },
};

/** The grader's verdict, whatever the translation. */
const score = { score: 4, comment: '' };
const grader: JsonLlm = {
  async create() {
    const reply = {
      scores: {
        accuracy: score,
        completeness: score,
        grammar: score,
        naturalness: score,
      },
      errors: [],
      mistranslatedWords: [],
      summary: 'A stub’s verdict.',
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(reply) }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1000, output_tokens: 20 },
    };
  },
};

const mails: Mail[] = [];
const app = createApp({
  serveClient: true,
  conversations: { llm, dailyLimit: 15, monthlyBudgetUsd: 15 },
  embed: {
    // The host page below, opened by IP: another origin than localhost.
    origins: [`http://127.0.0.1:${port}`],
    grader,
    partner: llm,
    gradingDailyLimit: 5,
    messageDailyLimit: 10,
    monthlyBudgetUsd: 10,
  },
  mail: {
    appUrl: `http://localhost:${port}`,
    mailer: { send: async (mail) => void mails.push(mail) },
  },
});

const outer = express();
// Test-only: what the app has emailed so far.
outer.get('/__e2e/mails', (_req, res) => {
  res.json(mails);
});
// Test-only: another site's page, with an embed in a frame.
outer.get('/__e2e/host', (req, res) => {
  const src = `http://localhost:${port}/embed/${encodeURI(String(req.query.embed))}`;
  res.send(
    `<!doctype html><title>Host</title><iframe src="${src}" width="420" height="560"></iframe>`,
  );
});
outer.use(app);
outer.listen(port, () => console.log(`e2e server on http://localhost:${port}`));
