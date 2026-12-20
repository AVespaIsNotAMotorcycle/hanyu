import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { createSegmenter } from '@hanyu/shared/segmenter';
import { afterAll, describe, expect, it } from 'vitest';
import {
  draftProblems,
  generateScenario,
  PROMPT_VERSION,
  userPrompt,
} from '../src/conversations/generate.js';
import {
  readScenarios,
  scenarioCoverage,
  writeScenario,
} from '../src/conversations/library.js';
import { loadSeedContent } from '../src/passages/content.js';
import type { Llm } from '../src/passages/llm.js';

const content = loadSeedContent();
const segmenter = createSegmenter(content.wordLevels.keys());
const candidates = content.grammar.filter((g) =>
  ['g1-003', 'g1-004', 'g1-006'].includes(g._id),
);

const SETUP =
  'You are a friendly receptionist at a small language school and the learner is a visitor. Find out what they want to study and when they can come. Ask whether they can come in the morning, and whether they can speak any Chinese yet. Keep each turn to one or two short sentences and end with a question the learner can answer.';

/** A draft that passes every check at HSK 1. */
const goodDraft = () => ({
  title: 'Visiting a language school',
  theme: 'Asking about classes at a school',
  setup: SETUP,
  grammarTargets: ['g1-004', 'g1-006'],
  targetWords: ['学校', '老师', '学习', '汉语', '上课', '明天', '想'],
  names: [] as string[],
  opening: '你好！你想学习汉语吗？',
});

const problems = (
  draft: ReturnType<typeof goodDraft>,
  existing: { title: string }[] = [],
) =>
  draftProblems(draft, {
    level: 1,
    candidates,
    existing,
    content,
    segmenter,
  });

describe('scenario drafts', () => {
  it('accepts a good draft, resolving words to IDs and recording the level check', () => {
    const result = problems(goodDraft());
    expect(result.problems).toEqual([]);
    expect(result.targetWords).toHaveLength(7);
    expect(result.targetWords[0]).toMatch(/^hsk30-\d{5}$/);
    expect(result.check!.share).toBe(1);
  });

  it('rejects grammar points that weren’t offered, and the wrong number of them', () => {
    expect(
      problems({ ...goodDraft(), grammarTargets: ['g1-004', 'g1-050'] })
        .problems,
    ).toEqual([expect.stringContaining('g1-050 is not one of the offered')]);
    expect(
      problems({ ...goodDraft(), grammarTargets: ['g1-004'] }).problems,
    ).toEqual([expect.stringContaining('Choose 2–3')]);
  });

  it('rejects target words that aren’t on the level’s list, or too few', () => {
    const bad = problems({
      ...goodDraft(),
      // 博物馆 is HSK 4.
      targetWords: ['学校', '老师', '博物馆'],
    }).problems;
    expect(bad).toContain(
      'These targetWords are not on the vocabulary list: 博物馆.',
    );
    expect(bad.some((p) => p.startsWith('List 6–12'))).toBe(true);
  });

  it('requires an opening that is short, asks something, and is at the level', () => {
    expect(
      problems({ ...goodDraft(), opening: '你好，这是我们的学校。' }).problems,
    ).toEqual([expect.stringContaining('end with a question')]);
    const hard = problems({
      ...goodDraft(),
      opening: '你好！你对博物馆的展览有什么看法？',
    }).problems;
    expect(hard.some((p) => p.includes('at or below the level'))).toBe(true);
    expect(
      problems({ ...goodDraft(), opening: `${'你好'.repeat(25)}吗？` })
        .problems,
    ).toEqual([expect.stringContaining('characters; write up to 40')]);
  });

  it('requires full-width punctuation in the opening', () => {
    expect(
      problems({ ...goodDraft(), opening: '你好!你想学习汉语吗?' }).problems,
    ).toEqual([expect.stringContaining('full-width')]);
  });

  it('counts names as known, and rejects odd ones', () => {
    const named = problems({
      ...goodDraft(),
      names: ['小明'],
      opening: '你好，我是小明！你想学习汉语吗？',
    });
    expect(named.problems).toEqual([]);
    expect(problems({ ...goodDraft(), names: ['Ming'] }).problems).toEqual([
      expect.stringContaining('Names:'),
    ]);
  });

  it('rejects an empty field, a thin setup, and a repeated title', () => {
    expect(problems({ ...goodDraft(), theme: ' ' }).problems).toEqual([
      'The theme is empty.',
    ]);
    expect(problems({ ...goodDraft(), setup: 'Be nice.' }).problems).toEqual([
      expect.stringContaining('too thin'),
    ]);
    expect(
      problems(goodDraft(), [{ title: 'visiting a language school' }]).problems,
    ).toEqual([expect.stringContaining('already exists')]);
  });
});

const usage = {
  input_tokens: 500,
  output_tokens: 500,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 3000,
};

function fakeLlm(drafts: unknown[]) {
  const calls: Anthropic.Messages.MessageCreateParamsNonStreaming[] = [];
  const llm: Llm = {
    async create(params) {
      calls.push(structuredClone(params));
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(drafts[calls.length - 1]),
            citations: null,
          } as Anthropic.Messages.TextBlock,
        ],
        usage: usage as Anthropic.Messages.Usage,
        stop_reason: 'end_turn',
      };
    },
  };
  return { llm, calls };
}

const run = (llm: Llm, budgetUsd = 1) =>
  generateScenario({
    id: 'c1-0099',
    level: 1,
    candidates,
    existing: [],
    content,
    segmenter,
    llm,
    budgetUsd,
    now: () => new Date('2026-12-19T10:00:00Z'),
  });

describe('generateScenario', () => {
  it('returns a verified scenario with how it was made', async () => {
    const { llm, calls } = fakeLlm([goodDraft()]);
    const result = await run(llm);
    expect(result.scenario).toMatchObject({
      _id: 'c1-0099',
      level: 1,
      title: 'Visiting a language school',
      grammarTargets: ['g1-004', 'g1-006'],
      opening: '你好！你想学习汉语吗？',
      generation: {
        promptVersion: PROMPT_VERSION,
        generatedAt: '2026-12-19T10:00:00.000Z',
        attempts: 1,
      },
    });
    expect(result.scenario!.verification.share).toBe(1);
    expect(calls).toHaveLength(1);
    // The vocabulary is in the cacheable system prompt, the offer in the request.
    expect(JSON.stringify(calls[0]!.system)).toContain('cache_control');
    expect(calls[0]!.messages[0]!.content).toBe(userPrompt(1, candidates, []));
  });

  it('sends the problems back and accepts the revision', async () => {
    const { llm, calls } = fakeLlm([
      { ...goodDraft(), opening: '你好，欢迎。' },
      goodDraft(),
    ]);
    const result = await run(llm);
    expect(result.scenario).not.toBeNull();
    expect(result.attempts).toBe(2);
    const feedback = calls[1]!.messages.at(-1)!.content as string;
    expect(feedback).toContain('end with a question');
  });

  it('gives up after three failed drafts, and stops before passing the budget', async () => {
    const bad = { ...goodDraft(), opening: '你好。' };
    const gaveUp = await run(fakeLlm([bad, bad, bad]).llm);
    expect(gaveUp.scenario).toBeNull();
    expect(gaveUp.attempts).toBe(3);
    expect(gaveUp.outOfBudget).toBe(false);

    const { llm, calls } = fakeLlm([bad]);
    const broke = await run(llm, 0.01);
    expect(broke.outOfBudget).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe('the scenario library', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'hanyu-scenarios-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('writes and reads scenarios by level, in a fixed field order', async () => {
    const { scenario } = await run(fakeLlm([goodDraft()]).llm);
    writeScenario(scenario!, root);
    expect(readScenarios(1, root)).toEqual([scenario]);
    expect(readScenarios(2, root)).toEqual([]);
  });

  it('counts how often each conversational point is targeted, least first', () => {
    const coverage = scenarioCoverage(
      content.grammar,
      [
        { grammarTargets: ['g1-004'] },
        { grammarTargets: ['g1-004', 'g1-006'] },
      ],
      1,
    );
    expect(coverage.find((c) => c.point._id === 'g1-004')!.scenarios).toBe(2);
    expect(coverage.find((c) => c.point._id === 'g1-006')!.scenarios).toBe(1);
    expect(coverage[0]!.scenarios).toBe(0);
    // Prefixes and suffixes can't be drawn out of a conversation.
    expect(coverage.some((c) => c.point._id === 'g1-001')).toBe(false);
  });
});
