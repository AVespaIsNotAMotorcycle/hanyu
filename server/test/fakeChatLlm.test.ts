import type { ChatCall } from '@hanyu/shared';
import { describe, expect, it } from 'vitest';
import { fakeChatLlm } from './fakeChatLlm.js';

const call = (text: string): ChatCall => ({
  model: 'm',
  max_tokens: 100,
  system: [{ type: 'text', text: 'sys' }],
  tools: [],
  messages: [{ role: 'user', content: text }],
});

describe('fakeChatLlm', () => {
  it('streams each piece, then returns the joined text and tool calls', async () => {
    const { llm, calls } = fakeChatLlm([
      { toolUses: [{ name: 'lookup_word', input: { words: ['茶'] } }] },
      { text: ['你', '好！'], usage: { output_tokens: 7 } },
    ]);
    const first = await llm.stream(call('hi'));
    expect(first.stop_reason).toBe('tool_use');
    expect(first.content).toEqual([
      {
        type: 'tool_use',
        id: 'toolu_1_0',
        name: 'lookup_word',
        input: { words: ['茶'] },
      },
    ]);

    const pieces: string[] = [];
    const second = await llm.stream(call('again'), {
      onText: (t) => pieces.push(t),
    });
    expect(pieces).toEqual(['你', '好！']);
    expect(second.content).toEqual([{ type: 'text', text: '你好！' }]);
    expect(second.stop_reason).toBe('end_turn');
    expect(second.usage).toEqual({ input_tokens: 1000, output_tokens: 7 });
    expect(calls.map((c) => c.messages[0]?.content)).toEqual(['hi', 'again']);
  });

  it('records snapshots of the calls it gets', async () => {
    const { llm, calls } = fakeChatLlm([{ text: ['a'] }]);
    const params = call('first');
    await llm.stream(params);
    params.messages.push({ role: 'assistant', content: 'later' });
    expect(calls[0]?.messages).toHaveLength(1);
  });

  it('fails a scripted call, or one past the end of the script', async () => {
    const { llm } = fakeChatLlm([{ error: new Error('overloaded') }]);
    await expect(llm.stream(call('x'))).rejects.toThrow('overloaded');
    await expect(llm.stream(call('x'))).rejects.toThrow(/no reply for call 2/);
  });

  it('stops streaming when the signal aborts', async () => {
    const { llm } = fakeChatLlm([{ text: ['a', 'b', 'c'] }]);
    const controller = new AbortController();
    const pieces: string[] = [];
    await expect(
      llm.stream(call('x'), {
        signal: controller.signal,
        onText: (t) => {
          pieces.push(t);
          controller.abort();
        },
      }),
    ).rejects.toThrow();
    expect(pieces).toEqual(['a']);
  });
});
