import type { ConversationTurn } from '@hanyu/shared';
import { describe, expect, it } from 'vitest';
import {
  PartnerError,
  runPartner,
  toMessages,
} from '../src/conversation/partner.js';
import { partnerSystem } from '../src/conversation/prompt.js';
import { ctx, scenario } from './conversationFixtures.js';
import { fakeChatLlm } from './fakeChatLlm.js';

const history: Pick<ConversationTurn, 'role' | 'text'>[] = [
  { role: 'partner', text: '你好！你想喝什么？' },
  { role: 'learner', text: '我想喝茶。' },
];

const run = (
  script: Parameters<typeof fakeChatLlm>[0],
  extra: Partial<Parameters<typeof runPartner>[0]> = {},
) => {
  const fake = fakeChatLlm(script);
  return {
    ...fake,
    done: runPartner({
      llm: fake.llm,
      ctx,
      scenario,
      history,
      ...extra,
    }),
  };
};

describe('toMessages', () => {
  it('starts with a user message and maps the roles', () => {
    expect(toMessages(history)).toEqual([
      { role: 'user', content: '[The chat has started.]' },
      { role: 'assistant', content: '你好！你想喝什么？' },
      { role: 'user', content: '我想喝茶。' },
    ]);
  });
});

describe('partnerSystem', () => {
  const system = partnerSystem(scenario, ctx.content);

  it('has the rules, then the scenario with its grammar targets', () => {
    expect(system).toHaveLength(2);
    expect(system[0]!.text).toMatch(/never do/);
    const text = system[1]!.text;
    expect(text).toContain('Scenario: Drinks');
    expect(text).toContain('HSK level 2');
    expect(text).toContain('g2-001 Comparisons with 比');
    expect(text).toContain('You work at a tea shop.');
    expect(text).toContain('Names you may use: 小明');
    expect(text).toContain('你好！你想喝什么？');
  });

  it('holds nothing that varies by learner, so it can be cached', () => {
    // The learner's vocabulary reaches the model only through tools.
    expect(JSON.stringify(system)).not.toContain('hsk30-');
    expect(system).toEqual(partnerSystem(scenario, ctx.content));
  });
});

describe('runPartner', () => {
  it('streams a reply that needs no tools', async () => {
    const pieces: string[] = [];
    const { done, calls } = run(
      [{ text: ['好的！', '你要几杯？'], usage: { input_tokens: 3000 } }],
      { onText: (t) => pieces.push(t) },
    );
    const reply = await done;
    expect(pieces).toEqual(['好的！', '你要几杯？']);
    expect(reply.text).toBe('好的！你要几杯？');
    expect(reply.toolCalls).toEqual([]);
    expect(reply.usage).toMatchObject({
      model: 'claude-sonnet-5-5',
      calls: 1,
      inputTokens: 3000,
      outputTokens: 100,
    });
    // 3000 input + 100 output tokens at $2 / $10 per million.
    expect(reply.usage.costUsd).toBeCloseTo(0.007);
    expect(reply.usage.ttftMs).not.toBeNull();

    const call = calls[0]!;
    expect(call.model).toBe('claude-sonnet-5-5');
    expect(call.cache_control).toEqual({ type: 'ephemeral' });
    expect(call.tools.map((t) => t.name)).toContain('get_known_vocabulary');
    expect(call.messages.at(-1)).toEqual({
      role: 'user',
      content: '我想喝茶。',
    });
  });

  it('runs tools and sends their results back with the model’s own blocks', async () => {
    const tools: string[] = [];
    const { done, calls } = run(
      [
        {
          toolUses: [
            { name: 'get_known_vocabulary', input: { scope: 'learned' } },
            { name: 'lookup_word', input: { words: ['水'] } },
          ],
          usage: { cache_creation_input_tokens: 2000 },
        },
        { text: ['你喝茶吗？'], usage: { cache_read_input_tokens: 2000 } },
      ],
      { onTool: (t) => tools.push(t.summary) },
    );
    const reply = await done;

    expect(reply.text).toBe('你喝茶吗？');
    expect(reply.toolCalls.map((t) => [t.name, t.ok])).toEqual([
      ['get_known_vocabulary', true],
      ['lookup_word', true],
    ]);
    expect(tools).toEqual(['3 learned words', 'Looked up 水']);
    expect(reply.usage).toMatchObject({
      calls: 2,
      cacheWriteTokens: 2000,
      cacheReadTokens: 2000,
    });

    // Round two carries the assistant's tool calls and one user message of results.
    const second = calls[1]!.messages;
    const assistant = second.at(-2)!;
    const results = second.at(-1)!;
    expect(assistant.role).toBe('assistant');
    expect(results.role).toBe('user');
    const blocks = results.content as {
      tool_use_id: string;
      content: string;
    }[];
    expect(blocks.map((b) => b.tool_use_id)).toEqual([
      'toolu_1_0',
      'toolu_1_1',
    ]);
    expect(JSON.parse(blocks[0]!.content).total).toBe(3);
  });

  it('tells the model when a tool rejects its input, and lets it go on', async () => {
    const { done, calls } = run([
      { toolUses: [{ name: 'get_known_vocabulary', input: { scope: 'all' } }] },
      { text: ['你好！'] },
    ]);
    const reply = await done;
    expect(reply.toolCalls[0]).toMatchObject({ ok: false });
    const result = (
      calls[1]!.messages.at(-1)!.content as Record<string, unknown>[]
    )[0]!;
    expect(result.is_error).toBe(true);
  });

  it('fails with the usage so far when the model refuses or is cut off', async () => {
    for (const [stopReason, kind] of [
      ['refusal', 'refusal'],
      ['max_tokens', 'truncated'],
    ] as const) {
      const error = await run([{ text: ['…'], stopReason }]).done.catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(PartnerError);
      expect(error).toMatchObject({ kind });
      expect((error as PartnerError).usage?.calls).toBe(1);
    }
  });

  it('fails on an empty reply', async () => {
    await expect(run([{ text: ['  '] }]).done).rejects.toMatchObject({
      kind: 'empty',
    });
  });

  it('wraps a failed call, keeping the cause', async () => {
    const cause = new Error('overloaded');
    const error = await run([{ error: cause }]).done.catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'failed', cause });
  });

  it('stops after too many rounds of tools', async () => {
    const loop = { toolUses: [{ name: 'get_learner_errors', input: {} }] };
    await expect(run(Array(7).fill(loop)).done).rejects.toMatchObject({
      kind: 'rounds',
      usage: { calls: 6 },
    });
  });

  it('stops when the request is aborted', async () => {
    const controller = new AbortController();
    const { done } = run([{ text: ['你', '好'] }], {
      signal: controller.signal,
      onText: () => controller.abort(),
    });
    await expect(done).rejects.toMatchObject({ kind: 'failed' });
  });
});
