// Turning typed pinyin into characters, for learners whose keyboard has no
// Chinese input method: read the pinyin before the caret (tone marks, tone
// numbers, or no tones) and offer the HSK words it could spell, like an input
// method's candidate bar. Pure functions over word entries, so the client
// can run them without the server.

import type { HskLevel, WordNote } from './content.js';
import {
  displayPinyin,
  isPinyinSyllable,
  readingUnits,
} from './pinyinAnswer.js';

/** One syllable as typed, with where it sits in the text. */
export interface TypedSyllable {
  /** Toneless letters, ü spelled as ü. */
  letters: string;
  /** The tone the learner gave (5 is neutral), or null if they left it off. */
  tone: number | null;
  /** UTF-16 offsets of the typed text, end exclusive. */
  start: number;
  end: number;
}

/** The pinyin being typed just before the caret. */
export interface Composition {
  start: number;
  end: number;
  syllables: TypedSyllable[];
}

interface Piece {
  letter: string;
  mark: number | null;
  /** A tone number typed right after the letter. */
  digit: number | null;
  start: number;
  end: number;
}

const COMBINING_TONES: Record<string, number> = {
  '̄': 1,
  '́': 2,
  '̌': 3,
  '̀': 4,
};
const DIAERESIS = '̈';

/** Splits one run of typed pinyin (no spaces) into pieces, one per letter. */
function pieces(text: string, from: number, to: number): Piece[] | null {
  const out: Piece[] = [];
  for (let i = from; i < to; i++) {
    const char = text[i]!;
    const last = out.at(-1);
    if (/[0-5]/.test(char)) {
      if (!last || last.digit !== null) return null;
      last.digit = char === '0' ? 5 : Number(char);
      last.end = i + 1;
      continue;
    }
    if (char === ':' && last?.letter === 'u') {
      last.letter = 'ü';
      last.end = i + 1;
      continue;
    }
    const decomposed = char.normalize('NFD');
    const base = decomposed[0]!.toLowerCase();
    if (/[̀-ͯ]/.test(char)) {
      // A combining mark typed on its own, after its letter.
      if (!last) return null;
      if (char === DIAERESIS && last.letter === 'u') last.letter = 'ü';
      else if (COMBINING_TONES[char]) last.mark = COMBINING_TONES[char]!;
      else return null;
      last.end = i + 1;
      continue;
    }
    if (!/^[a-z]$/.test(base)) return null;
    let letter = base === 'v' ? 'ü' : base;
    let mark: number | null = null;
    for (const extra of decomposed.slice(1)) {
      if (extra === DIAERESIS && letter === 'u') letter = 'ü';
      else if (COMBINING_TONES[extra]) mark = COMBINING_TONES[extra]!;
    }
    out.push({ letter, mark, digit: null, start: i, end: i + 1 });
  }
  return out;
}

/**
 * Reads a run of typed pinyin (`wo3xiang3`, `wǒxiǎng`, `woxiang`) as
 * syllables: a tone number ends a syllable, and otherwise the fewest valid
 * syllables win (xian is one, not xi an). Null if it isn't pinyin.
 */
export function typedSyllables(
  text: string,
  from = 0,
  to = text.length,
): TypedSyllable[] | null {
  const parts = pieces(text, from, to);
  if (!parts || parts.length === 0) return null;
  const n = parts.length;
  const best: (TypedSyllable[] | null)[] = Array.from(
    { length: n + 1 },
    () => null,
  );
  best[0] = [];
  for (let end = 1; end <= n; end++) {
    for (let start = end - 1; start >= 0; start--) {
      // A tone number ends its syllable, so none may run across one.
      if (start < end - 1 && parts[start]!.digit !== null) break;
      const before = best[start];
      if (!before) continue;
      const letters = parts
        .slice(start, end)
        .map((p) => p.letter)
        .join('');
      if (!isPinyinSyllable(letters)) continue;
      const span = parts.slice(start, end);
      const tone =
        span.at(-1)!.digit ?? span.find((p) => p.mark !== null)?.mark ?? null;
      const candidate = [
        ...before,
        { letters, tone, start: span[0]!.start, end: span.at(-1)!.end },
      ];
      if (!best[end] || candidate.length < best[end]!.length) {
        best[end] = candidate;
      }
    }
  }
  return best[n] ?? null;
}

/** Letters, digits, tone marks, and apostrophes: what pinyin is typed with. */
function isPinyinChar(char: string): boolean {
  return (
    char === ' ' ||
    char === "'" ||
    char === '’' ||
    char === ':' ||
    /[0-5]/.test(char) ||
    /[̀-ͯ]/.test(char) ||
    /^[a-z]$/i.test(char.normalize('NFD')[0]!)
  );
}

/**
 * The pinyin being typed just before the caret: the words since the last
 * character that isn't pinyin (a hanzi, punctuation, a line break) that read
 * as pinyin, back to the first one that doesn't.
 */
export function compositionBefore(
  text: string,
  requestedCaret: number = text.length,
): Composition | null {
  // A caret left over from longer text (the box was just cleared) is clamped.
  const caret = Math.min(Math.max(requestedCaret, 0), text.length);
  let from = caret;
  while (from > 0 && isPinyinChar(text[from - 1]!)) from--;
  const words = [...text.slice(from, caret).matchAll(/[^\s'’]+/g)].map((m) => ({
    start: from + m.index,
    end: from + m.index + m[0].length,
  }));
  const syllables: TypedSyllable[] = [];
  for (let i = words.length - 1; i >= 0; i--) {
    const found = typedSyllables(text, words[i]!.start, words[i]!.end);
    if (!found) break;
    syllables.unshift(...found);
  }
  if (syllables.length === 0) return null;
  return {
    start: syllables[0]!.start,
    end: syllables.at(-1)!.end,
    syllables,
  };
}

// --- Words ------------------------------------------------------------------

interface Entry {
  wordId: string;
  simplified: string;
  level: HskLevel;
  zipf: number;
  tones: number[];
  /** Numbered reading, `xue2 sheng5`. */
  reading: string;
  gloss: string;
}

/** HSK words by their toneless syllables (`xue sheng`). */
export interface PinyinIndex {
  byKey: ReadonlyMap<string, readonly Entry[]>;
  /** The most syllables any word has. */
  longest: number;
}

export function buildPinyinIndex(words: readonly WordNote[]): PinyinIndex {
  const byKey = new Map<string, Entry[]>();
  let longest = 1;
  for (const word of words) {
    for (const reading of [word.citationPinyin, ...word.alternatePinyin]) {
      let units;
      try {
        units = readingUnits(reading);
      } catch {
        continue;
      }
      const key = units.map((u) => u.letters).join(' ');
      const entry: Entry = {
        wordId: word._id,
        simplified: word.simplified,
        level: word.level,
        zipf: word.zipf,
        tones: units.map((u) => u.tone),
        reading,
        gloss: word.definitions[0] ?? '',
      };
      const list = byKey.get(key);
      if (list) list.push(entry);
      else byKey.set(key, [entry]);
      longest = Math.max(longest, units.length);
    }
  }
  return { byKey, longest };
}

/** A way to replace the first `syllables` syllables of the pinyin with a word. */
export interface PinyinCandidate {
  wordId: string;
  /** The word in simplified characters. */
  text: string;
  syllables: number;
  /** Its pinyin, with tone marks. */
  pinyin: string;
  gloss: string;
  level: HskLevel;
}

/**
 * Whether a typed tone fits a word's. A neutral-tone word takes any tone
 * (learners type the tone they hear), and 不 and 一 are typed in their
 * sandhi tones as well.
 */
function toneFits(typed: number | null, word: number, letters: string) {
  return (
    typed === null ||
    typed === word ||
    word === 5 ||
    (letters === 'bu' && word === 4 && typed === 2) ||
    (letters === 'yi' && word === 1 && (typed === 2 || typed === 4))
  );
}

function wordsFor(
  index: PinyinIndex,
  syllables: readonly TypedSyllable[],
  count: number,
): PinyinCandidate[] {
  const typed = syllables.slice(0, count);
  const key = typed.map((s) => s.letters).join(' ');
  const seen = new Set<string>();
  return [...(index.byKey.get(key) ?? [])]
    .filter((entry) =>
      typed.every((s, i) => toneFits(s.tone, entry.tones[i]!, s.letters)),
    )
    .sort((a, b) => b.zipf - a.zipf || a.level - b.level)
    .flatMap((entry) => {
      if (seen.has(entry.simplified)) return [];
      seen.add(entry.simplified);
      return [
        {
          wordId: entry.wordId,
          text: entry.simplified,
          syllables: count,
          pinyin: displayPinyin(entry.reading),
          gloss: entry.gloss,
          level: entry.level,
        },
      ];
    });
}

/**
 * Words the start of the pinyin could spell, longest first (the way an input
 * method lists them), and within a length the more common first.
 */
export function pinyinCandidates(
  index: PinyinIndex,
  syllables: readonly TypedSyllable[],
  limit = 8,
): PinyinCandidate[] {
  const out: PinyinCandidate[] = [];
  for (
    let count = Math.min(syllables.length, index.longest);
    count >= 1 && out.length < limit;
    count--
  ) {
    out.push(...wordsFor(index, syllables, count).slice(0, count > 1 ? 4 : 5));
  }
  return out.slice(0, limit);
}

/**
 * Replaces the first `candidate.syllables` syllables of the composition with
 * the word. The caret ends after the pinyin still to be converted, so the
 * next word is offered straight away.
 */
export function applyCandidate(
  text: string,
  composition: Composition,
  candidate: PinyinCandidate,
): { text: string; caret: number } {
  const last = composition.syllables[candidate.syllables - 1]!;
  const more = candidate.syllables < composition.syllables.length;
  // The space that separated typed words has no place after a character.
  const typedRest = text.slice(last.end, composition.end);
  const remaining = more ? typedRest.replace(/^[ ']+/, '') : '';
  const head = text.slice(0, composition.start) + candidate.text;
  return {
    text: head + remaining + text.slice(composition.end),
    caret: head.length + remaining.length,
  };
}

/**
 * Converts all the pinyin before the caret: at each point the longest word
 * that fits, the most common first. Syllables no word fits stay as typed.
 */
export function convertComposition(
  text: string,
  composition: Composition,
  index: PinyinIndex,
): { text: string; caret: number } {
  const { syllables } = composition;
  let out = '';
  let at = 0;
  while (at < syllables.length) {
    const left = syllables.slice(at);
    const [best] = pinyinCandidates(index, left, 1);
    if (best) {
      out += best.text;
      at += best.syllables;
    } else {
      const s = syllables[at]!;
      const typed = text.slice(s.start, s.end);
      at++;
      // Keep unconverted syllables apart from what follows.
      out += at < syllables.length ? `${typed} ` : typed;
    }
  }
  const head = text.slice(0, composition.start) + out;
  return {
    text: head + text.slice(composition.end),
    caret: head.length,
  };
}

/**
 * Converts all the pinyin in a message, a stretch between punctuation at a
 * time, for a learner who typed the whole message in pinyin.
 */
export function convertAllPinyin(
  text: string,
  index: PinyinIndex,
): { text: string; caret: number } {
  const found: Composition[] = [];
  for (let caret = text.length; caret > 0;) {
    const composition = compositionBefore(text, caret);
    if (composition) {
      found.push(composition);
      caret = composition.start;
    } else {
      // Past a word that isn't pinyin, all of it, not into the middle.
      const wordChar = (at: number) =>
        /[^\s'’]/.test(text[at]!) && isPinyinChar(text[at]!);
      const inside = wordChar(caret - 1);
      caret--;
      while (inside && caret > 0 && wordChar(caret - 1)) caret--;
    }
  }
  // Right to left, so each change leaves the earlier offsets alone.
  let converted = text;
  for (const composition of found) {
    converted = convertComposition(converted, composition, index).text;
  }
  return { text: converted, caret: converted.length };
}
