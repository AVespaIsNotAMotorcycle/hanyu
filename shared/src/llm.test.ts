import { describe, expect, it } from 'vitest';
import { costOf, HAIKU, pricingFor, SONNET } from './llm.js';

const usage = {
  input_tokens: 1000,
  output_tokens: 200,
  cache_creation_input_tokens: 4000,
  cache_read_input_tokens: 10_000,
};

describe('costOf', () => {
  it('prices Sonnet by default', () => {
    // 1000×$2 + 200×$10 + 4000×$2.50 + 10000×$0.10, per million.
    expect(costOf(usage)).toBeCloseTo(0.015);
    expect(costOf(usage, SONNET)).toBe(costOf(usage));
  });

  it('prices Haiku at its own rates', () => {
    // 1000×$0.10 + 200×$0.50 + 4000×$0.125 + 10000×$0.01, per million.
    expect(costOf(usage, HAIKU)).toBeCloseTo(0.0008);
  });

  it('refuses a model it has no prices for', () => {
    expect(() => costOf(usage, 'claude-unknown')).toThrow(/No prices/);
    expect(() => pricingFor('gpt')).toThrow();
  });
});
