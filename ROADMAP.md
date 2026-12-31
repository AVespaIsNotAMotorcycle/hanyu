# Chinese Learning App Roadmap

A personal app for learning to read Chinese, starting with modern Mandarin in simplified characters and working toward traditional characters and Classical Chinese. Built as a MERN app (MongoDB, Express, React, Node.js) deployed to a single Heroku dyno.

## Goals

- Spaced-repetition flashcards organized by HSK level, requiring handwritten characters and typed pinyin
- Graded reading passages with multiple-choice and fill-in-the-blank comprehension questions
- Translation challenges graded by an LLM, with structured feedback
- Long term: fluent reading of traditional characters and Classical Chinese

## Foundational Decisions

These should be settled before writing code, because they shape the data model.

### Multi-User, Sign-In Required

The app is built around one learner's needs but is open to anyone. Every route except sign-in requires authentication, which also keeps the LLM endpoints from being used by strangers. Every card, review log, and grading record carries a `userId`.

Accounts use an email and password, with server-side sessions in an `HttpOnly` cookie (decided October 2026; OAuth can be added later).

### Sync Review Logs, Not Card State

Reviews are recorded as an append-only stream of review-log events. Clients sync logs, not card state, and FSRS state is recomputed from the logs. Merging offline reviews from multiple devices is then a union of events, with no conflict resolution.

### Use HSK 3.0 Word Lists

HSK 3.0 (nine levels in three stages) replaced HSK 2.0 worldwide in July 2026. Source the word lists from the official syllabus released in November 2025, not from third-party copies, which disagree on some per-level counts.

The official PDF has copying disabled, so the pipeline uses transcriptions of that exact PDF (matched by SHA-256) that have the official per-level totals, and spot-checks them against rendered pages. See `data/README.md`.

### Store Traditional Forms From Day One

Every word record carries both simplified and traditional forms, even while only simplified is displayed. Adding traditional characters later then becomes a display toggle and a new card type rather than a migration.

### Model Multiple Readings Correctly

Attach readings to words, not characters, so that 多音字 such as 行 (xíng / háng) are graded against the correct pronunciation in context.

### Separate Character Notes From Word Notes

HSK lists are word lists, but handwriting happens one character at a time.

| Note type | Cards generated                        | Introduced when                                       |
| --------- | -------------------------------------- | ----------------------------------------------------- |
| Word      | Pinyin production, meaning/recognition | The word's HSK level is unlocked                      |
| Character | Handwriting                            | The first word containing the character is introduced |

This way, 学 is drawn once as its own card rather than separately inside 学生, 学习, and 大学.

### Card Prompts

- Handwriting cards show the pinyin and an English gloss.
- When the requested character is part of a multi-character word, the other characters are shown with a blank in place of the requested one (e.g., 学\_ with _xuésheng_, "student").

### Ordering and Leeches

- New cards within a level are introduced in order of word frequency.
- Cards failed repeatedly are flagged as leeches, and a study mode trains only on flagged cards.

## Phase 0: Data Pipeline

Estimated time: 1–2 weeks

- [x] Import HSK 3.0 word lists, tagged by level
- [x] Import HSK 3.0 grammar points, tagged by level
- [x] Import a word-frequency list (e.g., SUBTLEX-CH, after checking its license) to order new cards (wordfreq, CC BY-SA 4.0, which includes SUBTLEX-CH; SUBTLEX-CH alone is licensed for research only)
- [x] Import CC-CEDICT for pinyin, English definitions, and traditional forms
- [x] Import Make Me a Hanzi for stroke paths, stroke-order medians, and character decomposition
- [x] Set up a word segmenter (e.g., jieba) for later use in the reading module
- [x] Generate word notes and character notes from the merged data
- [x] Output a versioned JSON seed dataset committed to the repository
- [x] Define Mongoose schemas for users, words, characters, cards, append-only review logs, and grammar points
- [x] Write an idempotent seed script that loads the dataset into MongoDB Atlas

## Phase 1: SRS Core With Pinyin Input (MVP)

- [x] Scaffold the Express API and React client in one repository
- [x] Add sign-up, sign-in, and authentication middleware on every API route
- [x] Deploy to Heroku early: one dyno where Express serves both the API and the React production build
- [x] Implement scheduling with FSRS (`ts-fsrs` for TypeScript)
- [x] Build a pinyin answer field that:
  - Accepts tone numbers (`xue2sheng5`) and renders them as diacritics
  - Is lenient about spacing and the neutral tone
  - Grades against citation tones, not tone sandhi
- [x] Map typed answers to FSRS grades automatically:
  - Fully correct → Good
  - Tone error only → Hard
  - Wrong syllable → Again
- [x] Add per-level decks, daily new-card limits, and a review queue
- [x] Record each review as an immutable log entry, and recompute card state from the logs
- [x] Sync logs between IndexedDB and MongoDB
- [x] Flag leeches and add a flagged-cards-only study mode
- [x] Study due cards and new cards separately, so new words don't wait behind reviews
- [x] Add daily streaks and a history of what was done each day
- [x] Add a daily checklist: review, new words, reading, listening
- [x] Estimate readiness for each HSK exam from vocabulary, recall, and recent exercises
- [x] Send a daily practice reminder by web push
- [x] Show what characters are made of (parts, sound and meaning roles, origin) on answered cards and looked-up words
- [x] Component library: browse and practice writing the components of learned characters, outside the SRS
- [x] Begin daily use and log UX friction

**Milestone:** usable daily for HSK 1 vocabulary review.

## Phase 2: Handwriting Cards

- [x] Integrate hanzi-writer quiz mode, which checks each stroke against Make Me a Hanzi data and enforces stroke order
- [x] Define strictness settings (stroke-order enforcement, number of allowed misses)
- [x] Map missed strokes and hint usage to FSRS grades
- [x] Ship as a PWA and test on a tablet with a stylus (PWA shipped; tested drawing with a finger on a phone, which counts)

**Milestone:** handwriting reviews feel natural enough to do every day.

## Phase 3: Reading Passages

- [x] Generate passages offline with an LLM, targeting a specific HSK level and specific grammar points from that level
- [x] Tag each passage with the grammar points it exercises, and track coverage per level
- [x] Verify each passage's level with the segmenter: compute the share of tokens at or below the target level and reject passages under ~95%
- [x] Generate multiple-choice and cloze questions alongside each passage
- [x] Let the user answer cloze questions by keyboard or by handwriting, switchable per question
- [x] Review and store passages and questions; never generate at request time
- [ ] Use automated checks first (level verification, an LLM answer-key check), and spot-check a sample by hand (checks and `passages:review` built; first hand spot-check still to do)
- [x] Add tap-to-look-up on any word, with an "add to SRS" action
- [x] Recommend passages based on SRS state, favoring passages made mostly of known vocabulary
- [x] Add listening exercises: 1–3 recorded sentences with the text hidden, multiple-choice questions, and unlimited replays

**Milestone:** a library of verified passages for HSK 1–3.

## Phase 4: Translation Challenges

- [x] Start with Chinese → English, matching the reading-first goal (one paragraph per exercise, against reference translations generated offline)
- [x] Build an LLM grading endpoint that receives:
  - The source passage
  - A reference translation
  - A fixed rubric: accuracy, completeness, grammar handling, naturalness
- [x] Require structured JSON output with per-criterion scores and quoted spans identifying each error
- [x] Route all LLM calls through the Express API so API keys stay off the client
- [x] Log every grading result
- [x] Build a grader eval set:
  - Calibration: Chinese → English segments from Google's WMT MQM release, whose translations professional translators annotated with error spans and severities
  - Learner-style: reference translations of in-app passages with deliberately injected errors (wrong tense, dropped clause, mistranslated word), where the injected errors are the answer key
- [x] Run the eval set whenever the grading prompt or model changes
- [x] Re-grade a fixed sample set periodically to check grader consistency
- [x] Send mistranslated words directly into the SRS queue
- [x] Later: add English → Chinese for production practice (the Translate page: short English paragraphs generated offline with level-checked reference translations, graded by its own prompt and eval set)

**Milestone:** consistent, actionable feedback on HSK 1–3 translation exercises.

## Practice Flow and Conversation

- [x] Fold review, new words, reading, listening, and English → Chinese translation into one Practice session (`buildSession`: an exercise after every few cards, a study-mode dropdown), with the library reachable from the Practice tab
- [x] Shorter reading chunks (one paragraph, a choice and a cloze question, and a translation exercise) covering every HSK 1–2 grammar point; whole passages remain
- [x] Reference links from sessions to the Grammar tab (each point in a passage links to its entry, in a new tab so the session keeps its place)
- [x] Conversation scenarios: a theme, a setup for the partner, target grammar points and words, and an opening line, level-checked and loaded by `db:seed` (hand-written for now)
- [x] Streamed conversation partner (Sonnet 5.5) with tools over the learner's own data: started words, grammar points, recent mistakes, and a level check on its drafts
- [x] Every conversation call logged (`llmcalls`), with its own daily limit and monthly budget
- [x] Corrector: a parallel structured call per learner message (Haiku 5.5, chosen over Sonnet on an eval set), with inline corrections
- [x] Lesson report at the end of a conversation (Sonnet 5.5 analyst: grammar targets used, error patterns, recommended words the learner adds to the SRS, a suggested next scenario; counts from the transcript), behind a Finish action
- [x] Generate scenarios offline, with grammar coverage and level checks (30 so far, HSK 1–3: about half the conversational grammar points at each level)
- [x] Conversation evals for the partner (simulated learners: level and vocabulary compliance, format, grammar elicitation) and the report (ten transcripts with known answers); the corrector's were done before
- [x] A usage view over `llmcalls` (a Settings panel: messages left, the month's spend against the budget, and calls, cost, time, and cache share per role and model)
- [x] Conversation limits in the header budget chip; tap-to-look-up on the partner's messages (words and entries cut on the server, since the segmenter lives there)
- [x] Pinyin input in conversations: the corrector and partner accept pinyin as the way a learner types, and the message box suggests characters for it (tap a word, or convert everything)

**Milestone:** free-form Chinese conversation at the learner's own level, with corrections and a lesson afterwards.

## Phase 5: Traditional Characters

- [ ] Add a simplified/traditional display toggle
- [ ] Add traditional handwriting cards, checking Make Me a Hanzi coverage for traditional forms
- [ ] Convert reading passages with OpenCC
- [ ] Drill only characters whose traditional form differs from the simplified form, treating traditional as a delta rather than a second full curriculum

## Phase 6: Classical Chinese

HSK does not cover Classical Chinese, so this phase requires its own curriculum.

- [ ] Build a separate vocabulary track centered on single characters and function words (之, 其, 而, 以, 者, 也, 焉)
- [ ] Flag characters whose classical meaning differs from the modern one (e.g., 走 meaning "run")
- [ ] Assemble a graded reading sequence from public-domain texts (ctext.org, Wikisource) rather than generated passages
- [ ] Rely more heavily on reference translations when grading, since LLMs are weaker on Classical Chinese than on modern Mandarin

## Going Public

Opening the app to everyone, with a paid tier. These come before any app-store submission, since the web app needs them too.

- [x] Password reset and email verification (Resend: `RESEND_API_KEY`, `MAIL_FROM`, `APP_URL`; hashed single-use link tokens in `authtokens`; resetting signs out every session; the AI trial needs a verified email). Still to do before launch: verify a sending domain in Resend and set the config vars on Heroku
- [x] Account deletion that removes the user's data, in the app and the API (Apple requires it)
- [ ] Privacy policy and terms of service, linked from sign-up and Settings (drafted at `/privacy` and `/terms`, in `server/src/legalPages.ts`; fill in the `[NAME]`, `[CONTACT EMAIL]`, `[JURISDICTION]`, `[DATE]`, and `[AMOUNT]` placeholders, write the paid-plans section when billing exists, and have a lawyer read them)
- [x] Plans and entitlements checked on the server (`shared/src/plans.ts`, `server/src/plans.ts`). Free: flashcards (pinyin and handwriting) at every level, reading, listening, and Translate exercises up to HSK 2, and a one-time AI trial for verified emails (`AI_FREE_TRIAL_USD`, $0.15, about nine messages). Paid: exercises above HSK 2 and a monthly AI allowance (`AI_PLUS_MONTHLY_USD`, $3, the same for every paid plan including lifetime). Allowances are dollars of actual cost from `llmcalls` and `translationgradings`, on top of the daily limits and global budgets. Off until `PLANS_ENFORCED=true`, so nobody is locked out of what they can't buy yet; `npm run user:plan` sets a plan by hand
- [x] Client: a Plus notice in place of locked levels' exercises, sessions leave them out, an allowance panel in Settings, `ApiError.code`; an exhausted allowance closes translating but not reading (reading goes on without its translation step, and the checklist stops asking for it). Still to add with billing: the upgrade button
- [ ] Lifetime plan (non-expiring, the same allowance as Plus) and the optional at-cost overage. Design: prepaid credit packs rather than billing after the fact, so nobody gets a surprise bill and iOS works (Apple only allows consumable in-app purchases, not metered billing). A pack is priced at the real cost of what it buys plus the store's fee, so it makes no profit; the price per message is published; it is off by default and each user turns it on (`settings`), and the allowance screen and the terms say upfront that credits exist
- [ ] Billing: RevenueCat for the iOS and Android subscriptions, Stripe for the web; webhooks set `user.plan`
- [x] Credits page (also under Licensing)
- [x] Security headers (`helmet`, with a CSP that allows only this origin and the theme script by hash) and server error monitoring (Sentry, off without `SENTRY_DSN`, with everything personal stripped)
- [ ] Client-side error monitoring
- [x] Generate HSK 3 reading, listening, and translate content so the paid tier has something above HSK 2 (100 reading chunks covering all 96 HSK 3 grammar points; listening for HSK 2 and 3; 10 translate exercises; recorded audio). Still thin above HSK 3: nothing at HSK 4 and up
- [ ] Load-test the single dyno and Atlas tier before launch

## Mobile Apps

Capacitor around the existing web build, not React Native: the client is DOM-based (hanzi-writer SVG, IndexedDB, CSS), so a React Native app would rewrite every screen while reusing only `shared/` and the server. Revisit Expo only if the app gets traction and the WebView feel is the limit. Apple rejects thin web wrappers (guideline 4.2), so the native pieces below are what make it reviewable.

- [ ] Bearer-token auth for native clients next to the cookie (same hashed `sessions` collection; `requireAuth` accepts either), since cookies are unreliable from `capacitor://localhost`
- [ ] `VITE_API_BASE` for the API origin, and CORS for the native origins
- [x] Android dev shell (`client/android`, loads the web app from a URL; see README "Android dev build")
- [ ] Capacitor project (iOS and Android), safe areas, icons and splash screens; the service worker is off inside the shell
- [ ] Storage durability on iOS: request persistent storage, and move review logs to the SQLite plugin if WebView IndexedDB is evicted in testing
- [ ] Native push (APNs and FCM) as a second subscription type in `pushsubscriptions`, sent by the same reminder loop
- [ ] Offline audio on the device filesystem instead of Cache Storage
- [ ] In-app purchase through RevenueCat, and entitlements checked on the server
- [ ] TestFlight and the Play internal track, including a tablet and stylus test
- [ ] Store listings: screenshots, privacy labels, review notes, and a demo account for the reviewers

## Portfolio Polish

- [x] GitHub Actions CI: format, types, build, tests, and the database tests against MongoDB
- [x] README with the AI engineering section, eval results, and an architecture diagram
- [ ] Screenshots or a short GIF in the README (handwriting quiz, a streamed conversation with corrections) and a live demo link with a demo account
- [ ] `docs/ARCHITECTURE.md` and an `EVALS.md` explaining the eval method
- [ ] A LICENSE for the code, stating that `data/seed` carries its own licenses
- [x] Embeds for another site (handwriting, graded translation, conversation), without an account: `/embed/...` in an iframe, allowed only on the sites in `EMBED_ORIGINS`, with their own limits (5 gradings and 10 messages per visitor per 24 hours, $10 a month across visitors)
- [x] A Playwright smoke test (sign up, answer a card, open a conversation with a stubbed LLM) in CI
- [ ] Dependabot
- [ ] A 2-minute demo video linked from the README

## Licensing

Licenses apply whether or not the app charges money.

| Source                                             | License                                               | Obligation                                                                                                                                       |
| -------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| CC-CEDICT                                          | CC BY-SA                                              | Credit CC-CEDICT; any redistributed dictionary data derived from it must be shared under the same license                                        |
| Make Me a Hanzi `graphics.txt` / hanzi-writer data | Arphic Public License (stroke data from Arphic fonts) | Include the license text; modified stroke data stays under the same license                                                                      |
| Make Me a Hanzi `dictionary.txt`                   | LGPL-3.0-or-later (derived from Unihan and CJKlib)    | Include the license text; modified decomposition and etymology data stays under the same license                                                 |
| wordfreq data                                      | CC BY-SA 4.0 (includes SUBTLEX-CH)                    | Credit wordfreq and the SUBTLEX-CH authors, and make clear SUBTLEX is freely available data; share derived frequency data under the same license |
| jieba dictionary and `@node-rs/jieba`              | MIT                                                   | Keep the copyright notice                                                                                                                        |
| hanzi-writer code                                  | MIT                                                   | Keep the copyright notice                                                                                                                        |
| HSK 3.0 syllabus                                   | Published by the Chinese government                   | Use the word and grammar lists as reference data; don't republish the syllabus document                                                          |
| ctext.org                                          | Site terms restrict systematic downloading            | Source Classical texts from Wikisource or other public-domain copies, not bulk downloads from ctext                                              |

- [x] Add a credits page listing every data source and its license (`/credits`, public, linked from sign-up and Settings)
- [x] Confirm the exact license version in each downloaded file's header (see `data/seed/README.md` and `data/seed/LICENSES/`)

## Open Decisions

None right now. Decided in October 2026: Claude Sonnet 5.5 generates passages and grades translations; grading is limited to 20 per user per 24 hours and $10 a month across all users (generation runs have a per-run cost cap).

## Technical Stack

| Layer         | Choice                                                              |
| ------------- | ------------------------------------------------------------------- |
| Frontend      | React + TypeScript, installable PWA                                 |
| Backend       | Node.js + Express REST API (LLM calls, sync, content)               |
| Database      | MongoDB Atlas via Mongoose                                          |
| Offline cache | IndexedDB on the client, synced to MongoDB, so reviews work offline |
| Hosting       | Single Heroku dyno serving the API and the React build              |
| Scheduling    | FSRS via `ts-fsrs`, shared between client and server                |
| Handwriting   | hanzi-writer + Make Me a Hanzi                                      |
| Dictionary    | CC-CEDICT                                                           |
| Conversion    | OpenCC                                                              |

## Deployment Notes

- Heroku no longer offers a first-party MongoDB add-on, so use MongoDB Atlas and pass its connection string as the `MONGODB_URI` config var
- Store LLM API keys as Heroku config vars, never in the client bundle
- The dyno filesystem is ephemeral: keep generated passages, grading logs, and all other persistent data in MongoDB, not on disk
- Run the content-generation and passage-verification scripts locally or as one-off dynos (`heroku run`), not inside web requests
- Build the React client in Heroku's build step (`heroku-postbuild`) and have Express serve the static output

## References

- [HSK 3.0 2026: Complete Guide (HSKLord)](https://hsklord.com/blog/hsk-3-2026-complete-guide)
- [HSK 3.0 vs HSK 2.0 Comparison (HSKLord)](https://hsklord.com/blog/hsk-3-0-vs-2-0-comparison)
- [CC-CEDICT](https://cc-cedict.org/)
- [Make Me a Hanzi](https://github.com/skishore/makemeahanzi)
- [Hanzi Writer](https://hanziwriter.org/)
- [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)
- [OpenCC](https://github.com/BYVoid/OpenCC)
- [Chinese Text Project](https://ctext.org/)
- [WMT MQM Human Evaluation (Google)](https://github.com/google/wmt-mqm-human-evaluation)
- [Wikisource (Chinese)](https://zh.wikisource.org/)
