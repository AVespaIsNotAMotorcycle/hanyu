import type { Correction } from '@hanyu/shared';
import { describe, expect, it } from 'vitest';
import { segmentMessage } from './corrections';

const c = (span: string, start: number | null): Correction => ({
  category: 'grammar',
  severity: 'major',
  span,
  start,
  explanation: 'x',
  suggestion: 'y',
  grammarPoint: null,
});

describe('segmentMessage', () => {
  it('returns the message whole when there is nothing to point at', () => {
    expect(segmentMessage('我喝茶', [])).toEqual([{ text: '我喝茶' }]);
  });

  it('cuts around each correction, in order', () => {
    const second = c('个', 9);
    const first = c('不有', 1);
    const text = '我不有钱，我想买三个书。';
    const segments = segmentMessage(text, [second, first]);
    expect(segments.map((s) => s.text)).toEqual([
      '我',
      '不有',
      '钱，我想买三',
      '个',
      '书。',
    ]);
    expect(segments.map((s) => s.correction)).toEqual([
      undefined,
      first,
      undefined,
      second,
      undefined,
    ]);
    expect(segments.map((s) => s.text).join('')).toBe(text);
  });

  it('skips overlapping or unlocated corrections, and ones past the end', () => {
    const segments = segmentMessage('我不有钱。', [
      c('我不有', 0),
      c('不有', 1), // overlaps the first
      c('钱', null),
      c('远', 40),
    ]);
    expect(segments.map((s) => s.text).join('')).toBe('我不有钱。');
    expect(segments.filter((s) => s.correction)).toHaveLength(1);
  });
});
