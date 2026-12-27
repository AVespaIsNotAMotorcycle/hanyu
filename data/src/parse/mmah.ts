import {
  UNKNOWN_COMPONENT,
  type CharacterComponent,
  type CharacterDetails,
  type CharacterStrokes,
} from '@hanyu/shared';

interface RawDictionaryEntry {
  character: string;
  definition?: string;
  pinyin?: string[];
  radical?: string;
  decomposition?: string;
  etymology?: CharacterDetails['etymology'];
  /** Per stroke, the path to its part in the decomposition tree, or null. */
  matches?: (number[] | null)[];
}

interface RawGraphicsEntry {
  character: string;
  strokes: string[];
  medians: [number, number][][];
}

function* jsonLines<T>(text: string): Generator<T> {
  for (const line of text.split('\n'))
    if (line.trim()) yield JSON.parse(line) as T;
}

/**
 * Corrected component glosses: readings the dictionary gives without a tone
 * or wrongly, and strokes it describes as Korean kwukyel signs.
 */
const COMPONENT_FIXES: Record<
  string,
  Partial<Pick<CharacterComponent, 'pinyin' | 'definition'>>
> = {
  子: { pinyin: 'zǐ' },
  卜: { pinyin: 'bǔ' },
  了: { pinyin: 'liǎo' },
  罗: { pinyin: 'luó' },
  氺: { pinyin: 'shuǐ', definition: 'water' },
  丷: { pinyin: null, definition: null },
  乛: { pinyin: null, definition: null },
};

/** Ideographic description characters (⿰, ⿱, …), which give the layout. */
const LAYOUT = /[\u2ff0-\u2fff]/;

/**
 * The parts of a character, glossed. Nested layouts are flattened (学 is
 * ⿱⿱⺍冖子, so ⺍, 冖, 子), and unknown parts are left out.
 */
export function characterComponents(
  entry: Pick<RawDictionaryEntry, 'character' | 'decomposition' | 'etymology'>,
  dictionary: ReadonlyMap<string, RawDictionaryEntry>,
): CharacterComponent[] {
  const counts = new Map<string, number>();
  for (const char of entry.decomposition ?? '') {
    if (LAYOUT.test(char) || char === UNKNOWN_COMPONENT) continue;
    if (char === entry.character) continue;
    counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  const { semantic, phonetic } = entry.etymology ?? {};
  const outside = [semantic, phonetic].filter(
    (c): c is string => !!c && c !== entry.character && !counts.has(c),
  );
  return [...new Set([...counts.keys(), ...outside])].map((char) => {
    const known = dictionary.get(char);
    const count = counts.get(char);
    const role =
      char === semantic
        ? char === phonetic
          ? 'both'
          : 'meaning'
        : char === phonetic
          ? 'sound'
          : undefined;
    return {
      char,
      pinyin: known?.pinyin?.[0] ?? null,
      definition: known?.definition ?? null,
      ...COMPONENT_FIXES[char],
      ...(role && { role }),
      ...(count && count > 1 && { count }),
      ...(!count && { outside: true as const }),
    };
  });
}

type Layout = string | Layout[];

/** A decomposition as a tree: ⿱⿱⺍冖子 is [[⺍, 冖], 子]. */
function layoutTree(decomposition: string): Layout {
  const symbols = [...decomposition];
  const next = (): Layout => {
    const symbol = symbols.shift() ?? UNKNOWN_COMPONENT;
    if (!LAYOUT.test(symbol)) return symbol;
    // ⿲ and ⿳ take three parts, the rest two.
    const parts = symbol === '⿲' || symbol === '⿳' ? 3 : 2;
    return Array.from({ length: parts }, next);
  };
  return next();
}

/** Which of `components` each stroke belongs to, by index. */
export function strokeParts(
  { decomposition, matches }: RawDictionaryEntry,
  components: readonly CharacterComponent[],
): (number | null)[] {
  const tree = layoutTree(decomposition ?? '');
  return (matches ?? []).map((path) => {
    if (!path) return null;
    let node: Layout | undefined = tree;
    for (const i of path) node = Array.isArray(node) ? node[i] : undefined;
    const index = components.findIndex((c) => !c.outside && c.char === node);
    return index < 0 ? null : index;
  });
}

/** One entry has stray newlines around its phonetic component. */
function trimEtymology(
  etymology: CharacterDetails['etymology'] | undefined,
): CharacterDetails['etymology'] {
  if (!etymology) return null;
  return Object.fromEntries(
    Object.entries(etymology).map(([key, value]) => [key, value.trim()]),
  ) as unknown as CharacterDetails['etymology'];
}

/** Parses Make Me a Hanzi dictionary.txt for the requested characters. */
export function parseMmahDictionary(
  text: string,
  wanted: Set<string>,
): Map<string, CharacterDetails> {
  const result = new Map<string, CharacterDetails>();
  // Components are often not HSK characters themselves (扌, 隹), so their
  // glosses come from the whole dictionary.
  const dictionary = new Map<string, RawDictionaryEntry>();
  for (const e of jsonLines<RawDictionaryEntry>(text))
    dictionary.set(e.character, e);
  for (const e of dictionary.values()) {
    if (!wanted.has(e.character)) continue;
    const etymology = trimEtymology(e.etymology);
    const components = characterComponents({ ...e, etymology }, dictionary);
    result.set(e.character, {
      _id: e.character,
      definition: e.definition ?? null,
      radical: e.radical ?? null,
      decomposition:
        e.decomposition && e.decomposition !== UNKNOWN_COMPONENT
          ? e.decomposition
          : null,
      etymology,
      components,
      strokeParts: strokeParts(e, components),
    });
  }
  return result;
}

/** Parses Make Me a Hanzi graphics.txt for the requested characters. */
export function parseMmahGraphics(
  text: string,
  wanted: Set<string>,
): Map<string, CharacterStrokes> {
  const result = new Map<string, CharacterStrokes>();
  for (const e of jsonLines<RawGraphicsEntry>(text)) {
    if (!wanted.has(e.character)) continue;
    result.set(e.character, {
      _id: e.character,
      strokes: e.strokes,
      medians: e.medians,
    });
  }
  return result;
}
