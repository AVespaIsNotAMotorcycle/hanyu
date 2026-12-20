import type { Analysis } from '@hanyu/shared';
import { describe, expect, it } from 'vitest';
import {
  REPORT_SET,
  reportMetrics,
  scoreReport,
  type ReportOutcome,
} from '../src/conversations/reportEval.js';

describe('the report eval set', () => {
  it('has unique cases with right answers that match their transcripts', () => {
    expect(new Set(REPORT_SET.map((i) => i.id)).size).toBe(REPORT_SET.length);
    for (const item of REPORT_SET) {
      const learnerText = item.input.transcript
        .filter((t) => t.role === 'learner')
        .map((t) => t.text)
        .join('\n');
      const targets = new Set(item.input.grammarTargets.map((g) => g.id));
      expect(Object.keys(item.expected.grammar).sort(), item.id).toEqual(
        [...targets].sort(),
      );
      for (const span of item.expected.patternSpans) {
        expect(learnerText, `${item.id}: ${span}`).toContain(span);
      }
      for (const id of item.expected.recommend) {
        expect(
          item.input.wordCandidates.map((w) => w.wordId),
          item.id,
        ).toContain(id);
      }
      // Patterns are expected exactly when there are mistakes to find.
      expect(item.expected.noPatterns, item.id).toBe(
        item.expected.patternSpans.length === 0,
      );
    }
  });

  it('covers each outcome, and cases with and without mistakes', () => {
    const outcomes = new Set(
      REPORT_SET.flatMap((i) => Object.values(i.expected.grammar)),
    );
    expect(outcomes).toEqual(
      new Set(['used-well', 'used-with-errors', 'not-attempted']),
    );
    expect(REPORT_SET.some((i) => i.expected.noPatterns)).toBe(true);
    expect(REPORT_SET.some((i) => !i.expected.noPatterns)).toBe(true);
  });
});

const analysis = (over: Partial<Analysis> = {}): Analysis => ({
  summary: 's',
  strengths: [],
  focus: '',
  grammarTargets: [],
  errorPatterns: [],
  recommendedWords: [],
  nextScenario: null,
  ...over,
});
const item = (id: string) => REPORT_SET.find((i) => i.id === id)!;

describe('scoreReport', () => {
  it('compares each expected grammar outcome, treating a missing one as not attempted', () => {
    const score = scoreReport(
      item('mixed-targets'),
      analysis({
        grammarTargets: [
          {
            grammarPoint: 'g1-004',
            title: '',
            outcome: 'used-well',
            mistakes: 0,
            evidence: 'x',
            note: '',
          },
          {
            grammarPoint: 'g1-006',
            title: '',
            outcome: 'used-well',
            mistakes: 1,
            evidence: 'x',
            note: '',
          },
        ],
      }),
    );
    expect(score.grammar).toEqual([
      { id: 'g1-004', expected: 'used-well', got: 'used-well' },
      { id: 'g1-006', expected: 'used-with-errors', got: 'used-well' },
      { id: 'g1-021', expected: 'not-attempted', got: 'not-attempted' },
    ]);
  });

  it('checks that the patterns quote the mistakes, and counts them', () => {
    const covered = scoreReport(
      item('repeated-word-order'),
      analysis({
        errorPatterns: [
          {
            title: 'Time words',
            explanation: 'x',
            examples: ['我去学校昨天', '回家六点今天'],
            grammarPoint: null,
          },
        ],
      }),
    );
    expect(covered.patternsCovered).toEqual([true, true]);
    expect(covered.patternCount).toBe(1);
    expect(
      scoreReport(item('repeated-word-order'), analysis()).patternsCovered,
    ).toEqual([false, false]);
  });

  it('checks the expected word was recommended, when one was expected', () => {
    const word = {
      wordId: 'w-sell',
      simplified: '卖',
      pinyin: 'mài',
      gloss: 'to sell',
      level: 1 as const,
      reason: 'r',
    };
    expect(
      scoreReport(item('word-choice'), analysis({ recommendedWords: [word] }))
        .recommended,
    ).toBe(true);
    expect(scoreReport(item('word-choice'), analysis()).recommended).toBe(
      false,
    );
    expect(
      scoreReport(item('all-used-well'), analysis()).recommended,
    ).toBeNull();
  });
});

describe('reportMetrics', () => {
  const outcome = (over: Partial<ReportOutcome>): ReportOutcome => ({
    id: 'all-used-well',
    grammar: [],
    patternsCovered: [],
    patternCount: 0,
    recommended: null,
    dropped: {
      unbackedUse: 0,
      patterns: 0,
      words: 0,
      scenario: 0,
      missingTargets: 0,
    },
    failed: null,
    costUsd: 0.01,
    latencyMs: 5000,
    ...over,
  });

  it('summarizes the right answers, leaving out failed cases', () => {
    const metrics = reportMetrics(REPORT_SET, [
      outcome({
        grammar: [
          { id: 'a', expected: 'used-well', got: 'used-well' },
          { id: 'b', expected: 'used-with-errors', got: 'used-well' },
          { id: 'c', expected: 'not-attempted', got: 'used-well' },
        ],
        patternsCovered: [true, false],
        dropped: {
          unbackedUse: 1,
          patterns: 0,
          words: 1,
          scenario: 0,
          missingTargets: 0,
        },
      }),
      outcome({ id: 'used-with-errors', patternCount: 1, recommended: true }),
      outcome({ id: 'fragments-only', patternCount: 2 }),
      outcome({ failed: 'boom', dropped: null }),
    ]);
    expect(metrics).toMatchObject({
      items: 4,
      failed: 1,
      grammarExact: 0.333,
      // b is a used-vs-not match; c isn't.
      grammarUsedRight: 0.667,
      patternRecall: 0.5,
      // all-used-well (none) and fragments-only (two) expect none; only the first held.
      noPatternsHeld: 0.5,
      wordRecall: 1,
      droppedPerReport: 0.667,
      costPerReportUsd: 0.01,
    });
  });
});
