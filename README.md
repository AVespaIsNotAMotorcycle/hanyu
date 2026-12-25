# 汉语 Hanyu

[![CI](https://github.com/AVespaIsNotAMotorcycle/hanyu/actions/workflows/ci.yml/badge.svg)](https://github.com/AVespaIsNotAMotorcycle/hanyu/actions/workflows/ci.yml)

A MERN app for learning to read Mandarin. It combines spaced-repetition flashcards (typed pinyin and handwritten characters), level-checked reading and listening exercises, LLM-graded translation, and a free-form conversation partner with inline corrections and a lesson report afterwards. It follows the HSK 3.0 syllabus and works offline.

See [ROADMAP.md](ROADMAP.md) for goals, design decisions, and the phase plan.

## What's in it

- **Flashcards (FSRS).** Pinyin cards graded automatically (a wrong tone is Hard, a wrong syllable is Again) and handwriting cards that check every stroke against Make Me a Hanzi data. Per-level decks, daily new-card limits, leech detection, and an exam-readiness estimate.
- **Reading, listening, and translation.** Passages and short reading chunks with multiple-choice and cloze questions (typed or handwritten), listening exercises with recorded audio and a hidden transcript, and English ⇄ Chinese translation exercises. All content is generated offline and verified before it ships. Tap any word to look it up and add it to the SRS.
- **Conversation partner.** A streamed chat at the learner's level. Each message is corrected in parallel, and a lesson report at the end recommends words and a next scenario. Learners without a Chinese keyboard can type pinyin and pick characters from suggestions.
- **Local-first.** Reviews are written to IndexedDB first and synced to the server as an append-only log. It's an installable PWA with daily push reminders.
- **Multi-user.** Email and password accounts with server-side sessions, and per-user and global limits on every LLM call.

## AI engineering

The LLM work is the part I'd most like to be judged on, so here is how it's built.

**Where models run**

| Job                  | Model             | How                                                                                                                                                                                                                                                                                    |
| -------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conversation partner | Claude Sonnet 5.5 | Streamed over server-sent events. A tool-use loop over the learner's own state (started words, grammar points, recent mistakes, and a `check_level` call on its drafts). The system prompt is identical for every learner, so it caches; everything per-learner arrives through tools. |
| Message corrector    | Claude Haiku 5.5  | A structured call run in parallel with the reply. Spans must quote the learner's message or the correction is dropped. Chosen over Sonnet on an eval set.                                                                                                                              |
| Lesson report        | Claude Sonnet 5.5 | A structured call that only chooses from lists the server computed. Any quote that isn't in a learner message, any word or scenario that wasn't offered, and any grammar credit without a quote is dropped.                                                                            |
| Translation grading  | Claude Sonnet 5.5 | A fixed rubric with structured JSON and quoted error spans, in both directions, each with its own prompt.                                                                                                                                                                              |
| Content generation   | Claude Sonnet 5.5 | Offline scripts only, never at request time. Level verification (at least 95% of tokens at or below the target level), an LLM answer-key check, and reference translations.                                                                                                            |

**Guardrails.** The server owns the facts and the model only chooses. Every call is logged in `llmcalls` or `translationgradings` before and after it runs, including failures. Each user has a daily limit, and there is a monthly budget across users, separate for grading and conversation. A usage panel in Settings shows spend, latency, and cache share per role and model.

**Evals.** Every prompt and model is versioned. Changing one means re-running its eval, and a test fails until results exist for the current version. Results are committed in [`data/conversation-evals/results`](data/conversation-evals/results) and [`data/grader-evals/results`](data/grader-evals/results). Current results, as the sets stand today:

| Eval                                   | Version | Set                                                | Result                                                                                                                                                                                                                                        |
| -------------------------------------- | ------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Corrector (Haiku 5.5)                  | v2      | 51 messages with known mistakes                    | Recall 100%, precision 100%, 0% false positives, 1.5 s mean latency, $0.00026 per message                                                                                                                                                     |
| Corrector (Sonnet 5.5, for comparison) | v1      | 43 messages                                        | Same accuracy at about 12× the cost per message ($0.0031), which is why Haiku was chosen                                                                                                                                                      |
| Partner                                | v2      | 12 scenarios, simulated learners (Haiku)           | 97.5% mean share of words at or below the level (73% of replies reach the 95% threshold), every reply asks a question, 100% format compliance, 82% of scenarios elicit their target grammar, $0.016 per exchange, 2.5 s median to first token |
| Lesson report                          | v2      | 10 transcripts with known answers                  | Grammar status exact in 94%, word recall 100%, pattern recall 100%, $0.009 per report                                                                                                                                                         |
| Grader, Chinese → English              | v1      | 42 injected-error cases, 40 MQM-annotated segments | Injected errors found 90%, faithful paraphrases not flagged major 95%. Agreement with human MQM scores is weak (penalty Spearman 0.34)                                                                                                        |
| Grader, English → Chinese              | v1      | 38 injected-error cases                            | Injected errors found 97%, faithful paraphrases not flagged major 95%                                                                                                                                                                         |

The sets are small, so read these as regression guards rather than benchmarks. The weak spots are visible: only 73% of the partner's replies reach the 95% level threshold (the others drift above it, and one of the twelve scenarios failed to complete), and the grader's agreement with MQM is low. They are tracked as numbers, so a prompt change shows up as a delta.

## Architecture

```mermaid
flowchart LR
  subgraph Device
    UI[React UI] --> Local[(IndexedDB: review logs, content cache)]
    UI --> Shared[shared: FSRS, queue, pinyin grading]
    Local --> Shared
  end
  Local <-- "append-only log sync" --> API
  UI -- "REST + SSE" --> API[Express API]
  API --> DB[(MongoDB)]
  API --> LLM[Claude: partner, corrector, analyst, grader]
  LLM -- "tools over learner state" --> API
  Pipeline[Offline data pipeline] -- "seed, passages, audio" --> DB
```

The decisions that shape it:

- **Sync logs, not card state.** Reviews are an append-only stream with client-generated UUIDs, and scheduling state is recomputed from the logs by shared, deterministic code, so merging devices is a set union.
- **Local-first.** The queue is built on the device from its own logs, so the server has no queue route and reviews work offline.
- **One shared package.** Scheduling, grading, and the level checks run identically on the client, the server, and the offline pipeline.
- **Generation is offline.** Passages, exercises, audio, and scenarios are generated and checked by scripts, committed, and seeded. Requests never wait on content generation.
- **Tools are pure functions** over a content index and the learner's state, so the partner's tools and its loop are tested without a database or a model (`fakeChatLlm`).

## Stack

- **MongoDB** (Atlas in production) via Mongoose
- **Express 5** REST API in TypeScript
- **React 19** + TypeScript, built with Vite, installable PWA
- **Node.js 24**
- Deployed as one Heroku dyno, where Express serves both the API and the React build

## Repository Layout

npm workspaces monorepo:

```
client/   React app (Vite). Dev server on :5173, proxies /api to :5000
server/   Express API. Serves client/dist in production
shared/   TypeScript shared by all workspaces (scheduling, grading, pinyin, API types)
data/     Offline pipeline: seed dataset, generated content, audio, eval sets (see data/README.md)
```

CI (GitHub Actions) checks formatting, types, the build, and every workspace's tests, and runs the database integration tests against MongoDB in a service container.

## Getting Started

Prerequisites: Node.js 24 and Docker (for a local MongoDB), or a MongoDB Atlas connection string.

```sh
npm install
cp .env.example .env   # adjust MONGODB_URI if needed
npm run db:up          # start MongoDB in Docker on :27017
npm run db:seed        # load HSK words, characters, and grammar into MongoDB
npm run dev            # shared (watch) + server (:5000) + client (:5173)
```

The seed dataset in `data/seed` is committed, so seeding needs no downloads. To rebuild it from the original sources, see [data/README.md](data/README.md).

Open http://localhost:5173 and create an account. Once signed in, the page shows whether the API and database are reachable.

## Scripts

Run from the repository root:

| Script                       | What it does                                                           |
| ---------------------------- | ---------------------------------------------------------------------- |
| `npm run dev`                | Run shared, server, and client in watch mode                           |
| `npm run build`              | Build shared, then server, then client                                 |
| `npm start`                  | Run the built server (set `NODE_ENV=production` to serve UI)           |
| `npm test`                   | Run all workspace tests                                                |
| `npm run typecheck`          | Type-check all workspaces                                              |
| `npm run e2e`                | Build, then run the Playwright browser smoke test (needs MongoDB)      |
| `npm run format`             | Format with Prettier                                                   |
| `npm run db:up`/`down`       | Start or stop the local MongoDB container                              |
| `npm run db:seed`            | Load `data/seed` into MongoDB (idempotent; `-- --force`, `-- --prune`) |
| `npm run data:fetch`         | Download pipeline sources into `data/raw` and verify their hashes      |
| `npm run data:build`         | Rebuild `data/seed` from `data/raw`                                    |
| `npm run passages:generate`  | Generate reading passages with Claude (see `data/README.md`)           |
| `npm run passages:check`     | Segment passages and run the answer-key check where it's missing       |
| `npm run passages:review`    | Spot-check a random sample of passages by hand                         |
| `npm run passages:coverage`  | Passages, check and review status, and grammar coverage per level      |
| `npm run passages:translate` | Generate reference translations for passages that lack them            |
| `npm run grader:learner-set` | Build the grader's learner-style eval set from passages                |
| `npm run grader:eval`        | Run the grader eval set (whenever the grading prompt or model changes) |
| `npm run grader:consistency` | Re-grade a fixed sample and compare with the eval run                  |
| `npm run audio:generate`     | Record passages and HSK words with Azure text-to-speech                |
| `npm run audio:sample`       | Record one phrase to `data/audio/sample.mp3`, to try a voice           |
| `npm run audio:status`       | How many clips are recorded and how many are missing                   |

## Configuration

Environment variables, read from `.env` locally (see `.env.example`) or Heroku config vars in production:

| Variable                                                     | Default                                            | Purpose                                                                                                                                      |
| ------------------------------------------------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                   | `development`                                      | `production` serves the client, uses `Secure` cookies, trusts Heroku's proxy                                                                 |
| `PORT`                                                       | `5000`                                             | API port (Heroku sets this)                                                                                                                  |
| `MONGODB_URI`                                                | `mongodb://localhost:27017/hanyu`                  | MongoDB connection string                                                                                                                    |
| `MONGODB_TEST_URI`                                           | (unset)                                            | MongoDB server for the database integration tests; they're skipped when unset                                                                |
| `RESEND_API_KEY`, `MAIL_FROM`, `APP_URL`                     | (unset; `APP_URL` defaults to the Vite dev server) | Verification and password-reset emails through Resend. Development prints them to the console instead; production sends none without the key |
| `PLANS_ENFORCED`, `AI_FREE_TRIAL_USD`, `AI_PLUS_MONTHLY_USD` | `false`, `0.15`, `3`                               | Limit free accounts (exercises above HSK 2, AI after a trial) and set the AI allowances, in dollars of actual cost                           |
| `SENTRY_DSN`                                                 | (unset)                                            | Report unexpected server errors to Sentry (off without it; bodies, cookies, and headers are never sent)                                      |
| `ANTHROPIC_API_KEY`                                          | (unset)                                            | Translation grading (off without it) and the offline passage and eval scripts                                                                |
| `GRADING_DAILY_LIMIT`                                        | `20`                                               | Gradings per user in any 24 hours                                                                                                            |
| `GRADING_MONTHLY_BUDGET_USD`                                 | `10`                                               | Grading spend across all users per calendar month (UTC)                                                                                      |
| `EMBED_ORIGINS`                                              | (unset)                                            | Sites that may frame the embeds, comma-separated (`https://example.com`); production has no embeds without it                                |
| `EMBED_GRADING_DAILY_LIMIT`, `EMBED_MESSAGE_DAILY_LIMIT`     | `5`, `10`                                          | Gradings and conversation messages per embed visitor in any 24 hours                                                                         |
| `EMBED_MONTHLY_BUDGET_USD`                                   | `10`                                               | AI spend across all embed visitors per calendar month (UTC)                                                                                  |
| `AZURE_SPEECH_KEY`                                           | (unset)                                            | Recording audio offline (`audio:generate`); not needed on Heroku                                                                             |
| `AZURE_SPEECH_REGION`                                        | (unset)                                            | The Azure Speech resource's region, e.g. `eastus`                                                                                            |

## Embedding in Another Site

Three parts of the app can be put on another site, for visitors without an account. The other site only needs an iframe, so a static host such as GitHub Pages works:

```html
<iframe
  src="https://hanyu.quellen.io/embed/draw/学"
  title="Draw a Chinese character"
  style="width: 100%; max-width: 28rem; height: 44rem; border: 0"
></iframe>
```

| Address                       | Shows                                                   | Without the last part     |
| ----------------------------- | ------------------------------------------------------- | ------------------------- |
| `/embed/draw/<character>`     | Handwriting, checked stroke by stroke                   | A dozen common characters |
| `/embed/translate/<exercise>` | An English → Chinese exercise (`t1-0001`), graded by AI | The first at HSK 1        |
| `/embed/converse/<scenario>`  | A conversation with the AI partner (`c1-0001`)          | The first at HSK 1        |

Add `?theme=light` or `?theme=dark` to match the page; otherwise the visitor's system decides. Exercise and scenario IDs are the file names in `data/translate` (HSK 1 and 2 only) and `data/conversations`.

List the site in `EMBED_ORIGINS`, or browsers refuse to show the frame. A site that also answers on plain `http://` without redirecting needs both addresses listed. The AI embeds have their own limits (see Configuration), apart from the signed-in ones: per visitor, counted by IP address in memory (a restart resets the counts), and a monthly budget across all visitors.

## Authentication

Accounts use an email and password. Passwords are hashed with scrypt (`node:crypto`). Signing in creates a session: the browser gets a random token in an `HttpOnly`, `SameSite=Strict` cookie, and MongoDB stores only the token's SHA-256 (the `sessions` collection, with a TTL index). Sessions last 30 days from their last use.

Every API route requires a session except the embeds' (`/api/embed/...`, above) and these:

| Route                                                              | Purpose                                              |
| ------------------------------------------------------------------ | ---------------------------------------------------- |
| `POST /api/auth/sign-up`                                           | `{ email, password, displayName? }` → 201 `{ user }` |
| `POST /api/auth/sign-in`                                           | `{ email, password }` → `{ user }`                   |
| `POST /api/auth/sign-out`                                          | Ends the current session, if any → 204               |
| `POST /api/auth/forgot-password`, `reset-password`, `verify-email` | The emailed-link flows                               |

`GET /api/auth/me` returns the signed-in user. `DELETE /api/auth/account` (body `{ password }`) permanently erases the account and its data (`deleteAccount` in `server/src/accountDeletion.ts`; the Settings panel offers it). Only the cost ledgers survive, without text, so the budgets don't shrink. Failed sign-ins (10 per 15 minutes) and failed sign-ups (10 per hour) are rate-limited per IP, in memory, which is enough for one dyno. Password reset and email verification send a single-use link (valid for an hour and 24 hours; only a hash is stored) through Resend; see Configuration.

## Offline and Installing

The client is a PWA: install it from the browser (Add to Home Screen on iPad and Android). After one visit online it starts without a connection. Reviews are saved on the device first (IndexedDB) and sync when the connection returns.

Read-aloud (🔊 buttons on passages, questions, word lookups, and answered pinyin cards) plays recordings made offline with an Azure neural voice (`npm run audio:generate`; see [data/README.md](data/README.md)), kept on the device once played. Text without a recording is read by the device's own Mandarin voice through the Web Speech API. The voice and speed are chosen per device under "Read aloud" in Settings. Recordings give each reading of words like 行 (xíng, háng) correctly; the device voice can't, so it doesn't read those.

## Deploying to Heroku

```sh
heroku create
heroku config:set NODE_ENV=production MONGODB_URI="<atlas connection string>"
git push heroku main
```

Heroku runs `heroku-postbuild` (`npm run build`) and then the `Procfile` (`web: npm start`). Load the dataset into Atlas once per dataset version with `heroku run npm run seed -w server`. Heroku has no first-party MongoDB add-on, so use MongoDB Atlas. Keep all persistent data in MongoDB, since the dyno filesystem is ephemeral.

## Android Dev Build

A Capacitor shell for trying the app on an Android phone (iOS needs a Mac). It loads the web app from a URL, so `/api` and the session cookie stay same-origin; it is not an offline, store-ready build (see the Mobile Apps section of `ROADMAP.md`).

1. Install Android Studio (it brings the SDK and a JDK). On the phone, enable Developer options and USB debugging, and plug it in.
2. `npm run android -w client` builds, installs, and launches it on the device. `npm run android:studio -w client` opens the project in Android Studio instead.
3. By default it loads `https://hanyu.quellen.io`. For live reload against your dev server, run `npm run dev:host -w client` and set `CAP_SERVER_URL=http://<computer's LAN address>:5173` before `npm run android -w client` (same Wi-Fi; the server's `/api` proxy handles the rest). Use the address Vite prints and the one `ip -4 addr` shows for your Wi-Fi interface: `cap run android --live-reload` can pick a Docker bridge address (`172.x.x.x`) the phone can't reach, which shows as a black screen.

`client/android/` is generated by Capacitor and committed; its build output is ignored.

## Licensing of Data Sources

The seed dataset combines the HSK 3.0 syllabus lists, CC-CEDICT (CC BY-SA 4.0), wordfreq (CC BY-SA 4.0, including SUBTLEX-CH), and Make Me a Hanzi (LGPL-3.0-or-later and Arphic Public License). See [data/seed/README.md](data/seed/README.md) for attribution, and the Licensing section of [ROADMAP.md](ROADMAP.md) for obligations. The code is MIT-licensed (see [LICENSE](LICENSE)). Everything under data/ keeps its original license, listed above.
