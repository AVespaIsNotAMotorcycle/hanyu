// Generates one conversation scenario with Claude: a situation for the
// partner to play, the grammar it should draw the learner into, words worth
// using, and the partner's opening line. Drafts are checked (shape, that the
// grammar points and words are real and at the level, that the opening is at
// the level and asks something), and sent back with the problems until one
// passes or attempts run out. Whether the scenario actually elicits its
// grammar is measured by the partner eval, not here.

import type Anthropic from '@anthropic-ai/sdk';
import {
  checkLevel,
  MIN_LEVEL_SHARE,
  type ConversationScenario,
  type GrammarPoint,
  type HskLevel,
  type Segmenter,
} from '@hanyu/shared';
import type { SeedContent } from '../passages/content.js';
import { closeObjects, costOf, MODEL, type Llm } from '../passages/llm.js';

/** Bump when the prompt or schema changes; stored with each scenario. */
export const PROMPT_VERSION = '1';

/** Grammar points a scenario targets, fewest to most. */
export const TARGETS: [number, number] = [2, 3];
/** Words a scenario lists as worth using, fewest to most. */
export const TARGET_WORDS: [number, number] = [6, 12];
/** Longest opening, in hanzi. */
export const MAX_OPENING = 40;

const SCHEMA = closeObjects({
  type: 'object',
  required: [
    'title',
    'theme',
    'setup',
    'grammarTargets',
    'targetWords',
    'names',
    'opening',
  ],
  properties: {
    title: {
      type: 'string',
      description: 'A short English title for a list, e.g. "Ordering a drink".',
    },
    theme: {
      type: 'string',
      description: 'One English sentence on the situation.',
    },
    setup: {
      type: 'string',
      description:
        'Instructions to the partner, in English: who they are, the situation, what to find out and talk about, and the kinds of questions that draw out the target grammar.',
    },
    grammarTargets: {
      type: 'array',
      description: `${TARGETS[0]}–${TARGETS[1]} of the offered grammar point IDs that the conversation can draw out naturally.`,
      items: { type: 'string' },
    },
    targetWords: {
      type: 'array',
      description: `${TARGET_WORDS[0]}–${TARGET_WORDS[1]} words from the vocabulary list that fit the situation, in simplified Chinese exactly as listed.`,
      items: { type: 'string' },
    },
    names: {
      type: 'array',
      description:
        'Personal names the partner uses, if any (usually none). Each in Chinese characters.',
      items: { type: 'string' },
    },
    opening: {
      type: 'string',
      description:
        'The partner’s first message, in simplified Chinese, ending in a question.',
    },
  },
});

interface Draft {
  title: string;
  theme: string;
  setup: string;
  grammarTargets: string[];
  targetWords: string[];
  names: string[];
  opening: string;
}

const label = (level: HskLevel) => (level === 7 ? '7–9' : String(level));

/** The level's cacheable system prompt: rules plus the vocabulary list. */
export function systemPrompt(
  level: HskLevel,
  content: SeedContent,
): Anthropic.Messages.TextBlockParam[] {
  const vocabulary = [
    ...new Set(
      content.words.filter((w) => w.level <= level).map((w) => w.simplified),
    ),
  ].join('、');
  return [
    {
      type: 'text',
      text: `You design conversation scenarios for a Mandarin practice app. An AI partner plays a role (a shop worker, a classmate, a neighbor) and chats in Chinese with an adult learner at HSK 3.0 level ${label(level)}. The learner writes freely, using words they've studied. Each scenario is organised around grammar the learner should practice, and the partner steers the talk so they need it.

Write a scenario:
- A concrete, everyday situation with a clear role for the partner: shopping, directions, a meal, plans with a friend, a visit to the doctor, a trip, a hobby, school or work. Different from the scenarios already written.
- setup: instructions to the partner in English, 3–5 sentences. Say who the partner is and who the learner is, what to find out or do together, and the tone. Describe the kinds of questions to ask so the learner's natural answers need the target grammar (for a comparison: ask which of two things they prefer and why; for an experience: ask whether they have ever done something), without naming the grammar. Tell the partner to keep each turn to one or two short sentences and to end with a question the learner can answer.
- grammarTargets: ${TARGETS[0]}–${TARGETS[1]} of the grammar points offered below, the ones this conversation can really draw out. Leave out any the situation can't naturally need.
- targetWords: ${TARGET_WORDS[0]}–${TARGET_WORDS[1]} words from the vocabulary list that the situation naturally calls for. Copy them exactly as listed.
- opening: the partner's first message, a greeting and one question, in simplified Chinese with full-width punctuation (！？，。), at most ${MAX_OPENING} characters, using only words from the vocabulary list.
- Don't use personal names unless the scenario needs one; list any in names. Place names only if they are on the list (中国, 北京).
- Reply with one JSON object in the required format.

Vocabulary list (everything at or below the level):
${vocabulary}`,
      cache_control: { type: 'ephemeral' },
    },
  ];
}

const describe = (g: GrammarPoint) =>
  `- ${g._id}: ${[g.category, g.name, g.item].filter(Boolean).join(' / ')}${g.content ? ` — ${g.content}` : ''}`;

export function userPrompt(
  level: HskLevel,
  candidates: readonly GrammarPoint[],
  existing: readonly Pick<ConversationScenario, 'title' | 'theme'>[] = [],
) {
  const avoid = existing.length
    ? `\n\nScenarios already written (choose a different situation and role):\n${existing.map((s) => `- ${s.title}: ${s.theme}`).join('\n')}`
    : '';
  return `Write one HSK ${label(level)} conversation scenario. Grammar points on offer (choose ${TARGETS[0]}–${TARGETS[1]}):
${candidates.map(describe).join('\n')}${avoid}`;
}

const hanzi = (text: string) => text.replace(/[^\p{Script=Han}]/gu, '');

/** Problems with a draft, phrased for the model to fix. Empty means it passes. */
export function draftProblems(
  draft: Draft,
  {
    level,
    candidates,
    existing,
    content,
    segmenter,
  }: {
    level: HskLevel;
    candidates: readonly GrammarPoint[];
    existing: readonly Pick<ConversationScenario, 'title'>[];
    content: SeedContent;
    segmenter: Segmenter;
  },
): {
  problems: string[];
  targetWords: string[];
  check: ConversationScenario['verification'] | null;
} {
  const problems: string[] = [];
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  for (const key of ['title', 'theme', 'setup', 'opening'] as const) {
    if (!text(draft[key])) problems.push(`The ${key} is empty.`);
  }
  if (problems.length) return { problems, targetWords: [], check: null };

  const title = text(draft.title);
  if (title.length > 60) problems.push('The title is too long; keep it short.');
  if (existing.some((s) => s.title.toLowerCase() === title.toLowerCase())) {
    problems.push(`A scenario titled "${title}" already exists.`);
  }
  if (text(draft.setup).length < 120) {
    problems.push('The setup is too thin; write 3–5 sentences.');
  }

  const offered = new Set(candidates.map((g) => g._id));
  const targets = [...new Set(draft.grammarTargets ?? [])];
  const wanted: [number, number] = [
    Math.min(TARGETS[0], offered.size),
    TARGETS[1],
  ];
  for (const id of targets) {
    if (!offered.has(id))
      problems.push(`${id} is not one of the offered points.`);
  }
  if (targets.length < wanted[0] || targets.length > wanted[1]) {
    problems.push(
      `Choose ${wanted[0]}–${wanted[1]} grammar points (got ${targets.length}).`,
    );
  }

  const byForm = new Map<string, string>();
  for (const w of content.words) {
    if (w.level <= level && !byForm.has(w.simplified)) {
      byForm.set(w.simplified, w._id);
    }
  }
  const listed = [...new Set((draft.targetWords ?? []).map((w) => w.trim()))];
  const unknown = listed.filter((w) => !byForm.has(w));
  if (unknown.length) {
    problems.push(
      `These targetWords are not on the vocabulary list: ${unknown.join('、')}.`,
    );
  }
  const ids = listed.flatMap((w) => byForm.get(w) ?? []);
  if (ids.length < TARGET_WORDS[0] || ids.length > TARGET_WORDS[1]) {
    problems.push(
      `List ${TARGET_WORDS[0]}–${TARGET_WORDS[1]} target words from the list (got ${ids.length} valid).`,
    );
  }

  const names = [...new Set((draft.names ?? []).map((n) => n.trim()))].filter(
    Boolean,
  );
  if (names.length > 3 || names.some((n) => hanzi(n) !== n || n.length > 4)) {
    problems.push('Names: at most 3, each 1–4 Chinese characters.');
  }

  const opening = text(draft.opening);
  const length = [...hanzi(opening)].length;
  if (length === 0 || length > MAX_OPENING) {
    problems.push(
      `The opening is ${length} characters; write up to ${MAX_OPENING}.`,
    );
  }
  if (/[!?,.]/.test(opening)) {
    problems.push(
      'Use full-width Chinese punctuation (！？，。) in the opening.',
    );
  }
  if (!/[？?]["”」』）)]*$/.test(opening)) {
    problems.push('The opening should end with a question for the learner.');
  }
  const check = checkLevel(opening, level, {
    segmenter,
    wordLevels: content.wordLevels,
    names,
  });
  if (check.share < MIN_LEVEL_SHARE) {
    problems.push(
      `Only ${(check.share * 100).toFixed(1)}% of the opening's words are at or below the level (need ${MIN_LEVEL_SHARE * 100}%). Replace these: ${check.offLevel.join('、')}.`,
    );
  }
  return { problems, targetWords: ids, check };
}

export interface GenerateResult {
  scenario: ConversationScenario | null;
  costUsd: number;
  attempts: number;
  /** Problems with the last draft, if it never passed. */
  problems: string[];
  /** True if the run stopped because the next call could exceed the budget. */
  outOfBudget: boolean;
}

/**
 * Asks for a scenario and revises it until it passes or `maxAttempts` runs
 * out. Stops before any call that could take spending past `budgetUsd`.
 */
export async function generateScenario({
  id,
  level,
  candidates,
  existing = [],
  content,
  segmenter,
  llm,
  budgetUsd,
  maxAttempts = 3,
  now = () => new Date(),
}: {
  id: string;
  level: HskLevel;
  /** Grammar points to offer (the least covered ones). */
  candidates: readonly GrammarPoint[];
  /** The level's other scenarios, to steer away from. */
  existing?: readonly Pick<ConversationScenario, 'title' | 'theme'>[];
  content: SeedContent;
  segmenter: Segmenter;
  llm: Llm;
  /** What this scenario may spend. */
  budgetUsd: number;
  maxAttempts?: number;
  now?: () => Date;
}): Promise<GenerateResult> {
  const messages: Anthropic.Messages.MessageParam[] = [
    { role: 'user', content: userPrompt(level, candidates, existing) },
  ];
  let costUsd = 0;
  let lastCost = 0;
  let problems: string[] = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // A revision costs about what the last call did, plus the longer history.
    const estimate = lastCost ? lastCost * 1.5 : 0.03;
    if (costUsd + estimate > budgetUsd) {
      return {
        scenario: null,
        costUsd,
        attempts: attempt - 1,
        problems,
        outOfBudget: true,
      };
    }
    const response = await llm.create({
      model: MODEL,
      max_tokens: 3000,
      system: systemPrompt(level, content),
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
      messages,
    });
    lastCost = costOf(response.usage);
    costUsd += lastCost;

    const reply = response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
    let draft: Draft | null = null;
    try {
      draft = JSON.parse(reply) as Draft;
    } catch {
      problems = [
        `The reply was not complete JSON (stop reason: ${response.stop_reason ?? 'unknown'}).`,
      ];
    }
    if (draft) {
      const result = draftProblems(draft, {
        level,
        candidates,
        existing,
        content,
        segmenter,
      });
      problems = result.problems;
      if (problems.length === 0 && result.check) {
        return {
          scenario: {
            _id: id,
            level,
            title: draft.title.trim(),
            theme: draft.theme.trim(),
            setup: draft.setup.trim(),
            grammarTargets: [...new Set(draft.grammarTargets)],
            targetWords: result.targetWords,
            names: [...new Set(draft.names.map((n) => n.trim()))].filter(
              Boolean,
            ),
            opening: draft.opening.trim(),
            verification: result.check,
            generation: {
              model: MODEL,
              promptVersion: PROMPT_VERSION,
              generatedAt: now().toISOString(),
              attempts: attempt,
              costUsd: Math.round(costUsd * 10000) / 10000,
            },
          },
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
    scenario: null,
    costUsd,
    attempts: maxAttempts,
    problems,
    outOfBudget: false,
  };
}
