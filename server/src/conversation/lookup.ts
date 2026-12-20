import {
  tokenize,
  type ConversationScenario,
  type TurnLookup,
  type WordNote,
} from '@hanyu/shared';
import type { ContentIndex } from './content.js';

/**
 * What tap-to-look-up needs for a partner message: its text cut into words
 * (the segmenter only runs on the server) and the HSK entries for those
 * words, every homograph included. Derived from the text, never stored.
 */
export function lookupFor(
  text: string,
  scenario: Pick<ConversationScenario, 'names'>,
  content: ContentIndex,
): TurnLookup {
  const paragraphs = tokenize(text, {
    segmenter: content.segmenter,
    wordLevels: content.wordLevels,
    names: scenario.names,
  });
  const tokens = paragraphs.flatMap((paragraph, i) =>
    i === 0 ? paragraph : ['\n', ...paragraph],
  );
  const words = new Map<string, WordNote>();
  for (const token of tokens) {
    for (const word of content.wordsByForm.get(token) ?? []) {
      words.set(word._id, word);
    }
  }
  return {
    tokens,
    words: [...words.values()],
    names: scenario.names.filter((name) => tokens.includes(name)),
  };
}
