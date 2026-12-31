import { describe, expect, it } from 'vitest';
import {
  byStrokeCount,
  learnedComponents,
  startedCharacters,
} from './components.js';
import { cardKey, type CharacterComponent, type WordNote } from './content.js';
import type { CardSummary } from './queue.js';

const part = (
  char: string,
  extra: Partial<CharacterComponent> = {},
): CharacterComponent => ({ char, pinyin: null, definition: null, ...extra });

describe('learnedComponents', () => {
  it('collects parts and their parts, with the characters they are in', () => {
    const found = learnedComponents([
      {
        _id: '但',
        components: [
          part('亻'),
          part('旦', { role: 'sound', parts: [part('日'), part('一')] }),
        ],
      },
      { _id: '你', components: [part('亻'), part('尔')] },
      { _id: '明', components: [part('日'), part('月')] },
      // Cached before characters had parts.
      { _id: '女' },
    ]);
    expect([...found.keys()]).toEqual(['亻', '旦', '日', '一', '尔', '月']);
    expect(found.get('亻')?.characters).toEqual(['但', '你']);
    expect(found.get('日')?.characters).toEqual(['但', '明']);
    // A role belongs to one character, not to the component.
    expect(found.get('旦')).toEqual({
      ...part('旦'),
      parts: [part('日'), part('一')],
      characters: ['但'],
    });
  });

  it('leaves out parts only the origin names, and lists a character once', () => {
    const found = learnedComponents([
      { _id: '标', components: [part('木'), part('票', { outside: true })] },
      {
        _id: '某',
        components: [part('木'), part('林', { parts: [part('木')] })],
      },
    ]);
    expect([...found.keys()]).toEqual(['木', '林']);
    expect(found.get('木')?.characters).toEqual(['标', '某']);
  });
});

describe('startedCharacters', () => {
  it('takes them from started words and handwriting cards', () => {
    const keys = [
      cardKey('word', 'w1', 'pinyin'),
      cardKey('word', 'missing', 'pinyin'),
      cardKey('character', '好', 'handwriting'),
    ];
    const summaries = new Map(keys.map((key) => [key, {} as CardSummary]));
    const words = new Map([
      ['w1', { characters: ['学', '生'] } as WordNote],
      ['w2', { characters: ['水'] } as WordNote],
    ]);
    expect([...startedCharacters(summaries, words)]).toEqual([
      '学',
      '生',
      '好',
    ]);
  });
});

describe('byStrokeCount', () => {
  it('puts the fewest strokes first, then the most used', () => {
    const item = (char: string, strokes: number, characters: string[]) => ({
      char,
      strokes: Array<string>(strokes).fill(''),
      characters,
    });
    const sorted = byStrokeCount([
      item('日', 4, ['明']),
      item('人', 2, ['从']),
      item('亻', 2, ['你', '他']),
      item('一', 1, ['旦']),
    ]);
    expect(sorted.map((c) => c.char)).toEqual(['一', '亻', '人', '日']);
  });
});
