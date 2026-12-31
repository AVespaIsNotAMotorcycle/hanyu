import { describe, expect, it } from 'vitest';
import { parseMmahDictionary } from '../src/parse/mmah.js';

const entries = [
  { character: '女', definition: 'woman', pinyin: ['nǚ'], decomposition: '？' },
  { character: '马', definition: 'horse', pinyin: ['mǎ'], decomposition: '？' },
  { character: '木', definition: 'tree', pinyin: ['mù'], decomposition: '？' },
  { character: '子', definition: 'child', pinyin: ['zǐ'], decomposition: '？' },
  { character: '冖', definition: 'cover', pinyin: ['mì'], decomposition: '？' },
  { character: '⺍', pinyin: [], decomposition: '？' },
  {
    character: '妈',
    decomposition: '⿰女马',
    etymology: { type: 'pictophonetic', semantic: '女', phonetic: '\n马' },
  },
  { character: '林', decomposition: '⿰木木', matches: [[0], [1]] },
  {
    character: '学',
    decomposition: '⿱⿱⺍冖子',
    matches: [[0, 0], [0, 1], [1], null],
  },
  {
    character: '标',
    decomposition: '⿰木？',
    etymology: { type: 'pictophonetic', semantic: '木', phonetic: '票' },
  },
];
// Some of these splits are made up, to cover each rule.
const nested = [
  { character: '亻', pinyin: ['rén'], definition: 'man', decomposition: '？' },
  {
    character: '日',
    pinyin: ['rì'],
    definition: 'sun',
    radical: '日',
    decomposition: '⿴口一',
  },
  { character: '一', pinyin: ['yī'], definition: 'one', decomposition: '？' },
  {
    character: '旦',
    pinyin: ['dàn'],
    definition: 'dawn',
    radical: '日',
    decomposition: '⿱日一',
    etymology: { type: 'pictophonetic', semantic: '日', phonetic: '一' },
  },
  { character: '但', decomposition: '⿰亻旦' },
  { character: '夕', decomposition: '⿻勹丶' },
  { character: '多', decomposition: '⿱夕夕' },
  { character: '某', decomposition: '⿱多夕' },
  { character: '甲', decomposition: '⿱日旦' },
  { character: '乙', decomposition: '⿱甲？' },
  { character: '丙', decomposition: '⿰亻乙' },
  { character: '丁', decomposition: '⿰亻甲' },
];
const STROKES = new Map(
  Object.entries({
    亻: 2,
    日: 4,
    一: 1,
    旦: 5,
    口: 3,
    夕: 3,
    勹: 2,
    丶: 1,
    多: 6,
    乙: 9,
    // Its parts have nine.
    甲: 8,
  }),
);
const parse = (char: string) =>
  parseMmahDictionary(
    [...entries, ...nested].map((e) => JSON.stringify(e)).join('\n'),
    new Set([char]),
    STROKES,
  ).get(char)!;

describe('character components', () => {
  it('glosses the parts and says what each contributes', () => {
    expect(parse('妈').components).toEqual([
      { char: '女', pinyin: 'nǚ', definition: 'woman', role: 'meaning' },
      { char: '马', pinyin: 'mǎ', definition: 'horse', role: 'sound' },
    ]);
    expect(parse('妈').etymology?.phonetic).toBe('马');
  });

  it('counts repeated parts', () => {
    expect(parse('林').components).toEqual([
      { char: '木', pinyin: 'mù', definition: 'tree', count: 2 },
    ]);
  });

  it('flattens nested layouts and keeps parts without a gloss', () => {
    expect(parse('学').components).toEqual([
      { char: '⺍', pinyin: null, definition: null },
      { char: '冖', pinyin: 'mì', definition: 'cover' },
      { char: '子', pinyin: 'zǐ', definition: 'child' },
    ]);
  });

  it('leaves out unknown parts and marks ones only the etymology names', () => {
    expect(parse('标').components).toEqual([
      { char: '木', pinyin: 'mù', definition: 'tree', role: 'meaning' },
      {
        char: '票',
        pinyin: null,
        definition: null,
        role: 'sound',
        outside: true,
      },
    ]);
    expect(parse('木').components).toEqual([]);
  });

  it('splits parts into smaller ones, down to basic parts', () => {
    expect(parse('但').components).toEqual([
      { char: '亻', pinyin: 'rén', definition: 'man' },
      {
        char: '旦',
        pinyin: 'dàn',
        definition: 'dawn',
        // 日 is a radical, so it stays whole.
        parts: [
          { char: '日', pinyin: 'rì', definition: 'sun' },
          { char: '一', pinyin: 'yī', definition: 'one' },
        ],
      },
    ]);
    // 多 is two 夕, but 夕 has a bare stroke in it.
    expect(parse('某').components[0]).toMatchObject({
      char: '多',
      parts: [{ char: '夕', count: 2 }],
    });
    expect(parse('某').components[1]).not.toHaveProperty('parts');
  });

  it('keeps a part whole when its split is incomplete or doesn’t add up', () => {
    // 乙 has an unnamed part; 甲's parts have more strokes than it does.
    expect(parse('丙').components[1]).not.toHaveProperty('parts');
    expect(parse('丁').components[1]).not.toHaveProperty('parts');
  });

  it('says which part each stroke belongs to', () => {
    expect(parse('学').strokeParts).toEqual([0, 1, 2, null]);
    // Both trees are the same part.
    expect(parse('林').strokeParts).toEqual([0, 0]);
  });
});
