// Generates one graded reading passage with Claude: a passage at an HSK
// level that exercises chosen grammar points, with multiple-choice and cloze
// questions. Drafts are checked (structure, level share, cloze answers),
// then answered by an independent call (answerKey.ts), and sent back with
// the problems until they pass or attempts run out. A passing passage gets a
// reference translation (translate.ts).

import type Anthropic from '@anthropic-ai/sdk';
import {
  CLOZE_BLANK,
  MIN_LEVEL_SHARE,
  type GrammarPoint,
  paragraphs,
  type HskLevel,
  type Passage,
  type PassageFormat,
  type PassageQuestion,
} from '@hanyu/shared';
import type { Segmenter } from '../segmenter.js';
import { checkAnswerKey } from './answerKey.js';
import type { SeedContent } from './content.js';
import { checkLevel, tokenize } from './level.js';
import { translatePassage } from './translate.js';
import { closeObjects, costOf, MODEL, type Llm } from './llm.js';

export { costOf, MODEL, PRICING, type Llm } from './llm.js';

/** Bump when the prompt or schema changes; stored with each passage. */
export const PROMPT_VERSION = '3';

/** Target length in characters, by level. */
export const LENGTHS: Record<HskLevel, [number, number]> = {
  1: [80, 150],
  2: [120, 220],
  3: [180, 320],
  4: [250, 450],
  5: [350, 600],
  6: [450, 750],
  7: [550, 900],
};
/**
 * A chunk is one short paragraph, small enough to be one step in a practice
 * session, so it's about half the length of a passage.
 */
export const CHUNK_LENGTHS: Record<HskLevel, [number, number]> = {
  1: [35, 70],
  2: [50, 100],
  3: [70, 130],
  4: [90, 170],
  5: [120, 220],
  6: [150, 260],
  7: [180, 300],
};

/** What each format asks for. */
export const FORMATS: Record<
  PassageFormat,
  {
    lengths: Record<HskLevel, [number, number]>;
    choice: number;
    cloze: number;
    /** Grammar points to exercise by default. */
    targets: number;
  }
> = {
  passage: { lengths: LENGTHS, choice: 3, cloze: 3, targets: 2 },
  chunk: { lengths: CHUNK_LENGTHS, choice: 1, cloze: 1, targets: 1 },
};
const MAX_NAMES = 3;

/**
 * The reply's JSON schema, enforced with structured outputs
 * (output_config.format). Sonnet 5.5 doesn't accept a forced tool_choice.
 */
const schemaFor = (format: PassageFormat) => {
  const { choice, cloze } = FORMATS[format];
  return closeObjects({
    type: 'object',
    required: [
      'title',
      'titleEnglish',
      'text',
      'names',
      'grammar',
      'choiceQuestions',
      'clozeQuestions',
    ],
    properties: {
      title: { type: 'string', description: 'Chinese title, at the level' },
      titleEnglish: { type: 'string' },
      text: {
        type: 'string',
        description:
          format === 'chunk'
            ? 'The text in simplified Chinese: one paragraph, with no blank lines.'
            : 'The passage in simplified Chinese. Separate paragraphs with a blank line.',
      },
      names: {
        type: 'array',
        items: { type: 'string' },
        description: `Personal names used (at most ${MAX_NAMES}), e.g. 小明. They are the only words allowed outside the list.`,
      },
      grammar: {
        type: 'array',
        description:
          'Every target grammar point, with a span quoted exactly from the text that uses it.',
        items: {
          type: 'object',
          required: ['grammarId', 'example'],
          properties: {
            grammarId: { type: 'string' },
            example: { type: 'string' },
          },
        },
      },
      choiceQuestions: {
        type: 'array',
        description: `${choice} comprehension ${choice === 1 ? 'question' : 'questions'} about the text.`,
        items: {
          type: 'object',
          required: [
            'prompt',
            'promptEnglish',
            'options',
            'answer',
            'explanation',
          ],
          properties: {
            prompt: { type: 'string', description: 'In Chinese, at the level' },
            promptEnglish: { type: 'string' },
            options: {
              type: 'array',
              items: { type: 'string' },
              description:
                'Exactly 4 distinct options in Chinese, at the level',
            },
            answer: {
              type: 'integer',
              description: 'Index (0–3) of the one correct option',
            },
            explanation: {
              type: 'string',
              description:
                'In English: why the answer is right, citing the passage',
            },
          },
        },
      },
      clozeQuestions: {
        type: 'array',
        description: `${cloze} fill-in-the-blank ${cloze === 1 ? 'question' : 'questions'}.`,
        items: {
          type: 'object',
          required: ['sentence', 'answer', 'alsoAccepted', 'hint'],
          properties: {
            sentence: {
              type: 'string',
              description: `A sentence copied exactly from the text with one word replaced by ${CLOZE_BLANK}`,
            },
            answer: {
              type: 'string',
              description: 'The removed word, from the vocabulary list',
            },
            alsoAccepted: {
              type: 'array',
              items: { type: 'string' },
              description:
                'Other list words that fit the blank equally well (often empty)',
            },
            hint: {
              type: 'string',
              description: 'A short English gloss of the missing word',
            },
          },
        },
      },
    },
  });
};

interface Draft {
  title: string;
  titleEnglish: string;
  text: string;
  names: string[];
  grammar: { grammarId: string; example: string }[];
  choiceQuestions: {
    prompt: string;
    promptEnglish: string;
    options: string[];
    answer: number;
    explanation: string;
  }[];
  clozeQuestions: {
    sentence: string;
    answer: string;
    alsoAccepted: string[];
    hint: string;
  }[];
}

/** The level's cacheable system prompt: rules plus the vocabulary list. */
export function systemPrompt(
  level: HskLevel,
  content: SeedContent,
  format: PassageFormat = 'passage',
): Anthropic.Messages.TextBlockParam[] {
  const [min, max] = FORMATS[format].lengths[level];
  const vocabulary = [
    ...new Set(
      content.words.filter((w) => w.level <= level).map((w) => w.simplified),
    ),
  ].join('、');
  return [
    {
      type: 'text',
      text: `You write graded reading ${format === 'chunk' ? 'chunks' : 'passages'} for adult learners of Mandarin Chinese at HSK 3.0 level ${level === 7 ? '7–9' : level}.

Rules:
${
  format === 'chunk'
    ? `- Write in simplified Chinese, ${min}–${max} characters, as ONE paragraph (no blank lines): a complete little moment, such as a short message, a diary line, or a few lines of dialogue about everyday life. It must make sense on its own, with no earlier context. Make it natural and a little interesting, not a word list.`
    : `- Write in simplified Chinese, ${min}–${max} characters, as a coherent short story, diary entry, dialogue, or message about everyday life. Make it natural and a little interesting, not a word list.`
}
- Use only words from the vocabulary list below (all are at or below this level). The only exceptions are up to ${MAX_NAMES} personal names, which you must declare in "names". Numbers written with listed characters are fine.
- Use full-width Chinese punctuation (，。？！：；and “ ”), never ASCII , . ? ! : ;.
- Prefer short sentences and common patterns. Do not use idioms or literary forms unless they are in the list.
- Use every target grammar point at least once, clearly, and quote the exact span that shows it.
- Questions must be answerable from the text alone. Write question prompts and options at the same level, using the same vocabulary.
- Cloze questions: copy a sentence from the text exactly, replace one meaningful word (not a name, not a particle) with ${CLOZE_BLANK}, and give that word as the answer. Choose words the text's context makes recoverable.
- Reply with one JSON object in the required format.

Vocabulary list:
${vocabulary}`,
      cache_control: { type: 'ephemeral' },
    },
  ];
}

export function userPrompt(
  level: HskLevel,
  targets: readonly GrammarPoint[],
  format: PassageFormat = 'passage',
  /** Titles of recent texts, so the new one is about something else. */
  avoid: readonly string[] = [],
) {
  const lines = targets.map(
    (g) =>
      `- ${g._id}: ${[g.category, g.name, g.item].filter(Boolean).join(' / ')}${g.content ? ` — ${g.content}` : ''}`,
  );
  return `Write one HSK ${level === 7 ? '7–9' : level} ${format === 'chunk' ? 'chunk' : 'passage'} that exercises ${targets.length === 1 ? 'this grammar point' : 'these grammar points'} from the syllabus:
${lines.join('\n')}${
    avoid.length
      ? `\n\nThese situations are already covered, so write about something different:\n${avoid.map((title) => `- ${title}`).join('\n')}`
      : ''
  }`;
}

const strip = (text: string) => text.replace(/\s+/g, '');
/** For matching quoted spans: ignores spacing and punctuation. */
const bare = (text: string) => text.replace(/[\s\p{P}]/gu, '');
const MAX_ANSWER_CHARS = 4;

/** Problems with a draft, phrased for the model to fix. Empty means it passes. */
export function draftProblems(
  draft: Draft,
  {
    level,
    targets,
    content,
    segmenter,
    format = 'passage',
  }: {
    level: HskLevel;
    targets: readonly GrammarPoint[];
    content: SeedContent;
    segmenter: Segmenter;
    format?: PassageFormat;
  },
): { problems: string[]; check: ReturnType<typeof checkLevel> | null } {
  const problems: string[] = [];
  const text = draft.text?.trim() ?? '';
  if (!text) return { problems: ['The text is empty.'], check: null };
  const flat = strip(text);

  const { lengths, choice: choiceCount, cloze: clozeCount } = FORMATS[format];
  const [min, max] = lengths[level];
  const length = [...flat].length;
  if (length < min * 0.7 || length > max * 1.3) {
    problems.push(`The text is ${length} characters; aim for ${min}–${max}.`);
  }
  if (/[,;:?!]/.test(text)) {
    problems.push(
      'Use full-width Chinese punctuation (，。？！：；), not ASCII , ; : ? !.',
    );
  }
  if (format === 'chunk' && paragraphs(text).length !== 1) {
    problems.push('Write one paragraph, with no blank lines.');
  }

  const atLevel = (text: string) =>
    checkLevel(text, level, {
      segmenter,
      wordLevels: content.wordLevels,
    }).offLevel.length === 0;
  const names = draft.names ?? [];
  if (names.length > MAX_NAMES) {
    problems.push(
      `Use at most ${MAX_NAMES} names (you declared ${names.length}).`,
    );
  }
  for (const name of names) {
    if (
      ![...name].every((c) => /\p{Script=Han}/u.test(c)) ||
      [...name].length > 4
    ) {
      problems.push(`"${name}" doesn't look like a personal name.`);
    }
  }

  const levelIds = new Set(
    content.grammar.filter((g) => g.level === level).map((g) => g._id),
  );
  for (const use of draft.grammar ?? []) {
    if (!levelIds.has(use.grammarId)) {
      problems.push(
        `Grammar point ${use.grammarId} is not a level-${level} point.`,
      );
    } else if (!bare(text).includes(bare(use.example))) {
      problems.push(
        `The example for ${use.grammarId} ("${use.example}") is not quoted exactly from the text.`,
      );
    }
  }
  for (const target of targets) {
    if (!(draft.grammar ?? []).some((g) => g.grammarId === target._id)) {
      problems.push(`Use and quote target grammar point ${target._id}.`);
    }
  }

  const choice = draft.choiceQuestions ?? [];
  if (choice.length !== choiceCount) {
    problems.push(
      `Write exactly ${choiceCount} multiple-choice ${choiceCount === 1 ? 'question' : 'questions'}.`,
    );
  }
  choice.forEach((q, i) => {
    if (q.options?.length !== 4 || new Set(q.options).size !== 4) {
      problems.push(
        `Multiple-choice question ${i + 1} needs 4 distinct options.`,
      );
    }
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) {
      problems.push(
        `Multiple-choice question ${i + 1} needs an answer index 0–3.`,
      );
    }
  });

  const cloze = draft.clozeQuestions ?? [];
  if (cloze.length !== clozeCount) {
    problems.push(
      `Write exactly ${clozeCount} cloze ${clozeCount === 1 ? 'question' : 'questions'}.`,
    );
  }
  cloze.forEach((q, i) => {
    const n = i + 1;
    if (q.sentence?.split(CLOZE_BLANK).length !== 2) {
      problems.push(
        `Cloze question ${n} must contain exactly one ${CLOZE_BLANK}.`,
      );
      return;
    }
    if (!bare(text).includes(bare(q.sentence.replace(CLOZE_BLANK, q.answer)))) {
      problems.push(
        `Cloze question ${n}: with "${q.answer}" filled in, the sentence must match the text exactly.`,
      );
    }
    if ([...q.answer].length > MAX_ANSWER_CHARS || !atLevel(q.answer)) {
      problems.push(
        `Cloze question ${n}: the answer "${q.answer}" must be a word (at most ${MAX_ANSWER_CHARS} characters) from the vocabulary list.`,
      );
    } else if (![...q.answer].every((c) => content.writable.has(c))) {
      problems.push(
        `Cloze question ${n}: choose another answer ("${q.answer}" can't be handwritten).`,
      );
    }
  });

  const check = checkLevel(
    [text, ...choice.flatMap((q) => [q.prompt, ...(q.options ?? [])])].join(
      '\n',
    ),
    level,
    { segmenter, wordLevels: content.wordLevels, names },
  );
  if (check.share < MIN_LEVEL_SHARE) {
    problems.push(
      `Only ${(check.share * 100).toFixed(1)}% of words are at or below the level (need ${MIN_LEVEL_SHARE * 100}%). Replace these: ${check.offLevel.join('、')}.`,
    );
  }
  return { problems, check };
}

export interface GenerateResult {
  passage: Passage | null;
  costUsd: number;
  attempts: number;
  /** Problems with the last draft, if it never passed. */
  problems: string[];
  /** True if the run stopped because the next call could exceed the budget. */
  outOfBudget: boolean;
}

/**
 * Asks for a passage and revises it until it passes or `maxAttempts` runs
 * out. Stops before any call that could take spending past `budgetUsd`.
 */
export async function generatePassage({
  id,
  level,
  targets,
  content,
  segmenter,
  llm,
  budgetUsd,
  maxAttempts = 3,
  now = () => new Date(),
  format = 'passage',
  avoid = [],
}: {
  id: string;
  level: HskLevel;
  targets: readonly GrammarPoint[];
  content: SeedContent;
  segmenter: Segmenter;
  llm: Llm;
  /** What this passage may spend. */
  budgetUsd: number;
  maxAttempts?: number;
  now?: () => Date;
  /** Chunks are the short, one-paragraph texts practice sessions use. */
  format?: PassageFormat;
  /** Titles of recent texts, so this one is about something else. */
  avoid?: readonly string[];
}): Promise<GenerateResult> {
  const messages: Anthropic.Messages.MessageParam[] = [
    { role: 'user', content: userPrompt(level, targets, format, avoid) },
  ];
  let costUsd = 0;
  let lastCost = 0;
  let checkCost = 0;
  let problems: string[] = [];
  const outOfBudget = (attempts: number): GenerateResult => ({
    passage: null,
    costUsd,
    attempts,
    problems,
    outOfBudget: true,
  });
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // A revision costs about what the last call did, plus the longer history.
    const estimate = lastCost ? lastCost * 1.5 : 0.05;
    if (costUsd + estimate > budgetUsd) return outOfBudget(attempt - 1);
    const response = await llm.create({
      model: MODEL,
      max_tokens: 8000,
      system: systemPrompt(level, content, format),
      output_config: {
        format: { type: 'json_schema', schema: schemaFor(format) },
      },
      messages,
    });
    lastCost = costOf(response.usage);
    costUsd += lastCost;

    const reply = response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
    let draft: Draft;
    try {
      draft = JSON.parse(reply) as Draft;
    } catch {
      // Cut off (max_tokens) or refused; ask again from scratch.
      problems = [
        `The reply was not complete JSON (stop reason: ${response.stop_reason ?? 'unknown'}).`,
      ];
      continue;
    }
    const result = draftProblems(draft, {
      level,
      targets,
      content,
      segmenter,
      format,
    });
    problems = result.problems;
    if (problems.length === 0 && result.check) {
      const passage = toPassage(draft, {
        id,
        level,
        format,
        check: result.check,
        tokens: tokenize(draft.text, {
          segmenter,
          wordLevels: content.wordLevels,
          names: draft.names ?? [],
        }),
        generation: {
          model: MODEL,
          promptVersion: PROMPT_VERSION,
          generatedAt: now().toISOString(),
          attempts: attempt,
          costUsd: 0,
        },
      });
      if (costUsd + (checkCost || 0.02) > budgetUsd)
        return outOfBudget(attempt);
      const keyCheck = await checkAnswerKey(passage, { llm, now });
      checkCost = keyCheck.costUsd;
      costUsd += checkCost;
      problems = keyCheck.problems;
      if (problems.length === 0) {
        passage.answerKeyCheck = keyCheck.check;
        // A reference translation for translation exercises. It doesn't
        // block the passage: passages:translate can retry it.
        if (costUsd + (checkCost || 0.02) <= budgetUsd) {
          const translated = await translatePassage(passage, llm);
          costUsd += translated.costUsd;
          passage.translation = translated.translation;
        }
        passage.generation.costUsd = Math.round(costUsd * 10000) / 10000;
        return {
          passage,
          costUsd,
          attempts: attempt,
          problems: [],
          outOfBudget: false,
        };
      }
    }
    messages.push(
      {
        role: 'assistant',
        content: response.content as Anthropic.Messages.ContentBlockParam[],
      },
      {
        role: 'user',
        content: `Please fix these problems and reply with the whole revised JSON:\n${problems.map((p) => `- ${p}`).join('\n')}`,
      },
    );
  }
  return {
    passage: null,
    costUsd,
    attempts: maxAttempts,
    problems,
    outOfBudget: false,
  };
}

function toPassage(
  draft: Draft,
  {
    id,
    level,
    format,
    check,
    tokens,
    generation,
  }: {
    id: string;
    level: HskLevel;
    format: PassageFormat;
    check: Passage['verification'];
    tokens: Passage['tokens'];
    generation: Passage['generation'];
  },
): Passage {
  const questions: PassageQuestion[] = [
    ...draft.choiceQuestions.map((q, i): PassageQuestion => ({
      id: `c${i + 1}`,
      type: 'choice',
      prompt: q.prompt,
      promptEnglish: q.promptEnglish,
      options: q.options,
      answer: q.answer,
      explanation: q.explanation,
    })),
    ...draft.clozeQuestions.map((q, i): PassageQuestion => ({
      id: `z${i + 1}`,
      type: 'cloze',
      sentence: q.sentence,
      answer: q.answer,
      alsoAccepted: q.alsoAccepted ?? [],
      hint: q.hint,
    })),
  ];
  return {
    _id: id,
    level,
    format,
    title: draft.title,
    titleEnglish: draft.titleEnglish,
    text: draft.text.trim(),
    names: draft.names ?? [],
    grammar: draft.grammar,
    questions,
    tokens,
    translation: null,
    verification: check,
    answerKeyCheck: null,
    review: null,
    generation,
  };
}
