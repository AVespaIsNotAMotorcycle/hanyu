import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ANALYST_MODEL,
  ANALYST_PROMPT_VERSION,
  checkLevel,
  CORRECTOR_MODEL,
  CORRECTOR_PROMPT_VERSION,
  MIN_LEVEL_SHARE,
  PARTNER_MODEL,
  PARTNER_PROMPT_VERSION,
  type ConversationScenario,
  type Correction,
} from '@hanyu/shared';
import { createSegmenter } from '@hanyu/shared/segmenter';
import { describe, expect, it } from 'vitest';
import { loadSeedContent } from '../src/passages/content.js';
import {
  correctorMetrics,
  hasCorrectorResults,
  readCorrectorSet,
  scoreItem,
  type CorrectorEvalItem,
  type CorrectorOutcome,
} from '../src/conversations/correctorEval.js';
import { dataDir } from '../src/paths.js';

const dir = path.join(dataDir, 'conversations');
const content = loadSeedContent();
const segmenter = createSegmenter(content.wordLevels.keys());
const wordIds = new Set(content.words.map((w) => w._id));
const grammarById = new Map(content.grammar.map((g) => [g._id, g]));

const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.json'))
  .sort();
const scenarios = files.map((file) => ({
  file,
  scenario: JSON.parse(
    readFileSync(path.join(dir, file), 'utf8'),
  ) as ConversationScenario,
}));

describe('conversation scenarios', () => {
  it('has some', () => {
    expect(scenarios.length).toBeGreaterThan(0);
  });

  describe.each(scenarios)('$file', ({ file, scenario }) => {
    it('is filed under its ID and level', () => {
      expect(path.basename(file)).toBe(`${scenario._id}.json`);
      expect(path.dirname(file)).toBe(`hsk${scenario.level}`);
      expect(scenario._id).toMatch(new RegExp(`^c${scenario.level}-\\d{4}$`));
    });

    it('has the fields the partner and the list need', () => {
      for (const key of ['title', 'theme', 'setup', 'opening'] as const) {
        expect(scenario[key].trim(), key).not.toBe('');
      }
      expect(scenario.grammarTargets.length).toBeGreaterThan(0);
    });

    it('targets real grammar points and words', () => {
      for (const id of scenario.grammarTargets) {
        // Grammar points at or below the scenario's level.
        expect(grammarById.get(id)?.level, id).toBeLessThanOrEqual(
          scenario.level,
        );
      }
      for (const id of scenario.targetWords)
        expect(wordIds.has(id), id).toBe(true);
    });

    it('opens at the level, and its recorded check is current', () => {
      const check = checkLevel(scenario.opening, scenario.level, {
        segmenter,
        wordLevels: content.wordLevels,
        names: scenario.names,
      });
      expect(check.share).toBeGreaterThanOrEqual(MIN_LEVEL_SHARE);
      expect(scenario.verification).toEqual(check);
    });
  });
});

describe('partner and report evals', () => {
  const results = (kind: string, model: string, version: string) =>
    path.join(
      dataDir,
      'conversation-evals',
      'results',
      `${kind}-${model}-v${version}.json`,
    );

  it('have partner results for the current model and prompt version', () => {
    // Changed the partner's prompt, tools, or model? Run `npm run conversations:eval-partner`.
    expect(
      existsSync(results('partner', PARTNER_MODEL, PARTNER_PROMPT_VERSION)),
    ).toBe(true);
  });

  it('have report results for the current analyst model and prompt version', () => {
    // Changed the analyst's prompt or model? Run `npm run conversations:eval-report`.
    expect(
      existsSync(results('report', ANALYST_MODEL, ANALYST_PROMPT_VERSION)),
    ).toBe(true);
  });
});

describe('corrector evals', () => {
  const set = readCorrectorSet();

  it('have results for the current corrector model and prompt version', () => {
    // Changed the corrector prompt or model? Run `npm run conversations:eval-corrector`.
    expect(hasCorrectorResults(CORRECTOR_MODEL, CORRECTOR_PROMPT_VERSION)).toBe(
      true,
    );
  });

  it('have a set whose injected mistakes quote their messages', () => {
    expect(set.length).toBeGreaterThan(0);
    expect(new Set(set.map((i) => i.id)).size).toBe(set.length);
    for (const item of set) {
      for (const { span } of item.injected) {
        expect(item.message, item.id).toContain(span);
      }
    }
    // Messages with and without mistakes.
    expect(set.some((i) => i.injected.length === 0)).toBe(true);
    expect(set.some((i) => i.injected.length > 1)).toBe(true);
  });

  describe('scoreItem', () => {
    const item: CorrectorEvalItem = {
      id: 'x',
      level: 1,
      partner: '你好',
      message: '我不有钱，我想买三个书。',
      grammarPoints: [],
      injected: [
        { span: '不有', category: 'grammar' },
        { span: '个', category: 'grammar' },
      ],
    };
    const correction = (
      span: string,
      category: Correction['category'],
    ): Correction => ({
      category,
      severity: 'major',
      span,
      start: item.message.indexOf(span),
      explanation: 'x',
      suggestion: 'y',
      grammarPoint: null,
    });

    it('counts overlapping corrections as catching a mistake, however much they quote', () => {
      expect(
        scoreItem(item, [
          correction('我不有钱', 'grammar'),
          correction('三个书', 'word-choice'),
        ]),
      ).toEqual({
        caught: [true, true],
        categoryRight: [true, false],
        spurious: 0,
      });
    });

    it('reports misses and corrections pointing elsewhere', () => {
      expect(scoreItem(item, [correction('想买', 'grammar')])).toEqual({
        caught: [false, false],
        categoryRight: [false, false],
        spurious: 1,
      });
    });
  });

  it('computes metrics', () => {
    const items: CorrectorEvalItem[] = [
      {
        id: 'a',
        level: 1,
        partner: '',
        message: '我不有钱。',
        grammarPoints: [],
        injected: [{ span: '不有', category: 'grammar' }],
      },
      {
        id: 'b',
        level: 1,
        partner: '',
        message: '你好。',
        grammarPoints: [],
        injected: [],
      },
    ];
    const outcome = (over: Partial<CorrectorOutcome>): CorrectorOutcome => ({
      id: 'a',
      corrections: [],
      caught: [],
      categoryRight: [],
      spurious: 0,
      dropped: 0,
      failed: null,
      costUsd: 0.001,
      latencyMs: 1000,
      inputTokens: 100,
      outputTokens: 10,
      ...over,
    });
    const metrics = correctorMetrics(items, [
      outcome({
        id: 'a',
        corrections: [
          {
            category: 'grammar',
            severity: 'major',
            span: '不有',
            suggestion: '没有',
          },
          {
            category: 'naturalness',
            severity: 'minor',
            span: '钱',
            suggestion: '钱',
          },
        ],
        caught: [true],
        categoryRight: [true],
        spurious: 1,
      }),
      outcome({
        id: 'b',
        corrections: [
          {
            category: 'grammar',
            severity: 'major',
            span: '你',
            suggestion: '您',
          },
        ],
      }),
    ]);
    expect(metrics).toMatchObject({
      recall: 1,
      categoryAccuracy: 1,
      precision: 0.5,
      falsePositiveRate: 1,
      majorFalsePositiveRate: 1,
      costPerMessageUsd: 0.001,
    });
  });
});
