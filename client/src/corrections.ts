import type { Correction } from '@hanyu/shared';

export interface MessageSegment {
  text: string;
  /** The correction this stretch is the subject of, if any. */
  correction?: Correction;
}

/**
 * A message cut into plain stretches and the stretches corrections point at,
 * in order. A correction that overlaps an earlier one, or that doesn't say
 * where it is, is left out of the highlighting (it's still listed).
 */
export function segmentMessage(
  text: string,
  corrections: readonly Correction[],
): MessageSegment[] {
  const located = corrections
    .filter((c) => c.start !== null && c.span !== '')
    .sort((a, b) => a.start! - b.start!);
  const segments: MessageSegment[] = [];
  let at = 0;
  for (const correction of located) {
    const start = correction.start!;
    const end = start + correction.span.length;
    if (start < at || end > text.length) continue;
    if (start > at) segments.push({ text: text.slice(at, start) });
    segments.push({ text: text.slice(start, end), correction });
    at = end;
  }
  if (at < text.length) segments.push({ text: text.slice(at) });
  return segments;
}
