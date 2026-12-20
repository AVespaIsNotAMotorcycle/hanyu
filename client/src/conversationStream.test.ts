import { encodeStreamEvent, type ConversationStreamEvent } from '@hanyu/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { streamTurn } from './conversationStream';

function respond(chunks: string[], init: ResponseInit = { status: 200 }) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, init)),
  );
}

afterEach(() => vi.unstubAllGlobals());

const wire = (events: ConversationStreamEvent[]) =>
  events.map(encodeStreamEvent).join('');

describe('streamTurn', () => {
  it('posts the message and delivers each event, however the bytes are cut', async () => {
    const events: ConversationStreamEvent[] = [
      { type: 'delta', text: '你好' },
      { type: 'delta', text: '！' },
      {
        type: 'done',
        turn: {
          _id: 't',
          conversationId: 'c',
          index: 2,
          role: 'partner',
          text: '你好！',
          corrections: [],
          correctionStatus: null,
          toolCalls: [],
          usage: null,
          createdAt: '2026-12-20T00:00:00Z',
        },
        limits: { used: 1, dailyLimit: 15, unavailable: null },
      },
    ];
    // Cut in the middle of a multi-byte character's event.
    const text = wire(events);
    respond([text.slice(0, 20), text.slice(20, 33), text.slice(33)]);
    const got: ConversationStreamEvent[] = [];
    await streamTurn('abc', '我想喝茶', (e) => got.push(e));
    expect(got).toEqual(events);

    const [path, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(path).toBe('/api/conversations/abc/turns');
    expect(init).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ text: '我想喝茶' }),
    });
  });

  it('decodes a character split across chunks', async () => {
    const bytes = new TextEncoder().encode(
      wire([{ type: 'error', error: '失败' }]),
    );
    const cut = bytes.indexOf(0xe5) + 1; // inside 失
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(bytes.slice(0, cut));
                c.enqueue(bytes.slice(cut));
                c.close();
              },
            }),
          ),
      ),
    );
    const got: ConversationStreamEvent[] = [];
    await streamTurn('abc', 'x', (e) => got.push(e));
    expect(got).toEqual([{ type: 'error', error: '失败' }]);
  });

  it('throws the server’s message when it refuses the message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'You’ve sent all 15' }), {
            status: 429,
          }),
      ),
    );
    const error = await streamTurn('abc', 'x', () => {}).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, message: 'You’ve sent all 15' });
  });

  it('throws when the stream ends before the reply is done', async () => {
    respond([wire([{ type: 'delta', text: '你' }])]);
    await expect(streamTurn('abc', 'x', () => {})).rejects.toThrow(
      /connection was lost/,
    );
  });

  it('stops reading when the handler throws', async () => {
    respond([wire([{ type: 'delta', text: '你' }]), 'never read']);
    await expect(
      streamTurn('abc', 'x', () => {
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
  });
});
