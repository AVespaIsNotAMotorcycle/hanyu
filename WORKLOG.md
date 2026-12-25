# Work Log

One row per logical change, newest last. "Lines" is insertions plus deletions (lockfiles and generated data excluded); "Minutes" is Claude's wall-clock time from starting to commit, including typecheck and tests. See "Work Log and Estimates" in [CLAUDE.md](CLAUDE.md) for how it's used. Baseline before there was data: about 0.5 minutes per 100 lines plus about 2 minutes for tests.

| Date       | Change                                                                                                                                                                       | Lines      | Minutes |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------- |
| 2026-12-20 | Work log and estimate guidance in CLAUDE.md; check off daily use and the stylus test                                                                                         | 16         | 1       |
| 2026-12-20 | GitHub Actions CI (format, types, build, tests, Mongo integration tests); ignore generated data in Prettier                                                                  | 62         | 3       |
| 2026-12-20 | README: features, AI engineering section with eval results, architecture diagram                                                                                             | 80         | 3       |
| 2026-12-20 | Roadmap sections: Going Public, Mobile Apps, Portfolio Polish                                                                                                                | 40         | 1       |
| 2026-12-20 | Account deletion: route, erasing function, Settings UI, tests, docs                                                                                                          | 376        | 2       |
| 2026-12-20 | Security headers (helmet, hashed-inline CSP, checked in Chromium) and optional Sentry with data collection off                                                               | 235        | 4       |
| 2026-12-20 | Public credits page, linked from sign-up and Settings; service worker and dev proxy exemptions                                                                               | 125        | 2       |
| 2026-12-20 | Fix: public pages follow the device theme choice, not just the OS (checked in Chromium)                                                                                      | 38         | 3       |
| 2026-12-20 | Draft privacy policy and terms (placeholders for name, contact, jurisdiction), linked from sign-up and Settings                                                              | 112        | 2       |
| 2026-12-20 | Plans and entitlements: free/paid split by level, per-user AI allowance (trial and monthly) in actual cost, 402 plus-required, plan script; off until PLANS_ENFORCED         | 758        | 7       |
| 2026-12-20 | Password reset and email verification via Resend (mailer interface, hashed link tokens, routes, client pages, tests, checked in a browser)                                   | 1026       | 9       |
| 2026-12-20 | Client for plans: Plus notice on locked levels, sessions skip them, allowance panel, reading without translation once AI is used up, 402 codes                               | 261        | 6       |
| 2026-12-20 | One AI allowance for every paid plan (lifetime now equals Plus); terms draft describes plans, allowance, and optional at-cost credits                                        | 40         | 2       |
| 2026-12-20 | Plus allowance default $3                                                                                                                                                    | 6          | 1       |
| 2026-12-20 | HSK 3 content: 100 reading chunks (96/96 grammar points), listening for HSK 2 and 3 (23 each), 10 HSK 3 translate exercises, 537 audio clips (about $3.80 of API and speech) | 1000 files | 120     |
| 2026-12-20 | MAIL_REPLY_TO, and MAIL_FROM validation (a missing-bracket sender turns email off with an error)                                                                             | 60         | 2       |
| 2026-12-20 | Playwright smoke test (7 tests, CI job) and a fix for the message-box crash it found (stale caret after sending)                                                             | 420        | 35      |
| 2026-12-20 | Capacitor Android dev shell (config, scripts, generated project, README section)                                                                                             | 150        | 6       |
| 2026-12-25 | Split out what the embeds reuse (chat messages, reply streaming, handwriting prompt, event stream, synthetic learner); fix an order-dependent corrector test                 | 600        | 3       |
