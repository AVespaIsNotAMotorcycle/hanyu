// The parts of characters, collected across the characters a learner knows.

import type {
  CharacterComponent,
  CharacterStrokes,
  WordNote,
} from './content.js';
import type { CharacterContent } from './dataset.js';
import { parseCardKey, type CardSummary } from './queue.js';

/** POST /api/components/lookup; at most MAX_CHARACTER_LOOKUP IDs. */
export interface ComponentLookupRequest {
  ids: string[];
}

/**
 * How to write each component, for practice. Many are characters too, but
 * others (亻, 扌) are never a word's character.
 */
export interface ComponentsResponse {
  components: CharacterStrokes[];
}

/** Every part and part of a part that is written in the character. */
export function flattenComponents(
  components: readonly CharacterComponent[],
): CharacterComponent[] {
  return components
    .filter((c) => !c.outside)
    .flatMap((c) => [c, ...flattenComponents(c.parts ?? [])]);
}

/** The characters of started words, and of started handwriting cards. */
export function startedCharacters(
  summaries: ReadonlyMap<string, CardSummary>,
  words: ReadonlyMap<string, WordNote>,
): Set<string> {
  return new Set(
    [...summaries.keys()].flatMap((key) => {
      const card = parseCardKey(key);
      if (!card) return [];
      return card.noteType === 'character'
        ? [card.noteId]
        : (words.get(card.noteId)?.characters ?? []);
    }),
  );
}

export interface LearnedComponent extends Pick<
  CharacterComponent,
  'char' | 'pinyin' | 'definition' | 'parts'
> {
  /** The learner's characters it appears in, directly or inside a part. */
  characters: string[];
}

/** The components that appear in the given characters, by component. */
export function learnedComponents(
  characters: Iterable<Pick<CharacterContent, '_id' | 'components'>>,
): Map<string, LearnedComponent> {
  const found = new Map<string, LearnedComponent>();
  for (const { _id, components } of characters) {
    for (const part of flattenComponents(components ?? [])) {
      const { char, pinyin, definition, parts } = part;
      const known = found.get(char);
      if (!known) {
        found.set(char, {
          char,
          pinyin,
          definition,
          ...(parts && { parts }),
          characters: [_id],
        });
      } else if (!known.characters.includes(_id)) {
        known.characters.push(_id);
      }
    }
  }
  return found;
}

/** Fewest strokes first, then the ones in the most characters. */
export function byStrokeCount<
  T extends Pick<LearnedComponent, 'char' | 'characters'> & {
    strokes: readonly string[];
  },
>(components: readonly T[]): T[] {
  return [...components].sort(
    (a, b) =>
      a.strokes.length - b.strokes.length ||
      b.characters.length - a.characters.length ||
      (a.char < b.char ? -1 : 1),
  );
}
