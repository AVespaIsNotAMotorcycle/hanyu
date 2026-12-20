// The jieba segmenter. It's a separate entry point (`@hanyu/shared/segmenter`),
// not part of the main one, so the client bundle never pulls in jieba.

import { Jieba } from '@node-rs/jieba';
import { dict } from '@node-rs/jieba/dict.js';
import type { Segmenter } from './level.js';

export type { Segmenter };
export { isHanziToken } from './passages.js';

/**
 * Creates a jieba segmenter. Extra words (e.g. the HSK vocabulary) that are
 * missing from jieba's dictionary are added, so they come back as single
 * tokens; words jieba already knows keep their frequencies.
 */
export function createSegmenter(extraWords: Iterable<string> = []): Segmenter {
  const jieba = Jieba.withDict(dict);
  const known = new Set(
    new TextDecoder()
      .decode(dict)
      .split('\n')
      .map((line) => line.split(' ', 1)[0]),
  );
  const missing = [...new Set(extraWords)].filter((w) => !known.has(w));
  if (missing.length) {
    // jieba's suggested frequency for user-dictionary words.
    jieba.loadDict(
      new TextEncoder().encode(missing.map((w) => `${w} 3`).join('\n')),
    );
  }
  for (const word of missing) known.add(word);
  return {
    segment: (text) => jieba.cut(text, true).filter((t) => t.trim() !== ''),
    cut: (text) => jieba.cut(text, true),
    has: (word) => known.has(word),
  };
}
