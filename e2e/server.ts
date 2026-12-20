// The app as the smoke tests run it: the real server and client build, on a
// throwaway database loaded with the seed data, with the AI partner replaced by
// a stub (no API key, no cost, no waiting) and sent emails kept where the
// tests can read them. Started by playwright.config.ts.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import mongoose from 'mongoose';
import type { ChatLlm } from '@hanyu/shared';
import { createApp } from '../server/src/app.js';
import { seedConversations } from '../server/src/passages.js';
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

const mails: Mail[] = [];
const app = createApp({
  serveClient: true,
  conversations: { llm, dailyLimit: 15, monthlyBudgetUsd: 15 },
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
outer.use(app);
outer.listen(port, () => console.log(`e2e server on http://localhost:${port}`));
