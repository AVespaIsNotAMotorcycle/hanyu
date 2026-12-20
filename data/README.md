# Data Pipeline

Builds the seed dataset in [`seed/`](seed/README.md) from pinned sources. Run from the repository root:

```sh
npm run data:fetch   # download sources into data/raw and check data/sources.lock.json
npm run data:build   # regenerate data/seed
npm run db:seed      # load data/seed into MongoDB (idempotent)
```

The build is deterministic: the same sources produce byte-identical output. It prints a report of match statistics and anything it had to estimate.

## Sources

Defined in [`src/sources.ts`](src/sources.ts). GitHub sources are pinned to a commit, and every pinned file's SHA-256 is in [`sources.lock.json`](sources.lock.json). After changing a source, run `npm run fetch -w data -- --force --update-lock`. CC-CEDICT can't be pinned (MDBG serves only the latest export), so its hash and date go in `seed/manifest.json`.

`data/raw` is gitignored. It includes the official HSK syllabus PDF, which must not be republished.

## HSK Source Verification

The official syllabus PDF (`hsk-syllabus.pdf`) has copying disabled, so the pipeline doesn't parse it. It uses third-party transcriptions instead, checked against the PDF:

- The word transcription names the same PDF by SHA-256 as the official download, and it has all 11,000 entries with the official per-level totals (300, 200, 500, 1,000, 1,600, 1,800, 5,600).
- 120 entries on PDF pages 80, 263, and 354 (HSK 1, 7–9, and the last page) were compared to rendered pages: IDs, level labels such as `1（4）`, homograph numbers, pinyin, and parts of speech all match.
- The HSK 1 grammar page (p. 386) and the HSK 1 认读字 page (p. 356) match the grammar and character lists. The character list transcription reads the four-column table row by row, so its order is not the syllabus order; the pipeline doesn't rely on it.

To spot-check another page: `pdftoppm -f N -l N -r 90 -png data/raw/hsk-syllabus.pdf page`, then compare with the rows in `raw/hsk-words.csv` whose `source_pdf_page` is N.

## How Records Are Built

- **Words** are matched to CC-CEDICT by pinyin, which picks the right reading for 多音字 (行 háng in 银行, xíng in 行). Citation pinyin (`citationPinyin`) takes its syllables from CC-CEDICT and its tones from the syllabus, except that printed 一/不 sandhi is undone (bú kèqi → `bu4 ke4 qi5`). Where the two disagree on a tone, the syllabus wins (下载 `xia4 zai4`).
- **Choosing among forms**: one simplified word can match several CC-CEDICT entries with different traditional forms (只 is 隻 or 秖). The most common form wins, measured by how many multi-character headwords use its rarest character (`characterUsage`). Definitions then lead with everyday senses (`everydayFirst`).
- **Overrides** ([`src/overrides.ts`](src/overrides.ts)): hand-reviewed corrections for what no rule can settle, because a syllabus entry means one sense of a word and only its part of speech and level say which (被 here is a preposition, not "quilt"; 花 has a noun entry and a verb entry). `TRADITIONAL` picks the form and `GLOSSES` the definition that leads, which is what cards show. Keys are the syllabus number and word, and the build fails if they don't match. All of HSK 1–3 has been reviewed, plus single-character words above that with competing forms.
- **Words missing from CC-CEDICT** (口哨儿, 精彩纷呈) are built from dictionary parts, with empty definitions.
- **Frequency** is wordfreq's Zipf value. For the ~30 words wordfreq lacks, it's estimated from jieba segments the way wordfreq combines tokens.
- **Ordering**: `levelOrder` ranks words within a level by frequency. A character note is introduced by the first word, in that order, that contains it.
- **Grammar points** keep the syllabus's category, name, item, and content columns, and add an English `title` and `explanation` from `grammar-english.json`, which is what the reading view shows. The build fails if a point has none.

## Grammar in English

The syllabus lists grammar points in Chinese only, so `src/grammar/` has Claude (`claude-sonnet-5-5`) write an English title and a short explanation for each, offline, into [`grammar-english.json`](grammar-english.json):

```sh
npm run grammar:translate   # points without English (--level N, --force, --max-cost 2)
npm run data:build          # merge them into seed/grammar.json
npm run db:seed
```

A reply is rejected if it isn't mostly English or skips a form the point lists, and rerunning retries those points. Bump `GRAMMAR_PROMPT_VERSION` when the prompt or schema changes, then rerun with `--force`.

## Segmenter

[`shared/src/segmenter.ts`](../shared/src/segmenter.ts) (`@hanyu/shared/segmenter`, shared with the server) wraps jieba (`@node-rs/jieba`) for the reading module's level checks. Pass the HSK vocabulary to `createSegmenter()` so syllabus words jieba doesn't know (正能量) stay whole. jieba may still group HSK words into larger known compounds (喝咖啡), so level checks split unknown tokens into known words (`checkLevel` in `shared/src/level.ts`).

## Reading Passages

`src/passages/` generates graded reading passages with Claude (`claude-sonnet-5-5`), offline. Nothing in the web app ever calls an LLM.

```sh
npm run passages:coverage                       # passages, checks, reviews, and grammar coverage per level
npm run passages:coverage -- --level 1          # every level-1 grammar point and its count
npm run passages:generate -- --level 1 --count 5 --max-cost 5   # chunks (the default)
npm run passages:generate -- --level 1 --format passage --count 2  # whole passages
npm run passages:generate -- --level 1 --grammar g1-008,g1-020
npm run passages:generate -- --level 1 --dry-run   # print the prompts; no API call
npm run passages:check                          # segment, and run missing answer-key checks (--max-cost 1)
npm run passages:translate                      # reference translations where missing (--force redoes them)
npm run passages:review -- --sample 3           # spot-check a random sample by hand
npm run db:seed                                 # load data/passages into MongoDB
```

**Formats.** `--format chunk` (the default) writes what practice sessions use: one short paragraph (about half a passage's length, `CHUNK_LENGTHS`), one grammar point, and two questions (one multiple-choice, one cloze), stored with `format: 'chunk'`. `--format passage` writes the longer kind (several paragraphs, six questions, two grammar points), which the library still lists. Files without a `format` are passages. Sessions use a level's chunks once it has any (`sessionPassages`), and its whole passages until then. Never delete old passages to replace them: the activity history counts their questions and translations, so removing one erases that reading credit from streaks.

Generation and checking need `ANTHROPIC_API_KEY` in `.env`. Each passage or chunk:

1. **Targets grammar points.** By default, the two least-covered points at the level (`--grammar` picks them). Coverage counts the points each stored passage quotes.
2. **Is written with the level's vocabulary.** The system prompt holds the rules and every HSK word at or below the level (prompt-cached per level). The model answers through structured outputs (a JSON schema), so the reply has a fixed shape.
3. **Is checked, and sent back with the problems until it passes** (at most 3 attempts):
   - **Shape and level**: length; every target grammar point quoted exactly from the text; 3 multiple-choice questions with 4 distinct options; 3 cloze questions whose sentences match the text once filled in, with answers made of level vocabulary (at most 4 characters) and stroke data, so they can be handwritten; and the **level check**: at least 95% of hanzi tokens (passage, questions, and options) are HSK words at or below the level, compounds of them, or declared names (up to 3).
   - **Answer key** ([`src/passages/answerKey.ts`](src/passages/answerKey.ts)): a separate call sees the passage and questions without the key, answers each one, and reports problems. The check fails if it picks a different option, finds a second option defensible, fills a blank with a word the question doesn't accept, or reports a major issue. Minor issues are recorded but don't fail it.
4. **Gets a reference translation** ([`src/passages/translate.ts`](src/passages/translate.ts)): one faithful, natural English paragraph per Chinese paragraph, the model answer translation exercises are graded against. If it fails, the passage is still written; `passages:translate` fills it in later.
5. **Is segmented for tap-to-look-up** (`tokens`: jieba, with compounds split into HSK words and names kept whole; see `tokenize` in `shared/src/level.ts`).
6. **Is written to `data/passages/hsk<level>/<id>.json`** with its level check, answer-key check, and provenance (model, prompt version, attempts, cost). Delete a file to drop a passage.

`db:seed` refuses passages under the level threshold and passages that haven't passed the answer-key check. `passages:check` brings older files up to date: it always redoes the segmentation (free), and runs the answer-key check where it's missing or was made with an older `CHECK_PROMPT_VERSION` (`--force` reruns it everywhere). A failed check is recorded in the file; regenerate or delete that passage.

**Spot-checks by hand.** The automated checks come first; `passages:review` then shows a random sample of passages that passed them and haven't been reviewed (text, key, the checker's answers and issues) and asks to approve (recorded in the file's `review`, with an optional note), delete, or skip. `passages:coverage` shows how many passages at each level have been reviewed.

Costs come from the API's reported usage at Sonnet 5.5 prices (`PRICING` in `src/passages/llm.ts`). A run stops before any call that could pass `--max-cost` (default $5 for generation, $1 for checks). Answer-key checks cost under a cent each. Bump `PROMPT_VERSION` when the generation prompt or schema changes (version 2 added chunks, 3 full-width punctuation), and `CHECK_PROMPT_VERSION` when the check's does.

## Listening Exercises

`src/listening/` generates listening exercises with Claude (`claude-sonnet-5-5`), offline: one to three sentences, read aloud by the recorded voice with the text hidden, and one or two multiple-choice questions that learners read on screen.

```sh
npm run listening:coverage [-- --level 1]       # exercises, checks, reviews, and grammar coverage
npm run listening:generate -- --level 1 --count 10 --max-cost 2
npm run listening:generate -- --level 1 --dry-run   # print the prompts; no API call
npm run listening:check                         # missing answer-key checks (--force, --max-cost 1)
npm run listening:review -- --sample 3          # spot-check by hand
npm run audio:generate                          # record them (Azure)
npm run db:seed                                 # load data/listening into MongoDB
```

Each exercise targets the level's least-covered grammar point (`--grammar` picks one) and a situation unlike the level's last 40 (their `topic`s go into the prompt). It must be one paragraph of 1–3 sentences (`countSentences`) in the level's length range, by one speaker, with 4 distinct options per question and the same 95% level check as passages (text, prompts, and options). The passages' answer-key check then answers the questions from the transcript without the key, and failures go back to the model (at most 3 attempts). Files go to `data/listening/hsk<level>/l<level>-<n>.json`, with an English translation (shown as the transcript once every question is answered). `db:seed` refuses exercises under the level threshold or without a passed check. Each costs about $0.015. Bump `PROMPT_VERSION` in `src/listening/generate.ts` when its prompt or schema changes.

Clips are `listening:<id>` (the text) and `listening:<id>:q:<question>` (each prompt). `audio:generate` records them with everything else; `--no-listening` skips them.

## Translate Exercises (English → Chinese)

`src/translate/` generates exercises for the Translate page with Claude (`claude-sonnet-5-5`), offline: a short English paragraph that learners write in Chinese, and a reference Chinese translation that the grader compares their answer with.

```sh
npm run translate:coverage [-- --level 1]       # exercises, checks, reviews, and grammar coverage
npm run translate:generate -- --level 1 --count 10 --max-cost 2
npm run translate:generate -- --level 1 --dry-run   # print the prompts; no API call
npm run translate:check                         # missing reference checks (--force, --max-cost 1)
npm run translate:review -- --sample 3          # spot-check by hand
npm run db:seed                                 # load data/translate into MongoDB
```

Each exercise targets the level's least-covered grammar point (`--grammar` picks one), which the reference must use and quote, and a situation unlike the level's last 40. The English is 2–4 sentences with no personal names, so the learner never has to guess how to write one. The reference must be one paragraph in the level's length range and pass the same 95% level check as passages, with no names allowed. A separate call (`src/translate/check.ts`) then reads the English and the reference and reports mistranslations, unnatural Chinese, and English the level can't express; a major issue sends the draft back (at most 3 attempts). The result is stored as `answerKeyCheck`, with no per-question answers, so `db:seed`, `pickSample`, and `libraryStatus` treat it like a passage's check. The reference is segmented into HSK words (`tokens`), so words the grader names as missed can be added to the SRS. Files go to `data/translate/hsk<level>/t<level>-<n>.json`. Each exercise costs about $0.02. Bump `PROMPT_VERSION` in `src/translate/generate.ts` when its prompt or schema changes, and `CHECK_PROMPT_VERSION` in `src/translate/check.ts` when the check's does.

## Conversation Scenarios

[`conversations/`](conversations) holds the scenarios for the Converse tab (`ConversationScenario` in `shared/src/conversation.ts`), one JSON file per scenario in `hsk<level>/`: a theme, a setup for the AI partner (English, never sent to learners), the grammar points and words it should draw the learner into, and the partner's Chinese opening line. The opening must pass the level check (`verification` is recomputed in `test/conversations.test.ts`). The first three are written by hand; the rest are generated.

`npm run conversations:generate -- --level N [--count 5] [--max-cost 1] [--grammar g1-008,...] [--dry-run]` writes scenarios with Claude Sonnet 5.5 (`src/conversations/generate.ts`, about a cent each). Each one is offered the four least-covered conversational grammar points at its level (morphemes, sentence-component labels, and phrase labels are left out: a conversation can't draw them out) and keeps the two or three it can elicit. Drafts are checked and sent back with the problems until one passes: the grammar points must be the offered ones, the target words must be on the level's vocabulary list (they are stored as word IDs), and the opening must be short, full-width punctuated, end in a question, and pass the 95% level check. `generation` records the model, prompt version, attempts, and cost. `npm run conversations:coverage [-- --level N]` shows how many scenarios target each point. Ten scenarios a level target about half the conversational points; whether a scenario really draws out its grammar is measured by the partner eval, not at generation. `npm run db:seed` loads them (no answer key: nothing is graded against a scenario).

### Corrector eval

`npm run conversations:eval-corrector [-- --model ID]` runs the corrector (`correctMessage` in `shared/src/correction.ts`) over [`conversation-evals/corrector-set.json`](conversation-evals/corrector-set.json): hand-written learner messages with known mistakes (`injected`, quoted from the message) and messages that are correct. It reports recall of the injected mistakes, category accuracy, precision, false positives on correct messages, latency, and cost, and writes `conversation-evals/results/corrector-<model>-v<version>.json`. Run it after changing `CORRECTOR_MODEL` or `CORRECTOR_PROMPT_VERSION`; `test/conversations.test.ts` fails until results exist. Both Haiku 5.5 and Sonnet 5.5 caught every injected mistake on the first set, so it separates them only on cost (about $0.0002 against $0.003 a message); add harder cases when changing the prompt. Prompt v2 accepts pinyin (tone marks, tone numbers, or no tones) as the learner's way of typing, so it isn't flagged, and judges the words it spells; written tones are still checked. The set gained eight pinyin messages (four correct ones, four with a mistake): Haiku 5.5 flagged none of the correct ones and caught all four mistakes, and kept recall 1 on the rest. The pinyin cases were written with the prompt change, so they are a check, not an independent test.

## Translation Grader Evals

The web app grades learners' Chinese → English translations with `gradeTranslation` (`shared/src/grading.ts`, Sonnet 5.5): per-criterion scores (accuracy, completeness, grammar handling, naturalness), errors with quoted spans, and the source words the learner misunderstood. `src/grader/` checks that grader against two sets:

```sh
npm run grader:learner-set        # build grader-evals/learner.json (--max-cost 1; --force rebuilds)
npm run grader:eval               # grade both sets; writes grader-evals/results/<model>-v<version>.json (--max-cost 2)
npm run grader:consistency        # re-grade a fixed sample; writes grader-evals/consistency/ (--max-cost 0.5)
```

- **Calibration** ([`src/grader/mqm.ts`](src/grader/mqm.ts)): 40 machine translations of TED talk sentences from Google's [WMT MQM release](https://github.com/google/wmt-mqm-human-evaluation) (`mqm-ted-zhen`, pinned in `sources.ts`), rated by professional translators with error spans and severities. The sample is fixed: 10 per MQM penalty band (none, minor, one major, several), learner-length sentences, one per source segment. The annotations are Apache-2.0, but TED talk text is CC BY-NC-ND, so it stays in `data/raw`: results record only item IDs and numbers. Metrics: Spearman correlation of the grader's penalty (major 5, minor 1) and overall score with the MQM penalty, the share of MQM major errors the grader's spans cover, and the share of error-free translations given no major error.
- **Learner-style** ([`src/grader/learnerSet.ts`](src/grader/learnerSet.ts)): for each passage paragraph, the reference translation with two injected errors (wrong tense, dropped clause, mistranslated word, wrong number/time/person, round-robin), whose quoted spans are the answer key, and a faithful paraphrase that should get no major errors (the reference isn't the only right answer). Built once with Sonnet 5.5 and reviewed in git. Metrics: the share of injected errors the grader's spans cover (by translation or source span), the share of paraphrases with no major error, and mean overall scores for each kind.

**English → Chinese** has its own prompt (`EN_ZH_GRADER_PROMPT_VERSION`) and learner set, built from the Translate exercises: each reference with two injected learner errors (wrong measure word, wrong word order, wrong aspect or negation, wrong word, dropped clause, round-robin), plus a faithful paraphrase. There's no MQM calibration set in that direction. Pass `--direction en-zh` to each command: `grader:learner-set` writes `grader-evals/learner-en-zh.json`, `grader:eval` writes `results/<model>-en-zh-v<version>.json`, and `grader:consistency` does the same for its runs.

**When the grading prompt or model changes**, bump `GRADER_PROMPT_VERSION` and run `grader:eval`: `test/grader.test.ts` fails until results exist for the current model and version, and comparing results files shows what the change did. **Every so often** (say monthly, or when the API model behind the name might have changed), run `grader:consistency`: it re-grades the first 5 items of each set and reports how far overall scores moved from the eval run.

Results for `claude-sonnet-5-5`, prompt v1 (October 2026, $0.74): calibration penalty Spearman 0.34 (score 0.22), MQM major-error span recall 61%, every error-free translation free of major errors; learner-style injected-error recall 90%, 95% of paraphrases free of major errors, mean overall 3.97 (injected) vs 4.85 (paraphrase). The grader is more lenient than MQM raters, who mark many awkward-style issues as major. A consistency run moved overall scores by 0.06 on average. English → Chinese, en-zh prompt v1 (November 2026, $0.37, 38 items from 20 exercises; one t2 exercise's injection failed its quote check and was left out): injected-error recall 97%, 95% of paraphrases free of major errors, mean overall 3.58 (injected) vs 4.71 (paraphrase).

## Recorded Audio

`npm run audio:generate` records read-aloud clips with Azure neural text-to-speech (voice `AUDIO_VOICE` in `shared/src/audio.ts`, `zh-CN-XiaoxiaoNeural`): every passage's title, paragraphs, and question sentences, every listening exercise's text and questions, every HSK word, and the settings page's sample. It needs `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` in `.env`. Clips go to `data/audio/clips/<hash>.mp3` with `data/audio/manifest.json`, both committed (about 125 MB) so any checkout can seed them; `npm run db:seed` loads them into MongoDB, writing only clips that changed. They're left out of the Heroku slug (`.slugignore`), so seed production from a checkout with `MONGODB_URI` set to Atlas. Re-recording everything (a new voice) adds the whole set to git history again, so switch voices sparingly.

- **What gets recorded again:** a clip whose text, forced pinyin, voice, or format changed, or whose file is missing. Runs save as they go, so an interrupted run resumes. `--levels 1,2` narrows it, and `--no-words`/`--no-passages` skip a kind. `--dry-run` prints the count and cost estimate.
- **Cost:** Azure bills each Chinese character as two. Everything is about 47,000 billed characters, under $1 at list price and within the free tier's monthly allowance. Runs stop above `--max-cost` (default $2).
- **Speed:** the free tier (F0) allows 20 requests a minute, so all 11,000 words take about nine hours there (HSK 1 takes about 20 minutes). The standard tier (S0) allows 30 a second and takes minutes. The script waits out rate limits either way.
- **Readings:** a word read more than one way across the word list (行 xíng and háng; 125 of them) gets its citation pinyin forced through SSML (`<phoneme alphabet="sapi" ph="hang 2">`), so each entry says its own reading. Other words are left to the voice, which gets tone sandhi right.
- **Trying a voice:** `npm run audio:sample -- 银行 --voice zh-CN-YunxiNeural --pinyin 'yin2 hang2'` writes `data/audio/sample.mp3`. Azure's voice gallery lists the zh-CN voices. To switch, change `AUDIO_VOICE`; every clip is then recorded again.

### Partner eval

`npm run conversations:eval-partner [-- --per-level 4] [--exchanges 4] [--max-cost 1.5] [--scenario c1-0001,...]` (runs from `server/`, since it uses the partner's own loop and tools: `server/src/eval/partnerEval.ts`) plays simulated conversations against the real partner: a Haiku 5.5 "learner" answers in the vocabulary of a synthetic learner at the scenario's level (every lower level plus the first 70% of this one), for four exchanges per scenario, with the first four scenarios at each level. It measures each partner reply: the share of its words at the scenario's level and the share the learner has started, format (no pinyin, Latin text, lists, stage directions; at most three sentences and 60 hanzi), whether it asks something, and whether its first reply called `get_known_vocabulary`; and, per scenario, how many target grammar points the learner ended up using, judged by the production analyst. Results go to `conversation-evals/results/partner-<model>-v<version>.json` (cost, latency, and time to first token included). Run it after changing the partner's prompt, tools, or model and bump `PARTNER_PROMPT_VERSION`; `test/conversations.test.ts` fails until results exist. About 7 cents a scenario.

The first run (prompt v1, 12 scenarios, 48 replies, $0.87): mean level share 0.96 (65% of replies at or above the 95% bar, since one off-level word in a short reply is enough to miss it), 75% of replies with at least 90% of their words started by the learner, 94% format-clean, every reply asked something and every first reply read the learner's vocabulary, and the learner used 54% of the target grammar points (9 of 12 scenarios elicited at least one). Most misses were targets that only the learner can't produce by answering (asking why with 为什么), and one scenario whose vague opening let the simulated learner take it somewhere else.

Prompt v2 (invite the learner to ask when a target needs them to, stay in the scenario, no markup, rewrite around any unfamiliar word; 11 of 12 scenarios completed, 44 replies, $0.84): mean level share 0.975 (73% of replies at or above the bar), 66% with at least 90% started words, every reply format-clean, and 53% of the target grammar points used (9 of 11 scenarios eliciting at least one). Against v1 that is cleaner format and a little better level compliance, but no real change in elicitation (54% to 53%) and fewer replies with 90% started words (75% to 66%). One scenario (c2-0004) failed on the third exchange with a reply cut off at the 2,048-token limit, which v1 never did in 48 exchanges; one event doesn't show whether v2 causes it. With 44 to 48 replies a run, differences of a few points are noise.

### Report eval

`npm run conversations:eval-report [-- --model ID]` runs the lesson analyst (`analyzeConversation` in `shared/src/analysis.ts`) over ten hand-written transcripts in `src/conversations/reportEval.ts` whose right answers are known: which grammar points the learner used (well, with errors, not at all), which corrected mistakes the error patterns should quote, when no patterns should be written, and when a word among the candidates should be recommended. It reports exact and used-or-not accuracy on the grammar outcomes, pattern recall, whether "no mistakes" cases stayed free of patterns, word recall, and how many things per report the validation had to drop (quotes not in the transcript, words not offered). Results go to `conversation-evals/results/report-<model>-v<version>.json`; run it after changing `ANALYST_MODEL` or `ANALYST_PROMPT_VERSION`. Prompt v2 on Sonnet 5.5: 94% exact grammar outcomes, 100% right about whether a point was used, every expected mistake covered, nothing dropped, $0.009 a report. The one miss is a case where the checker hadn't run: the analyst saw a plain word-order mistake itself and reported it, against the instruction not to.
