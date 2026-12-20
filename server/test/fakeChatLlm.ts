import type {
  ChatBlock,
  ChatCall,
  ChatLlm,
  ChatReply,
  LlmUsage,
} from '@hanyu/shared';

/** One scripted model call: what it streams, and which tools it calls. */
export interface ScriptedReply {
  /** Text pieces, streamed in order, then joined into the reply's text block. */
  text?: string[];
  toolUses?: { name: string; input: unknown }[];
  usage?: Partial<LlmUsage>;
  stopReason?: string;
  /** Fail the call with this instead. */
  error?: Error;
}

/**
 * A `ChatLlm` that plays back a script, one reply per call, and records the
 * parameters it was called with (snapshots, since a tool loop appends to the
 * same message list). Stops at an aborted signal like the real client.
 */
export function fakeChatLlm(script: readonly ScriptedReply[]) {
  const calls: ChatCall[] = [];
  const llm: ChatLlm = {
    async stream(params, { onText, signal } = {}) {
      calls.push(structuredClone(params));
      const reply = script[calls.length - 1];
      if (!reply) {
        throw new Error(`The script has no reply for call ${calls.length}`);
      }
      if (reply.error) throw reply.error;
      for (const piece of reply.text ?? []) {
        signal?.throwIfAborted();
        onText?.(piece);
        // Let a caller abort between pieces.
        await Promise.resolve();
      }
      signal?.throwIfAborted();
      const content: ChatBlock[] = [];
      if (reply.text?.length) {
        content.push({ type: 'text', text: reply.text.join('') });
      }
      for (const [i, use] of (reply.toolUses ?? []).entries()) {
        content.push({
          type: 'tool_use',
          id: `toolu_${calls.length}_${i}`,
          name: use.name,
          input: use.input,
        });
      }
      return {
        content,
        stop_reason:
          reply.stopReason ??
          (reply.toolUses?.length ? 'tool_use' : 'end_turn'),
        usage: { input_tokens: 1000, output_tokens: 100, ...reply.usage },
      } satisfies ChatReply;
    },
  };
  return { llm, calls };
}
