// The slice of the Anthropic Messages API that conversations use: a streamed,
// tool-calling chat, typed structurally (like `JsonLlm` for grading) so this
// package needs no SDK. The server passes an adapter over the real client;
// tests pass a script.

import type { JsonSchema, LlmUsage } from './llm.js';

export interface ChatTool {
  name: string;
  description: string;
  input_schema: JsonSchema;
  /** Guarantees the model's input matches the schema. */
  strict: true;
}

export interface ChatTextBlock {
  type: 'text';
  text: string;
}

export interface ChatToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: unknown;
}

export interface ChatToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

/**
 * Other blocks the model returns (thinking). They go back to the API
 * unchanged on the next round of a tool loop, so they pass through untyped.
 */
export interface ChatOtherBlock {
  type: string;
  [key: string]: unknown;
}

export type ChatBlock =
  ChatTextBlock | ChatToolUseBlock | ChatToolResultBlock | ChatOtherBlock;

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string | ChatBlock[];
}

export interface ChatCall {
  model: string;
  max_tokens: number;
  /** One block per part, so the stable part can carry a cache breakpoint. */
  system: {
    type: 'text';
    text: string;
    cache_control?: { type: 'ephemeral' };
  }[];
  tools: ChatTool[];
  messages: ChatMessage[];
  /** Caches the request up to its last block, so each round reuses the last. */
  cache_control?: { type: 'ephemeral' };
  thinking?: { type: 'adaptive' };
  output_config?: { effort: 'low' | 'medium' | 'high' };
}

export interface ChatReply {
  content: readonly ChatBlock[];
  /** `tool_use` means the tool results go back for another round. */
  stop_reason: string | null;
  usage: LlmUsage;
}

export interface ChatStreamOptions {
  /** Called with each piece of text as it arrives. */
  onText?: (text: string) => void;
  /** Aborts the request (the client went away). */
  signal?: AbortSignal;
}

export interface ChatLlm {
  /** One model call, streamed; resolves with the whole reply. */
  stream(params: ChatCall, options?: ChatStreamOptions): Promise<ChatReply>;
}

export function isTextBlock(block: ChatBlock): block is ChatTextBlock {
  return block.type === 'text' && typeof block.text === 'string';
}

export function isToolUseBlock(block: ChatBlock): block is ChatToolUseBlock {
  return block.type === 'tool_use';
}
