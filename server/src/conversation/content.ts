// The word and grammar content that conversation tools read, held in memory:
// a few thousand small records, loaded once rather than queried per tool call.

import type {
  GrammarPoint,
  HskLevel,
  Segmenter,
  WordNote,
} from '@hanyu/shared';
import { createSegmenter } from '@hanyu/shared/segmenter';
import { GrammarPointModel, WordModel } from '../models/index.js';

export interface ContentIndex {
  words: readonly WordNote[];
  wordsById: ReadonlyMap<string, WordNote>;
  /** Words by simplified form (homographs share one), lowest level first. */
  wordsByForm: ReadonlyMap<string, readonly WordNote[]>;
  /** Each form's lowest level, for level checks. */
  wordLevels: ReadonlyMap<string, HskLevel>;
  grammar: readonly GrammarPoint[];
  grammarById: ReadonlyMap<string, GrammarPoint>;
  segmenter: Segmenter;
}

export function buildContentIndex(
  words: readonly WordNote[],
  grammar: readonly GrammarPoint[],
): ContentIndex {
  const sorted = [...words].sort(
    (a, b) => a.level - b.level || a.hskId - b.hskId,
  );
  const wordsByForm = new Map<string, WordNote[]>();
  const wordLevels = new Map<string, HskLevel>();
  for (const word of sorted) {
    const list = wordsByForm.get(word.simplified);
    if (list) list.push(word);
    else wordsByForm.set(word.simplified, [word]);
    if (!wordLevels.has(word.simplified)) {
      wordLevels.set(word.simplified, word.level);
    }
  }
  return {
    words: sorted,
    wordsById: new Map(sorted.map((w) => [w._id, w])),
    wordsByForm,
    wordLevels,
    grammar,
    grammarById: new Map(grammar.map((g) => [g._id, g])),
    segmenter: createSegmenter(wordLevels.keys()),
  };
}

export async function loadContentIndex(): Promise<ContentIndex> {
  const [words, grammar] = await Promise.all([
    WordModel.find().lean<WordNote[]>(),
    GrammarPointModel.find()
      .sort({ level: 1, order: 1 })
      .lean<GrammarPoint[]>(),
  ]);
  return buildContentIndex(words, grammar);
}

/** Loads the content once and serves it to every request. */
export function createContentCache() {
  let loading: Promise<ContentIndex> | null = null;
  return {
    get(): Promise<ContentIndex> {
      loading ??= loadContentIndex().catch((error: unknown) => {
        loading = null;
        throw error;
      });
      return loading;
    },
    /** Forget the loaded content (after a reseed, or between tests). */
    invalidate() {
      loading = null;
    },
  };
}
