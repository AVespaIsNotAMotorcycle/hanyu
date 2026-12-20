// The partner's reply: a streamed model call that may call tools (reading
// the learner's vocabulary, the grammar points) and then write the reply.
// Each round is one call; tool results go back in a single user message, and
// the model's own blocks (including thinking) are replayed unchanged.

import {
  costOf,
  isTextBlock,
  isToolUseBlock,
  SONNET,
  type ChatBlock,
  type ChatLlm,
  type ChatMessage,
  type ChatToolResultBlock,
  type ConversationScenario,
  type ConversationTurn,
  type LlmUsage,
  type ToolCallRecord,
  type TurnUsage,
} from '@hanyu/shared';
import { PARTNER_PROMPT_VERSION, partnerSystem } from './prompt.js';
import { CONVERSATION_TOOLS, runTool, type ToolContext } from './tools.js';

export const PARTNER_MODEL = SONNET;
export { PARTNER_PROMPT_VERSION };

/** Rounds of tool calls before the partner must answer. */
const MAX_ROUNDS = 6;
/** Replies are short; the rest is room for thinking. */
const MAX_TOKENS = 2048;

/** The partner's reply failed. Carries what the calls cost so far. */
export class PartnerError extends Error {
  constructor(
    message: string,
    readonly kind: 'refusal' | 'truncated' | 'empty' | 'rounds' | 'failed',
    readonly usage: TurnUsage | null,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export interface PartnerRequest {
  llm: ChatLlm;
  ctx: ToolContext;
  scenario: ConversationScenario;
  /** The conversation so far, ending with the learner's new message. */
  history: readonly Pick<ConversationTurn, 'role' | 'text'>[];
  signal?: AbortSignal;
  /** Each piece of the reply as it streams. */
  onText?: (text: string) => void;
  /** Each tool call, once it has run. */
  onTool?: (tool: ToolCallRecord) => void;
}

export interface PartnerReply {
  text: string;
  toolCalls: ToolCallRecord[];
  usage: TurnUsage;
}

/** The API wants a user message first; the partner's opening comes before any. */
const START = '[The chat has started.]';

export function toMessages(history: PartnerRequest['history']): ChatMessage[] {
  return [
    { role: 'user', content: START },
    ...history.map((turn): ChatMessage => ({
      role: turn.role === 'learner' ? 'user' : 'assistant',
      content: turn.text,
    })),
  ];
}

export async function runPartner({
  llm,
  ctx,
  scenario,
  history,
  signal,
  onText,
  onTool,
}: PartnerRequest): Promise<PartnerReply> {
  const system = partnerSystem(scenario, ctx.content);
  const messages = toMessages(history);
  const toolCalls: ToolCallRecord[] = [];
  const totals: LlmUsage & { calls: number } = {
    calls: 0,
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };
  const started = Date.now();
  let firstText: number | null = null;
  let text = '';

  const usage = (): TurnUsage => ({
    model: PARTNER_MODEL,
    calls: totals.calls,
    inputTokens: totals.input_tokens,
    outputTokens: totals.output_tokens,
    cacheReadTokens: totals.cache_read_input_tokens ?? 0,
    cacheWriteTokens: totals.cache_creation_input_tokens ?? 0,
    costUsd: costOf(totals),
    latencyMs: Date.now() - started,
    ttftMs: firstText === null ? null : firstText - started,
  });
  const fail = (message: string, kind: PartnerError['kind'], cause?: unknown) =>
    new PartnerError(message, kind, usage(), { cause });

  for (let round = 0; round < MAX_ROUNDS; round++) {
    let reply;
    try {
      reply = await llm.stream(
        {
          model: PARTNER_MODEL,
          max_tokens: MAX_TOKENS,
          system,
          tools: CONVERSATION_TOOLS,
          messages,
          cache_control: { type: 'ephemeral' },
          thinking: { type: 'adaptive' },
          output_config: { effort: 'low' },
        },
        {
          signal,
          onText(piece) {
            firstText ??= Date.now();
            text += piece;
            onText?.(piece);
          },
        },
      );
    } catch (error) {
      throw fail('The partner’s model call failed', 'failed', error);
    }
    totals.calls++;
    totals.input_tokens += reply.usage.input_tokens;
    totals.output_tokens += reply.usage.output_tokens;
    totals.cache_creation_input_tokens! +=
      reply.usage.cache_creation_input_tokens ?? 0;
    totals.cache_read_input_tokens! += reply.usage.cache_read_input_tokens ?? 0;

    if (reply.stop_reason === 'refusal') {
      throw fail('The model declined to reply', 'refusal');
    }
    if (reply.stop_reason === 'max_tokens') {
      throw fail('The reply was cut off', 'truncated');
    }

    const toolUses = reply.content.filter(isToolUseBlock);
    if (toolUses.length === 0) {
      const final = reply.content
        .filter(isTextBlock)
        .map((b) => b.text)
        .join('')
        .trim();
      // What was streamed is what's kept: text from earlier rounds (written
      // before a tool call) comes first.
      text = text.trim();
      if (!final || !text) throw fail('The reply was empty', 'empty');
      return { text, toolCalls, usage: usage() };
    }

    messages.push({ role: 'assistant', content: [...reply.content] });
    const results: ChatToolResultBlock[] = toolUses.map((use) => {
      const result = runTool(ctx, use.name, use.input);
      const record: ToolCallRecord = {
        name: use.name,
        input: use.input,
        summary: result.summary,
        ok: !result.isError,
      };
      toolCalls.push(record);
      onTool?.(record);
      return {
        type: 'tool_result',
        tool_use_id: use.id,
        content: result.content,
        ...(result.isError ? { is_error: true } : {}),
      };
    });
    messages.push({ role: 'user', content: results as ChatBlock[] });
  }
  throw fail('The partner kept calling tools', 'rounds');
}
