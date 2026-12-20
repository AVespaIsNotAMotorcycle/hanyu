import { describe, expect, it } from 'vitest';
import {
  createStreamParser,
  encodeStreamEvent,
  type ConversationStreamEvent,
} from './conversation.js';

describe('the conversation event stream', () => {
  const events: ConversationStreamEvent[] = [
    { type: 'delta', text: '你好' },
    { type: 'delta', text: '，line\nbreak "quoted"' },
    { type: 'error', error: 'Nope' },
  ];
  const wire = events.map(encodeStreamEvent).join('');

  it('round-trips events, however the chunks are cut', () => {
    for (const size of [1, 2, 5, 17, wire.length]) {
      const got: ConversationStreamEvent[] = [];
      const parser = createStreamParser((e) => got.push(e));
      for (let i = 0; i < wire.length; i += size) {
        parser.push(wire.slice(i, i + size));
      }
      expect(got, `chunks of ${size}`).toEqual(events);
    }
  });

  it('ignores keep-alive comments and waits for a complete event', () => {
    const got: ConversationStreamEvent[] = [];
    const parser = createStreamParser((e) => got.push(e));
    parser.push(': ping\n\n');
    parser.push('data: {"type":"delta",');
    expect(got).toEqual([]);
    parser.push('"text":"x"}\r\n\r\n: ping\n\n');
    expect(got).toEqual([{ type: 'delta', text: 'x' }]);
  });
});
