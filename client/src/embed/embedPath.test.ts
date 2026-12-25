import { describe, expect, it } from 'vitest';
import { embedApi, parseEmbedPath } from './embedPath';

describe('parseEmbedPath', () => {
  it('reads the embed and the item it names', () => {
    expect(parseEmbedPath('/embed/draw')).toEqual({ kind: 'draw', id: null });
    expect(parseEmbedPath('/embed/draw/')).toEqual({ kind: 'draw', id: null });
    expect(parseEmbedPath('/embed/draw/%E5%AD%A6')).toEqual({
      kind: 'draw',
      id: '学',
    });
    expect(parseEmbedPath('/embed/converse/c1-0002')).toEqual({
      kind: 'converse',
      id: 'c1-0002',
    });
  });

  it('rejects anything else', () => {
    for (const path of [
      '/embed',
      '/embed/settings',
      '/embed/draw/a/b',
      '/embed/draw/%',
      '/read',
    ]) {
      expect(parseEmbedPath(path)).toBeNull();
    }
  });
});

describe('embedApi', () => {
  it('adds the ID only when there is one', () => {
    expect(embedApi('characters', null)).toBe('/embed/characters');
    expect(embedApi('characters', '学')).toBe('/embed/characters/%E5%AD%A6');
  });
});
