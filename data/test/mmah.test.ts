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
const parse = (char: string) =>
  parseMmahDictionary(
    entries.map((e) => JSON.stringify(e)).join('\n'),
    new Set([char]),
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

  it('says which part each stroke belongs to', () => {
    expect(parse('学').strokeParts).toEqual([0, 1, 2, null]);
    // Both trees are the same part.
    expect(parse('林').strokeParts).toEqual([0, 0]);
  });
});
