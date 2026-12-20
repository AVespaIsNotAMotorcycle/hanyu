// The lesson report after a conversation: counts taken from the transcript,
// the words worth recommending (chosen here, so the analyst can only pick from
// real, unstarted words), and the analyst call that reads it all.

import {
  ANALYST_MODEL,
  ANALYST_PROMPT_VERSION,
  analyzeConversation,
  AnalystError,
  CORRECTION_CATEGORIES,
  tokenize,
  type AnalysisInput,
  type ConversationReport,
  type ConversationScenario,
  type Correction,
  type CorrectionStatus,
  type HskLevel,
  type JsonLlm,
  type ReportStats,
  type TurnRole,
  type TurnUsage,
  type WordNote,
  type WordRef,
} from '@hanyu/shared';
import type { Types } from 'mongoose';
import {
  ConversationModel,
  ConversationScenarioModel,
  LlmCallModel,
} from '../models/index.js';
import type { ContentIndex } from './content.js';
import type { LearnerState } from './learner.js';

/** The part of a stored turn a report reads. */
export interface ReportTurn {
  role: TurnRole;
  text: string;
  corrections: readonly Correction[];
  correctionStatus: CorrectionStatus | null;
}

/** Most words in the analyst's candidate list. */
export const MAX_WORD_CANDIDATES = 20;
/** Most unstarted words the report lists as ones the learner used. */
export const MAX_USED_UNSTARTED = 10;
/** Most conversations offered as the next one. */
export const MAX_NEXT_SCENARIOS = 8;

const HANZI = /\p{Script=Han}/gu;
const hanziCount = (text: string) => text.match(HANZI)?.length ?? 0;

export function wordRef(word: WordNote): WordRef {
  return {
    wordId: word._id,
    simplified: word.simplified,
    pinyin: word.pinyin,
    // Definitions are often several senses in one string.
    gloss: word.definitions
      .flatMap((d) => d.split(/;\s*/))
      .slice(0, 3)
      .join('; '),
    level: word.level,
  };
}

/** The HSK words in a text, each once (a homograph as its lowest-level entry), in order. */
export function wordsIn(
  text: string,
  scenario: Pick<ConversationScenario, 'names'>,
  content: ContentIndex,
): WordNote[] {
  const found = new Map<string, WordNote>();
  for (const paragraph of tokenize(text, {
    segmenter: content.segmenter,
    wordLevels: content.wordLevels,
    names: scenario.names,
  })) {
    for (const token of paragraph) {
      const entry = content.wordsByForm.get(token)?.[0];
      if (entry && !found.has(token)) found.set(token, entry);
    }
  }
  return [...found.values()];
}

/** Whether the learner has started any word with this form. */
function startedForm(
  word: WordNote,
  content: ContentIndex,
  learner: LearnerState,
): boolean {
  return (content.wordsByForm.get(word.simplified) ?? [word]).some((w) =>
    learner.wordCards.has(w._id),
  );
}

/** Counts from the transcript: how much the learner wrote, and how it went. */
export function reportStats(
  turns: readonly ReportTurn[],
  scenario: Pick<ConversationScenario, 'names'>,
  content: ContentIndex,
  learner: LearnerState,
): ReportStats {
  const byCategory = Object.fromEntries(
    CORRECTION_CATEGORIES.map((c) => [c, 0]),
  ) as ReportStats['mistakes']['byCategory'];
  const stats: ReportStats = {
    learnerMessages: 0,
    learnerCharacters: 0,
    partnerCharacters: 0,
    distinctWords: 0,
    ownWords: 0,
    cleanMessages: 0,
    mistakeMessages: 0,
    uncheckedMessages: 0,
    mistakes: { total: 0, major: 0, byCategory },
    usedUnstarted: [],
  };
  const partnerSaid = new Set<string>();
  const learnerSaid = new Map<string, WordNote>();
  for (const turn of turns) {
    const words = wordsIn(turn.text, scenario, content);
    if (turn.role === 'partner') {
      stats.partnerCharacters += hanziCount(turn.text);
      for (const w of words) partnerSaid.add(w.simplified);
      continue;
    }
    stats.learnerMessages++;
    stats.learnerCharacters += hanziCount(turn.text);
    for (const w of words) {
      if (learnerSaid.has(w.simplified)) continue;
      learnerSaid.set(w.simplified, w);
      if (!partnerSaid.has(w.simplified)) stats.ownWords++;
    }
    if (turn.correctionStatus !== 'checked') stats.uncheckedMessages++;
    else if (turn.corrections.length === 0) stats.cleanMessages++;
    else stats.mistakeMessages++;
    for (const c of turn.corrections) {
      stats.mistakes.total++;
      if (c.severity === 'major') stats.mistakes.major++;
      byCategory[c.category]++;
    }
  }
  stats.distinctWords = learnerSaid.size;
  stats.usedUnstarted = [...learnerSaid.values()]
    .filter((w) => !startedForm(w, content, learner))
    .slice(0, MAX_USED_UNSTARTED)
    .map(wordRef);
  return stats;
}

/**
 * Words the analyst may recommend: unstarted, not already waiting among the
 * added words, and not far above the learner's level. In order of how much
 * this conversation showed they were needed: words in the corrections'
 * fixes, the scenario's own words, words the learner reached for, then words
 * the partner used.
 */
export function wordCandidates(
  turns: readonly ReportTurn[],
  scenario: Pick<ConversationScenario, 'level' | 'names' | 'targetWords'>,
  content: ContentIndex,
  learner: LearnerState,
): WordRef[] {
  const ceiling = Math.max(scenario.level, ...learner.levels) + 1;
  const picked = new Map<string, WordNote>();
  const consider = (word: WordNote | undefined) => {
    if (
      !word ||
      picked.has(word._id) ||
      word.level > ceiling ||
      learner.addedWords.includes(word._id) ||
      startedForm(word, content, learner)
    ) {
      return;
    }
    picked.set(word._id, word);
  };
  const learnerTurns = turns.filter((t) => t.role === 'learner');
  for (const turn of learnerTurns) {
    for (const c of turn.corrections) {
      for (const w of wordsIn(c.suggestion, scenario, content)) consider(w);
    }
  }
  for (const id of scenario.targetWords) consider(content.wordsById.get(id));
  for (const turn of learnerTurns) {
    for (const w of wordsIn(turn.text, scenario, content)) consider(w);
  }
  for (const turn of turns.filter((t) => t.role === 'partner')) {
    for (const w of wordsIn(turn.text, scenario, content)) consider(w);
  }
  return [...picked.values()].slice(0, MAX_WORD_CANDIDATES).map(wordRef);
}

/**
 * Conversations the learner could do next: those at this level or one above,
 * other than this one, ones they haven't had before first.
 */
export async function nextScenarioChoices(
  userId: Types.ObjectId,
  scenario: Pick<ConversationScenario, '_id' | 'level'>,
): Promise<AnalysisInput['scenarios']> {
  const [scenarios, had] = await Promise.all([
    ConversationScenarioModel.find(
      { _id: { $ne: scenario._id }, level: { $lte: scenario.level + 1 } },
      { title: 1, level: 1, theme: 1 },
    )
      .sort({ level: 1, _id: 1 })
      .lean<{ _id: string; title: string; level: HskLevel; theme: string }[]>(),
    ConversationModel.distinct('scenarioId', { userId }),
  ]);
  const hadSet = new Set(had);
  return [
    ...scenarios.filter((s) => !hadSet.has(s._id)),
    ...scenarios.filter((s) => hadSet.has(s._id)),
  ]
    .slice(0, MAX_NEXT_SCENARIOS)
    .map((s) => ({
      id: s._id,
      title: s.title,
      level: s.level,
      theme: s.theme,
    }));
}

export interface AnalystRequest {
  llm: JsonLlm;
  userId: Types.ObjectId;
  conversationId: Types.ObjectId;
  scenario: ConversationScenario;
  /** The whole conversation, in order. */
  turns: readonly ReportTurn[];
  content: ContentIndex;
  learner: LearnerState;
}

/**
 * Writes the lesson for a finished conversation. Logged in `llmcalls` before
 * and after, like every conversation call. Throws if the analyst fails.
 */
export async function runAnalyst({
  llm,
  userId,
  conversationId,
  scenario,
  turns,
  content,
  learner,
}: AnalystRequest): Promise<ConversationReport> {
  const call = await LlmCallModel.create({
    userId,
    conversationId,
    role: 'analyst',
    model: ANALYST_MODEL,
    promptVersion: ANALYST_PROMPT_VERSION,
    status: 'pending',
  });
  const started = Date.now();
  try {
    const stats = reportStats(turns, scenario, content, learner);
    const out = await analyzeConversation(
      {
        level: scenario.level,
        title: scenario.title,
        theme: scenario.theme,
        transcript: turns.map((t) => ({
          role: t.role,
          text: t.text,
          corrections: t.corrections,
          checked: t.correctionStatus === 'checked',
        })),
        grammarTargets: scenario.grammarTargets.flatMap((id) => {
          const point = content.grammarById.get(id);
          return point ? [{ id, title: point.title }] : [];
        }),
        wordCandidates: wordCandidates(turns, scenario, content, learner),
        scenarios: await nextScenarioChoices(userId, scenario),
      },
      llm,
    );
    const usage: TurnUsage = {
      model: out.model,
      calls: 1,
      inputTokens: out.usage.input_tokens,
      outputTokens: out.usage.output_tokens,
      cacheReadTokens: out.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: out.usage.cache_creation_input_tokens ?? 0,
      costUsd: out.costUsd,
      latencyMs: Date.now() - started,
      ttftMs: null,
    };
    call.set({ status: 'ok', usage, costUsd: out.costUsd });
    await call.save();
    return {
      generatedAt: new Date().toISOString(),
      model: out.model,
      promptVersion: out.promptVersion,
      stats,
      ...out.analysis,
    };
  } catch (error) {
    call.set({
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      costUsd: error instanceof AnalystError ? error.costUsd : 0,
    });
    await call.save().catch(() => {});
    throw error;
  }
}
