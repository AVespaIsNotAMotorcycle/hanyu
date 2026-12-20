import type Anthropic from '@anthropic-ai/sdk';
import type { ChatBlock, ChatLlm } from '@hanyu/shared';

/** Adapts the Anthropic client to the streamed chat interface. */
export function anthropicChat(client: Anthropic): ChatLlm {
  return {
    async stream(params, { onText, signal } = {}) {
      // Our structural types match the API's request; the SDK's own are stricter.
      const stream = client.messages.stream(
        params as unknown as Anthropic.MessageStreamParams,
        { signal },
      );
      if (onText) stream.on('text', onText);
      const message = await stream.finalMessage();
      return {
        content: message.content as unknown as ChatBlock[],
        stop_reason: message.stop_reason,
        usage: message.usage,
      };
    },
  };
}
