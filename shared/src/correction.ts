// The conversation corrector: a separate model call that reads one learner
// message and reports its mistakes, so the partner can stay in the
// conversation instead of correcting. The prompt, reply schema, and checks
// on what comes back live here; the server runs it at request time (in
// parallel with the partner's reply) and the data pipeline's eval runs it
// offline.

import type { HskLevel } from './content.js';
import type { Correction, CorrectionCategory } from './conversation.js';
import { findSpan } from './grading.js';
import {
  closeObjects,
  costOf,
  HAIKU,
  replyJson,
  type JsonLlm,
  type LlmUsage,
} from './llm.js';

export const CORRECTOR_MODEL = HAIKU;
/**
 * Bump when the corrector's prompt, schema, or model changes, then run
 * `npm run conversations:eval-corrector` (a test fails until results exist
 * for the version).
 */
export const CORRECTOR_PROMPT_VERSION = '2';

export const CORRECTION_CATEGORIES: readonly CorrectionCategory[] = [
  'grammar',
  'word-choice',
  'characters',
  'naturalness',
];
/** Most corrections shown for one message. */
export const MAX_CORRECTIONS = 5;

const SYSTEM = `You review Chinese messages written by adult learners of Mandarin (HSK levels 1–6) in a practice chat. You get the partner's last message for context, the learner's message, and the learner's HSK level. Find the mistakes in the learner's Chinese so they can learn from them.

Categories:
- grammar: word order (time and place words go before the verb), measure words, aspect (了, 过, 着, 在), negation (不 vs 没), 的/得/地, comparisons (比), questions (a question word doesn't take 吗), and missing or extra words that make the sentence ungrammatical.
- word-choice: a word that means something other than what the learner intended in this context (买 for 卖, 借 for 还), or a word used in a way it can't be.
- characters: a wrong or non-existent character, or the wrong character for the word (a homophone or look-alike). In a message written in pinyin, only a wrong tone belongs here (see below).
- naturalness: grammatical, but no native speaker would put it that way.

Rules:
- Report only real mistakes. If the message is correct and natural, return an empty list. Never invent problems, and don't list style preferences or other ways to say the same thing.
- Pinyin is welcome. Learners without a Chinese keyboard write in pinyin instead of characters, with tone marks (wǒ bù xiǎng), tone numbers (wo3 bu4 xiang3), or no tones at all (wo bu xiang), and may mix pinyin with characters. That is never a mistake: don't flag it, don't suggest writing characters, and don't comment on spacing or capitalization in it. Read the pinyin as the words it spells and judge those words exactly as you would the characters (grammar, word-choice, naturalness). Leaving tones off is fine, but a tone that is written and wrong for the word (cha1 for 茶 chá) is a mistake: report it under characters and give the right tone, unless the wrong tone makes them say a different common word (mài, sell, for mǎi, buy), which is word-choice. Quote the span exactly as the learner wrote it, in pinyin. For a pinyin message, write each suggestion in characters with its pinyin in parentheses, such as 我不想喝 (wǒ bù xiǎng hē).
- Ignore punctuation and spacing, and accept simplified and traditional characters alike. Short fragments are fine when they answer the partner naturally (茶 in answer to "what would you like to drink?").
- Judge the learner's Chinese only, not what they chose to say. Words above their level aren't mistakes.
- List each mistake once, under the category it fits best. Mark it "major" if the sentence is ungrammatical, changes meaning, or would confuse a listener, and "minor" for small slips and naturalness.
- span: quote the smallest stretch of the learner's message that contains the mistake, exactly, character for character. For something missing (an omitted 的 or 了), quote the neighboring words where it belongs.
- explanation: one or two short sentences in English, for the learner: what is wrong, and the rule.
- suggestion: the corrected Chinese for the span (what should replace it), using words at or below the learner's level where possible.
- grammarPoint: if the mistake is about one of the listed grammar points, its id; otherwise an empty string.
- At most ${MAX_CORRECTIONS} mistakes: the ones most worth fixing.

Reply with one JSON object in the required format.`;

const SCHEMA = closeObjects({
  type: 'object',
  required: ['corrections'],
  properties: {
    corrections: {
      type: 'array',
      items: {
        type: 'object',
        required: [
          'category',
          'severity',
          'span',
          'explanation',
          'suggestion',
          'grammarPoint',
        ],
        properties: {
          category: { type: 'string', enum: [...CORRECTION_CATEGORIES] },
          severity: { type: 'string', enum: ['major', 'minor'] },
          span: { type: 'string' },
          explanation: { type: 'string' },
          suggestion: { type: 'string' },
          grammarPoint: { type: 'string' },
        },
      },
    },
  },
});

export interface CorrectionInput {
  /** The learner's message. */
  message: string;
  /** What the partner said last, for context; null if nothing. */
  partnerMessage: string | null;
  level: HskLevel;
  /** The grammar points the conversation is about, for tagging mistakes. */
  grammarPoints: readonly { id: string; title: string }[];
}

export function correctorPrompt({
  message,
  partnerMessage,
  level,
  grammarPoints,
}: CorrectionInput) {
  const points = grammarPoints.length
    ? grammarPoints.map((p) => `${p.id} ${p.title}`).join('\n')
    : '(none)';
  return `Learner's level: HSK ${level}\n\nGrammar points in this conversation:\n${points}\n\nPartner's last message:\n${partnerMessage ?? '(none)'}\n\nLearner's message:\n${message}`;
}

interface CorrectorReply {
  corrections: {
    category: CorrectionCategory;
    severity: 'major' | 'minor';
    span: string;
    explanation: string;
    suggestion: string;
    grammarPoint: string;
  }[];
}

/**
 * Checks and normalizes a reply: a correction must quote the message (so it
 * can be shown in place), say what's wrong, and change something. Returns the
 * usable ones in message order, and how many were dropped.
 */
export function parseCorrectorReply(
  reply: CorrectorReply,
  input: Pick<CorrectionInput, 'message' | 'grammarPoints'>,
): { corrections: Correction[]; dropped: number } {
  const ids = new Set(input.grammarPoints.map((p) => p.id));
  const seen = new Set<string>();
  const kept: Correction[] = [];
  const listed = reply.corrections ?? [];
  for (const c of listed) {
    const span = c.span ?? '';
    const start = findSpan(input.message, span);
    const explanation = (c.explanation ?? '').trim();
    const suggestion = (c.suggestion ?? '').trim();
    if (
      start === null ||
      !explanation ||
      suggestion === span.trim() ||
      seen.has(span)
    ) {
      continue;
    }
    seen.add(span);
    kept.push({
      category: CORRECTION_CATEGORIES.includes(c.category)
        ? c.category
        : 'grammar',
      severity: c.severity === 'major' ? 'major' : 'minor',
      span,
      start,
      explanation,
      suggestion,
      grammarPoint: ids.has(c.grammarPoint) ? c.grammarPoint : null,
    });
  }
  const corrections = kept
    .sort((a, b) => a.start! - b.start!)
    .slice(0, MAX_CORRECTIONS);
  return { corrections, dropped: listed.length - corrections.length };
}

export interface CorrectionOutput {
  corrections: Correction[];
  /** Mistakes the model listed that failed the checks (or were over the limit). */
  dropped: number;
  model: string;
  promptVersion: string;
  usage: LlmUsage;
  costUsd: number;
}

/** Thrown when the corrector's reply can't be used; carries what the call cost. */
export class CorrectorError extends Error {
  constructor(
    message: string,
    readonly costUsd: number,
  ) {
    super(message);
  }
}

/** Finds the mistakes in one learner message. Throws CorrectorError for an unusable reply. */
export async function correctMessage(
  input: CorrectionInput,
  llm: JsonLlm,
  model: string = CORRECTOR_MODEL,
): Promise<CorrectionOutput> {
  const reply = await llm.create({
    model,
    max_tokens: 1500,
    system: SYSTEM,
    output_config: {
      format: { type: 'json_schema', schema: SCHEMA },
      effort: 'low',
    },
    messages: [{ role: 'user', content: correctorPrompt(input) }],
  });
  const costUsd = costOf(reply.usage, model);
  try {
    return {
      ...parseCorrectorReply(replyJson<CorrectorReply>(reply), input),
      model,
      promptVersion: CORRECTOR_PROMPT_VERSION,
      usage: reply.usage,
      costUsd,
    };
  } catch (err) {
    throw new CorrectorError(
      err instanceof Error ? err.message : String(err),
      costUsd,
    );
  }
}
