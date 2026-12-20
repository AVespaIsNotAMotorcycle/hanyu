// The tools the conversation partner calls: they read the learner's own
// vocabulary, the app's grammar points, and the mistakes they've made, so the
// partner writes for this learner rather than for a level in general. Each
// tool is a plain function over in-memory content and learner state (see
// content.ts and learner.ts), so they test without a database or a model.

import {
  checkLevel,
  closeObjects,
  isHanziToken,
  MIN_LEVEL_SHARE,
  tokenize,
  type ChatTool,
  type ConversationScenario,
  type GrammarPoint,
  type HskLevel,
  type WordNote,
} from '@hanyu/shared';
import type { ContentIndex } from './content.js';
import type { LearnerState } from './learner.js';

export interface ToolContext {
  content: ContentIndex;
  learner: LearnerState;
  scenario: Pick<ConversationScenario, 'level' | 'grammarTargets' | 'names'>;
}

export interface ToolResult {
  /** What goes back to the model, as JSON text. */
  content: string;
  isError: boolean;
  /** One line for the learner's UI ("Looked up 3 words"). */
  summary: string;
}

/** The model sent input the tool can't use; it's told so and can retry. */
class ToolInputError extends Error {}

const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 100;
const MAX_LOOKUPS = 10;
const MAX_ERRORS = 30;
const MAX_TEXT_LENGTH = 1000;

// --- Definitions ----------------------------------------------------------------

export const CONVERSATION_TOOLS: ChatTool[] = (
  [
    {
      name: 'get_known_vocabulary',
      description:
        'List words from the learner’s own vocabulary. scope "learned" returns the words they have started studying (those they struggle with first: leeches, then ones still being learned); scope "next" returns words they are about to learn, which you may use sparingly and gloss. Optionally filter by a keyword matched against the word, pinyin and English meaning (e.g. "food"). Call this before choosing the words for a reply.',
      input_schema: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['learned', 'next'] },
          query: {
            type: 'string',
            description: 'Keyword to match, e.g. "drink" or "买".',
          },
          limit: {
            type: 'integer',
            description: `How many words, up to ${MAX_LIMIT} (default ${DEFAULT_LIMIT}).`,
          },
        },
        required: ['scope'],
      },
    },
    {
      name: 'lookup_word',
      description:
        'Look up Chinese words you are thinking of using. For each: its pinyin, meanings and HSK level, and whether the learner has started it ("started"), is about to ("upcoming"), or it is above their level ("above-level") or outside the HSK lists ("not-hsk", with the HSK words it breaks into).',
      input_schema: {
        type: 'object',
        properties: {
          words: {
            type: 'array',
            items: { type: 'string' },
            description: `Up to ${MAX_LOOKUPS} words, in simplified characters.`,
          },
        },
        required: ['words'],
      },
    },
    {
      name: 'get_grammar_point',
      description:
        'Get one grammar point (by id, e.g. "g1-004") with its English explanation. The scenario’s target grammar points are listed in your instructions.',
      input_schema: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
    {
      name: 'find_grammar_points',
      description:
        'Search the grammar points the app teaches, by a keyword matched against the English title and explanation and the Chinese terms (e.g. "comparison" or "把"). Without a level, searches up to the scenario’s level. Points targeted by this scenario come first.',
      input_schema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          level: { type: 'integer', description: 'Only this HSK level (1–7).' },
          limit: { type: 'integer' },
        },
        required: [],
      },
    },
    {
      name: 'get_learner_errors',
      description:
        'The learner’s recent mistakes in Chinese they wrote (translation exercises and earlier conversations), newest first. Use them to steer the conversation toward patterns they need practice with, without calling attention to the mistakes.',
      input_schema: {
        type: 'object',
        properties: {
          limit: {
            type: 'integer',
            description: `Up to ${MAX_ERRORS} (default 10).`,
          },
        },
        required: [],
      },
    },
    {
      name: 'check_level',
      description:
        'Check a draft of your reply against what this learner knows. Returns the share of its words at or below the scenario’s HSK level and the share the learner has started, with the words that fall outside each. Rewrite the draft if the learned share is low or if it contains words you cannot gloss.',
      input_schema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
    },
  ] satisfies Omit<ChatTool, 'strict'>[]
).map((tool) => ({
  ...tool,
  input_schema: closeObjects(tool.input_schema),
  strict: true,
}));

// --- Input validation -----------------------------------------------------------

function asObject(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ToolInputError('The input must be an object.');
  }
  return input as Record<string, unknown>;
}

function optionalString(input: Record<string, unknown>, key: string) {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new ToolInputError(`${key} must be a string.`);
  }
  return value.trim() || undefined;
}

function requiredString(
  input: Record<string, unknown>,
  key: string,
  maxLength = MAX_TEXT_LENGTH,
) {
  const value = optionalString(input, key);
  if (!value) throw new ToolInputError(`${key} is required.`);
  if (value.length > maxLength) {
    throw new ToolInputError(`${key} is longer than ${maxLength} characters.`);
  }
  return value;
}

function optionalInteger(
  input: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
) {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (!Number.isInteger(value) || (value as number) < min) {
    throw new ToolInputError(`${key} must be a whole number from ${min}.`);
  }
  return Math.min(value as number, max);
}

// --- Words ----------------------------------------------------------------------

type WordStatus = 'started' | 'upcoming' | 'above-level';
const STATUS_RANK: Record<WordStatus, number> = {
  started: 0,
  upcoming: 1,
  'above-level': 2,
};

function wordStatus(word: WordNote, { learner }: ToolContext): WordStatus {
  if (learner.wordCards.has(word._id)) return 'started';
  if (
    learner.addedWords.includes(word._id) ||
    learner.levels.includes(word.level)
  ) {
    return 'upcoming';
  }
  return 'above-level';
}

function bestStatus(words: readonly WordNote[], ctx: ToolContext): WordStatus {
  return words
    .map((w) => wordStatus(w, ctx))
    .reduce((best, s) => (STATUS_RANK[s] < STATUS_RANK[best] ? s : best));
}

function describe(word: WordNote) {
  return {
    word: word.simplified,
    pinyin: word.pinyin,
    meaning: word.definitions.slice(0, 3).join('; '),
    level: word.level,
    partsOfSpeech: word.partsOfSpeech,
  };
}

function matchesQuery(word: WordNote, query: string | undefined) {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    word.simplified.includes(query) ||
    word.pinyin.toLowerCase().includes(q) ||
    word.definitions.some((d) => d.toLowerCase().includes(q))
  );
}

type VocabularyState = 'leech' | 'learning' | 'known';
const STATE_RANK: Record<VocabularyState, number> = {
  leech: 0,
  learning: 1,
  known: 2,
};

function getKnownVocabulary(ctx: ToolContext, input: Record<string, unknown>) {
  const scope = input.scope;
  if (scope !== 'learned' && scope !== 'next') {
    throw new ToolInputError('scope must be "learned" or "next".');
  }
  const query = optionalString(input, 'query');
  const limit = optionalInteger(input, 'limit', 1, MAX_LIMIT) ?? DEFAULT_LIMIT;
  const { content, learner } = ctx;

  if (scope === 'learned') {
    const learned = [...learner.wordCards]
      .flatMap(([id, card]) => {
        const word = content.wordsById.get(id);
        if (!word || !matchesQuery(word, query)) return [];
        const state: VocabularyState = card.leech
          ? 'leech'
          : card.schedule.phase === 'learning' ||
              card.schedule.phase === 'relearning'
            ? 'learning'
            : 'known';
        return [{ word, state }];
      })
      .sort(
        (a, b) =>
          STATE_RANK[a.state] - STATE_RANK[b.state] ||
          a.word.level - b.word.level ||
          a.word.levelOrder - b.word.levelOrder,
      );
    return {
      result: {
        scope,
        total: learned.length,
        words: learned
          .slice(0, limit)
          .map(({ word, state }) => ({ ...describe(word), state })),
      },
      summary: `${learned.length} learned word${learned.length === 1 ? '' : 's'}${query ? ` matching “${query}”` : ''}`,
    };
  }

  // Added words first (oldest first), then the enabled levels' unstarted words
  // in the order the learner will meet them.
  const added = learner.addedWords.flatMap((id) => {
    const word = content.wordsById.get(id);
    return word && !learner.wordCards.has(id) ? [word] : [];
  });
  const addedIds = new Set(added.map((w) => w._id));
  const upcoming = [
    ...added,
    ...content.words
      .filter(
        (w) =>
          learner.levels.includes(w.level) &&
          !learner.wordCards.has(w._id) &&
          !addedIds.has(w._id),
      )
      .sort((a, b) => a.level - b.level || a.levelOrder - b.levelOrder),
  ].filter((w) => matchesQuery(w, query));
  return {
    result: {
      scope,
      total: upcoming.length,
      words: upcoming.slice(0, limit).map(describe),
    },
    summary: `${Math.min(limit, upcoming.length)} upcoming word${upcoming.length === 1 ? '' : 's'}${query ? ` matching “${query}”` : ''}`,
  };
}

function lookupWord(ctx: ToolContext, input: Record<string, unknown>) {
  const forms = input.words;
  if (
    !Array.isArray(forms) ||
    forms.length === 0 ||
    !forms.every((f) => typeof f === 'string' && f.trim())
  ) {
    throw new ToolInputError('words must be a list of Chinese words.');
  }
  if (forms.length > MAX_LOOKUPS) {
    throw new ToolInputError(`Look up at most ${MAX_LOOKUPS} words at a time.`);
  }
  const { content } = ctx;
  const results = (forms as string[]).map((raw) => {
    const form = raw.trim();
    const entries = content.wordsByForm.get(form);
    if (entries) {
      return {
        word: form,
        status: bestStatus(entries, ctx),
        entries: entries.map(describe),
      };
    }
    // Not an HSK word: the HSK words it breaks into, if any.
    const parts = [
      ...new Set(
        (
          tokenize(form, {
            segmenter: content.segmenter,
            wordLevels: content.wordLevels,
          })[0] ?? []
        ).filter(isHanziToken),
      ),
    ].map((part) => {
      const known = content.wordsByForm.get(part);
      return known
        ? { word: part, status: bestStatus(known, ctx), level: known[0]!.level }
        : { word: part, status: 'not-hsk' as const };
    });
    return { word: form, status: 'not-hsk' as const, parts };
  });
  return {
    result: { results },
    summary: `Looked up ${results.map((r) => r.word).join('、')}`,
  };
}

// --- Grammar --------------------------------------------------------------------

function chineseTerms(point: GrammarPoint) {
  return [point.name, point.item, point.content].filter(Boolean).join(' · ');
}

function getGrammarPoint(ctx: ToolContext, input: Record<string, unknown>) {
  const id = requiredString(input, 'id', 20);
  const point = ctx.content.grammarById.get(id);
  if (!point) throw new ToolInputError(`No grammar point has the id ${id}.`);
  return {
    result: {
      id: point._id,
      level: point.level,
      title: point.title,
      chinese: chineseTerms(point),
      explanation: point.explanation,
      target: ctx.scenario.grammarTargets.includes(point._id),
    },
    summary: `Read the grammar point “${point.title}”`,
  };
}

function findGrammarPoints(ctx: ToolContext, input: Record<string, unknown>) {
  const query = optionalString(input, 'query')?.toLowerCase();
  const level = optionalInteger(input, 'level', 1, 7);
  const limit = optionalInteger(input, 'limit', 1, MAX_LIMIT) ?? 20;
  const targets = new Set(ctx.scenario.grammarTargets);
  const matches = ctx.content.grammar
    .filter((p) => (level ? p.level === level : p.level <= ctx.scenario.level))
    .filter(
      (p) =>
        !query ||
        p.title.toLowerCase().includes(query) ||
        p.explanation.toLowerCase().includes(query) ||
        chineseTerms(p).includes(query),
    )
    .map((p) => ({
      id: p._id,
      level: p.level,
      title: p.title,
      chinese: chineseTerms(p),
      target: targets.has(p._id),
    }))
    .sort((a, b) => Number(b.target) - Number(a.target));
  return {
    result: { total: matches.length, points: matches.slice(0, limit) },
    summary: `${matches.length} grammar point${matches.length === 1 ? '' : 's'}${query ? ` matching “${query}”` : ''}`,
  };
}

// --- Mistakes and level ---------------------------------------------------------

function getLearnerErrors(ctx: ToolContext, input: Record<string, unknown>) {
  const limit = optionalInteger(input, 'limit', 1, MAX_ERRORS) ?? 10;
  const { errors } = ctx.learner;
  return {
    result: {
      total: errors.length,
      errors: errors.slice(0, limit).map((e) => ({
        source: e.source,
        category: e.category,
        severity: e.severity,
        wrote: e.span,
        explanation: e.explanation,
        suggestion: e.suggestion,
        date: e.at.toISOString().slice(0, 10),
      })),
    },
    summary: `${Math.min(limit, errors.length)} recent mistake${errors.length === 1 ? '' : 's'}`,
  };
}

function checkReplyLevel(ctx: ToolContext, input: Record<string, unknown>) {
  const text = requiredString(input, 'text');
  const { content, learner, scenario } = ctx;
  const names = scenario.names;
  const byLevel = checkLevel(text, scenario.level, {
    segmenter: content.segmenter,
    wordLevels: content.wordLevels,
    names,
  });
  // The words the learner has started count as level 1, so the check is
  // against their own vocabulary rather than the level's.
  const started = new Map<string, HskLevel>();
  for (const id of learner.wordCards.keys()) {
    const word = content.wordsById.get(id);
    if (word) started.set(word.simplified, 1);
  }
  const byLearner = checkLevel(text, 1, {
    segmenter: content.segmenter,
    wordLevels: started,
    names,
  });
  return {
    result: {
      levelShare: round(byLevel.share),
      aboveLevel: byLevel.offLevel,
      learnedShare: round(byLearner.share),
      notYetLearned: byLearner.offLevel,
      target: MIN_LEVEL_SHARE,
    },
    summary: `Checked a draft: ${Math.round(byLearner.share * 100)}% learned words`,
  };
}

const round = (share: number) => Math.round(share * 100) / 100;

// --- Dispatch -------------------------------------------------------------------

const RUNNERS: Record<
  string,
  (
    ctx: ToolContext,
    input: Record<string, unknown>,
  ) => { result: unknown; summary: string }
> = {
  get_known_vocabulary: getKnownVocabulary,
  lookup_word: lookupWord,
  get_grammar_point: getGrammarPoint,
  find_grammar_points: findGrammarPoints,
  get_learner_errors: getLearnerErrors,
  check_level: checkReplyLevel,
};

/**
 * Runs one tool call. Input the tool can't use comes back as an error result
 * for the model to correct; anything else is a bug and throws.
 */
export function runTool(
  ctx: ToolContext,
  name: string,
  input: unknown,
): ToolResult {
  const run = RUNNERS[name];
  if (!run) {
    return {
      content: JSON.stringify({ error: `There is no tool named ${name}.` }),
      isError: true,
      summary: `Tried an unknown tool, ${name}`,
    };
  }
  try {
    const { result, summary } = run(ctx, asObject(input));
    return { content: JSON.stringify(result), isError: false, summary };
  } catch (error) {
    if (!(error instanceof ToolInputError)) throw error;
    return {
      content: JSON.stringify({ error: error.message }),
      isError: true,
      summary: `${name} rejected its input`,
    };
  }
}
