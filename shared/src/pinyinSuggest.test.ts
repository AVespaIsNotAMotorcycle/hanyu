import { describe, expect, it } from 'vitest';
import type { WordNote } from './content.js';
import {
  applyCandidate,
  buildPinyinIndex,
  compositionBefore,
  convertAllPinyin,
  convertComposition,
  pinyinCandidates,
  typedSyllables,
} from './pinyinSuggest.js';

const word = (
  n: number,
  simplified: string,
  citationPinyin: string,
  zipf = 5,
  alternatePinyin: string[] = [],
): WordNote =>
  ({
    _id: `hsk30-${String(n).padStart(5, '0')}`,
    level: 1,
    simplified,
    citationPinyin,
    alternatePinyin,
    definitions: ['gloss'],
    zipf,
  }) as unknown as WordNote;

const index = buildPinyinIndex([
  word(1, '我', 'wo3', 6),
  word(2, '不', 'bu4', 6.5),
  word(3, '想', 'xiang3', 5.5),
  word(4, '喝', 'he1'),
  word(5, '茶', 'cha2'),
  word(6, '什么', 'shen2 me5', 6),
  word(7, '谢谢', 'xie4 xie5', 5.8),
  word(8, '再见', 'zai4 jian4'),
  word(9, '还', 'hai2', 5.5),
  word(10, '孩', 'hai2', 3),
  word(11, '西安', 'xi1 an1', 3),
  word(12, '先', 'xian1', 4),
  word(13, '谁', 'shui2', 5, ['shei2']),
  word(14, '妈妈', 'ma1 ma5'),
  word(15, '哪儿', 'na3 r5'),
]);

const syllables = (text: string) =>
  typedSyllables(text)?.map((s) => `${s.letters}${s.tone ?? ''}`) ?? null;

describe('typedSyllables', () => {
  it('reads tone numbers, tone marks, and no tones', () => {
    expect(syllables('wo3xiang3')).toEqual(['wo3', 'xiang3']);
    expect(syllables('wǒxiǎng')).toEqual(['wo3', 'xiang3']);
    expect(syllables('woxiang')).toEqual(['wo', 'xiang']);
    expect(syllables('WO3')).toEqual(['wo3']);
  });

  it('ends a syllable at a tone number, and otherwise prefers fewer', () => {
    expect(syllables('xian1')).toEqual(['xian1']);
    expect(syllables('xi1an1')).toEqual(['xi1', 'an1']);
    expect(syllables('xian')).toEqual(['xian']);
  });

  it('reads ü as v, u:, and ü', () => {
    expect(syllables('lv4')).toEqual(['lü4']);
    expect(syllables('lu:4')).toEqual(['lü4']);
    expect(syllables('lǜ')).toEqual(['lü4']);
    expect(syllables('nǚ')).toEqual(['nü3']);
  });

  it('reads decomposed tone marks', () => {
    expect(syllables('wǒ')).toEqual(['wo3']);
  });

  it('reads erhua', () => {
    expect(syllables('nar3')).toEqual(['nar3']);
  });

  it('rejects what is not pinyin', () => {
    expect(syllables('hello')).toBeNull();
    expect(syllables('3')).toBeNull();
    expect(syllables('wo33')).toBeNull();
    expect(syllables('我')).toBeNull();
  });
});

describe('compositionBefore', () => {
  it('copes with a caret past the end of the text', () => {
    expect(compositionBefore('', 5)).toBeNull();
  });

  it('finds the pinyin after the last character', () => {
    const text = '你好，wo3 xiang3';
    const c = compositionBefore(text)!;
    expect(text.slice(c.start, c.end)).toBe('wo3 xiang3');
    expect(c.syllables.map((s) => s.letters)).toEqual(['wo', 'xiang']);
  });

  it('starts after English words', () => {
    const text = 'hello wo3 he1';
    const c = compositionBefore(text)!;
    expect(text.slice(c.start, c.end)).toBe('wo3 he1');
  });

  it('only looks before the caret', () => {
    const text = 'wo3 xiang3 he1';
    const c = compositionBefore(text, 3)!;
    expect(text.slice(c.start, c.end)).toBe('wo3');
  });

  it('is null with no pinyin before the caret', () => {
    expect(compositionBefore('你好')).toBeNull();
    expect(compositionBefore('')).toBeNull();
    expect(compositionBefore('wo3，')).toBeNull();
    expect(compositionBefore('hello')).toBeNull();
  });
});

describe('pinyinCandidates', () => {
  const typed = (text: string) => compositionBefore(text)!.syllables;
  const texts = (text: string) =>
    pinyinCandidates(index, typed(text)).map((c) => c.text);

  it('lists the longest words first', () => {
    expect(texts('shen2 me')).toEqual(['什么']);
    expect(texts('zai4jian4')).toEqual(['再见']);
    expect(texts('wo3 xiang3 he1')).toEqual(['我']);
  });

  it('puts the more common word first', () => {
    expect(texts('hai2')).toEqual(['还', '孩']);
  });

  it('uses tones only when they are given', () => {
    expect(texts('xian1')).toEqual(['先']);
    expect(texts('xi1an1')).toEqual(['西安']);
    expect(texts('cha1')).toEqual([]);
    expect(texts('cha')).toEqual(['茶']);
  });

  it('lets a neutral-tone syllable take any tone', () => {
    expect(texts('shen2 me4')).toEqual(['什么']);
    expect(texts('xie4 xie4')).toEqual(['谢谢']);
    expect(texts('ma1 ma1')).toEqual(['妈妈']);
  });

  it('accepts typed sandhi for 不', () => {
    expect(texts('bu2')).toEqual(['不']);
    expect(texts('bu1')).toEqual([]);
  });

  it('knows alternate readings and erhua', () => {
    expect(texts('shei2')).toEqual(['谁']);
    expect(texts('shui2')).toEqual(['谁']);
    expect(texts('nar3')).toEqual(['哪儿']);
  });

  it('gives the tone-marked pinyin of each word', () => {
    const [c] = pinyinCandidates(index, typed('shen2me'));
    expect(c).toMatchObject({ text: '什么', syllables: 2, pinyin: 'shénme' });
  });
});

describe('applyCandidate', () => {
  it('replaces the start of the composition and keeps the rest', () => {
    const text = '你好，wo3 xiang3 he1';
    const c = compositionBefore(text)!;
    const [candidate] = pinyinCandidates(index, c.syllables);
    const next = applyCandidate(text, c, candidate!);
    expect(next.text).toBe('你好，我xiang3 he1');
    expect(next.caret).toBe(next.text.length);
    // The next word is offered straight away.
    const after = compositionBefore(next.text, next.text.length)!;
    expect(after.syllables.map((s) => s.letters)).toEqual(['xiang', 'he']);
  });

  it('leaves text after the caret alone', () => {
    const text = 'cha2 好';
    const c = compositionBefore(text, 4)!;
    const [candidate] = pinyinCandidates(index, c.syllables);
    expect(applyCandidate(text, c, candidate!).text).toBe('茶 好');
  });
});

describe('convertComposition', () => {
  it('converts every word it can and keeps the rest', () => {
    const text = '我说：wo3 bu4 hai2 xiang3 he1 cha2, zai4 jian4';
    const c = compositionBefore(text, text.length)!;
    expect(text.slice(c.start, c.end)).toBe('zai4 jian4');
    const next = convertComposition(text, c, index);
    expect(next.text).toBe('我说：wo3 bu4 hai2 xiang3 he1 cha2, 再见');
  });
});

describe('convertAllPinyin', () => {
  it('converts a whole message typed in pinyin', () => {
    const text = 'wo3 bu4 hai2 xiang3 he1 shen2 me, xie4 xie. zai4 jian4!';
    expect(convertAllPinyin(text, index).text).toBe(
      '我不还想喝什么, 谢谢. 再见!',
    );
  });

  it('leaves characters, English, and punctuation alone', () => {
    const text = '我 hello wo3 he1 cha2。ok';
    expect(convertAllPinyin(text, index).text).toBe('我 hello 我喝茶。ok');
  });

  it('changes nothing when there is no pinyin', () => {
    expect(convertAllPinyin('你好，hello!', index).text).toBe('你好，hello!');
  });
});

describe('convertComposition (partial)', () => {
  it('leaves syllables no word fits as typed', () => {
    const text = 'wo3 zhuang4 he1';
    const c = compositionBefore(text)!;
    expect(convertComposition(text, c, index).text).toBe('我zhuang4 喝');
  });
});
