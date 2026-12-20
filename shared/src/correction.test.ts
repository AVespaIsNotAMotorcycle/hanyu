import { describe, expect, it } from 'vitest';
import {
  CORRECTOR_MODEL,
  CORRECTOR_PROMPT_VERSION,
  correctMessage,
  CorrectorError,
  correctorPrompt,
  MAX_CORRECTIONS,
  parseCorrectorReply,
} from './correction.js';
import type { JsonCall, JsonLlm } from './llm.js';

const input = {
  message: '我去学校昨天，我不有钱。',
  partnerMessage: '你昨天做什么了？',
  level: 1 as const,
  grammarPoints: [{ id: 'g1-020', title: 'Negation: 不, 没(有), 不要' }],
};

const c = (over: Record<string, unknown> = {}) => ({
  category: 'grammar' as const,
  severity: 'major' as const,
  span: '昨天',
  explanation: 'Time words go before the verb.',
  suggestion: '昨天我去学校',
  grammarPoint: '',
  ...over,
});

describe('parseCorrectorReply', () => {
  it('locates each span, orders by position, and tags known grammar points', () => {
    const { corrections, dropped } = parseCorrectorReply(
      {
        corrections: [
          c({ span: '不有', suggestion: '没有', grammarPoint: 'g1-020' }),
          c(),
        ],
      },
      input,
    );
    expect(dropped).toBe(0);
    expect(corrections.map((x) => [x.span, x.start, x.grammarPoint])).toEqual([
      ['昨天', 4, null],
      ['不有', 8, 'g1-020'],
    ]);
  });

  it('drops corrections that don’t quote the message, say nothing, change nothing, or repeat', () => {
    const { corrections, dropped } = parseCorrectorReply(
      {
        corrections: [
          c({ span: '前天' }), // not in the message
          c({ explanation: '  ' }),
          c({ suggestion: '昨天' }), // same as the span
          c(),
          c(), // duplicate
        ],
      },
      input,
    );
    expect(corrections).toHaveLength(1);
    expect(dropped).toBe(4);
  });

  it('ignores unknown grammar point ids and fixes odd categories', () => {
    const [only] = parseCorrectorReply(
      {
        corrections: [
          c({ grammarPoint: 'g9-999', category: 'spelling', severity: 'huge' }),
        ],
      },
      input,
    ).corrections;
    expect(only).toMatchObject({
      grammarPoint: null,
      category: 'grammar',
      severity: 'minor',
    });
  });

  it('keeps at most MAX_CORRECTIONS', () => {
    const message = 'abcdefgh';
    const many = [...message].map((ch) =>
      c({ span: ch, suggestion: ch + '!' }),
    );
    const { corrections, dropped } = parseCorrectorReply(
      { corrections: many },
      { message, grammarPoints: [] },
    );
    expect(corrections).toHaveLength(MAX_CORRECTIONS);
    expect(dropped).toBe(8 - MAX_CORRECTIONS);
  });

  it('accepts an empty list', () => {
    expect(parseCorrectorReply({ corrections: [] }, input)).toEqual({
      corrections: [],
      dropped: 0,
    });
  });
});

describe('correctorPrompt', () => {
  it('gives the level, grammar points, context, and message', () => {
    const prompt = correctorPrompt(input);
    expect(prompt).toContain('HSK 1');
    expect(prompt).toContain('g1-020 Negation');
    expect(prompt).toContain('你昨天做什么了？');
    expect(prompt.endsWith('我去学校昨天，我不有钱。')).toBe(true);
    expect(
      correctorPrompt({ ...input, partnerMessage: null, grammarPoints: [] }),
    ).toContain('(none)');
  });
});

describe('correctMessage', () => {
  const fake = (text: string) => {
    const calls: JsonCall[] = [];
    const llm: JsonLlm = {
      async create(params) {
        calls.push(params);
        return {
          content: [{ type: 'text', text }],
          usage: { input_tokens: 1000, output_tokens: 100 },
          stop_reason: 'end_turn',
        };
      },
    };
    return { llm, calls };
  };

  it('calls the corrector model with a schema and returns checked corrections', async () => {
    const { llm, calls } = fake(JSON.stringify({ corrections: [c()] }));
    const out = await correctMessage(input, llm);
    expect(calls[0]).toMatchObject({
      model: CORRECTOR_MODEL,
      output_config: { effort: 'low' },
    });
    expect(calls[0]!.output_config.format.schema).toMatchObject({
      additionalProperties: false,
    });
    expect(out).toMatchObject({
      model: CORRECTOR_MODEL,
      promptVersion: CORRECTOR_PROMPT_VERSION,
      dropped: 0,
    });
    expect(out.corrections).toHaveLength(1);
    // 1000 input + 100 output tokens at Haiku's $0.10 / $0.50 per million.
    expect(out.costUsd).toBeCloseTo(0.00015);
  });

  it('throws a CorrectorError, with the cost, for a reply that isn’t JSON', async () => {
    const error = await correctMessage(
      input,
      fake('{"corrections": [').llm,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CorrectorError);
    expect((error as CorrectorError).costUsd).toBeCloseTo(0.00015);
  });
});
