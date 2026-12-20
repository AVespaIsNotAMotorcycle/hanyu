// The corrector's eval: hand-written learner messages whose mistakes are
// known (and messages with none), run through `correctMessage`. Files:
// data/conversation-evals/corrector-set.json and
// results/corrector-<model>-v<prompt version>.json (one run per model and
// prompt version).

import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Correction, CorrectionCategory, HskLevel } from '@hanyu/shared';
import { dataDir } from '../paths.js';

export const evalsDir = path.join(dataDir, 'conversation-evals');
export const correctorSetFile = path.join(evalsDir, 'corrector-set.json');

export const correctorResultsFile = (model: string, promptVersion: string) =>
  path.join(evalsDir, 'results', `corrector-${model}-v${promptVersion}.json`);

export interface CorrectorEvalItem {
  id: string;
  level: HskLevel;
  /** What the partner said last. */
  partner: string;
  /** The learner's message. */
  message: string;
  grammarPoints: { id: string; title: string }[];
  /** The mistakes put in; empty for a message that is correct. */
  injected: { span: string; category: CorrectionCategory }[];
}

export function readCorrectorSet(): CorrectorEvalItem[] {
  return JSON.parse(
    readFileSync(correctorSetFile, 'utf8'),
  ) as CorrectorEvalItem[];
}

/** One item's outcome. */
export interface CorrectorOutcome {
  id: string;
  /** What the corrector reported (empty if it failed). */
  corrections: Pick<
    Correction,
    'category' | 'severity' | 'span' | 'suggestion'
  >[];
  /** For each injected mistake, whether a correction overlapped it. */
  caught: boolean[];
  /** For each injected mistake, whether the overlapping correction had its category. */
  categoryRight: boolean[];
  /** Corrections that overlap no injected mistake. */
  spurious: number;
  dropped: number;
  failed: string | null;
  costUsd: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
}

const rangeOf = (text: string, span: string): [number, number] | null => {
  const start = text.indexOf(span);
  return start < 0 ? null : [start, start + span.length];
};
const overlaps = (a: [number, number], b: [number, number]) =>
  a[0] < b[1] && b[0] < a[1];

/** Scores one item's corrections against its injected mistakes. */
export function scoreItem(
  item: CorrectorEvalItem,
  corrections: readonly Correction[],
): Pick<CorrectorOutcome, 'caught' | 'categoryRight' | 'spurious'> {
  const located = corrections.map((c) => ({
    c,
    range: [c.start ?? 0, (c.start ?? 0) + c.span.length] as [number, number],
  }));
  const caught: boolean[] = [];
  const categoryRight: boolean[] = [];
  const explained = new Set<number>();
  for (const injected of item.injected) {
    const range = rangeOf(item.message, injected.span);
    if (!range)
      throw new Error(`${item.id}: "${injected.span}" isn't in the message`);
    const matches = located.flatMap((l, i) =>
      overlaps(l.range, range) ? [{ ...l, i }] : [],
    );
    matches.forEach((m) => explained.add(m.i));
    caught.push(matches.length > 0);
    categoryRight.push(matches.some((m) => m.c.category === injected.category));
  }
  return {
    caught,
    categoryRight,
    spurious: located.length - explained.size,
  };
}

const mean = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const round = (n: number, places = 3) => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

export function correctorMetrics(
  items: readonly CorrectorEvalItem[],
  outcomes: readonly CorrectorOutcome[],
) {
  const byId = new Map(outcomes.map((o) => [o.id, o]));
  const withErrors = items.filter((i) => i.injected.length);
  const clean = items.filter((i) => !i.injected.length);
  const results = (list: readonly CorrectorEvalItem[]) =>
    list.map((i) => byId.get(i.id)!);
  const errorOutcomes = results(withErrors);
  const cleanOutcomes = results(clean);
  const injected = errorOutcomes.flatMap((o) => o.caught);
  const reported = errorOutcomes.reduce((n, o) => n + o.corrections.length, 0);
  return {
    items: items.length,
    failed: outcomes.filter((o) => o.failed).length,
    /** Injected mistakes that a correction overlapped. */
    recall: round(mean(injected.map(Number))),
    /** Of those, the share whose category the corrector also got right. */
    categoryAccuracy: round(
      mean(
        errorOutcomes
          .flatMap((o) => o.categoryRight.filter((_, i) => o.caught[i]))
          .map(Number),
      ),
    ),
    /** Corrections on messages with mistakes that point at a real one. */
    precision: round(
      reported
        ? 1 - errorOutcomes.reduce((n, o) => n + o.spurious, 0) / reported
        : 1,
    ),
    /** Correct messages that got any correction. */
    falsePositiveRate: round(
      mean(cleanOutcomes.map((o) => Number(o.corrections.length > 0))),
    ),
    /** Correct messages that got a major one. */
    majorFalsePositiveRate: round(
      mean(
        cleanOutcomes.map((o) =>
          Number(o.corrections.some((c) => c.severity === 'major')),
        ),
      ),
    ),
    droppedCorrections: outcomes.reduce((n, o) => n + o.dropped, 0),
    meanLatencyMs: Math.round(mean(outcomes.map((o) => o.latencyMs))),
    costPerMessageUsd: round(mean(outcomes.map((o) => o.costUsd)), 5),
    meanInputTokens: Math.round(mean(outcomes.map((o) => o.inputTokens))),
    meanOutputTokens: Math.round(mean(outcomes.map((o) => o.outputTokens))),
  };
}

export interface CorrectorEvalResults {
  model: string;
  promptVersion: string;
  ranAt: string;
  costUsd: number;
  metrics: ReturnType<typeof correctorMetrics>;
  outcomes: CorrectorOutcome[];
}

export function writeCorrectorResults(results: CorrectorEvalResults) {
  const file = correctorResultsFile(results.model, results.promptVersion);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(results, null, 2) + '\n');
  return file;
}

export const hasCorrectorResults = (model: string, promptVersion: string) =>
  existsSync(correctorResultsFile(model, promptVersion));
