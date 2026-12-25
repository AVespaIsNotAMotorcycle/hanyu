// Correcting a learner message, alongside the partner's reply. A failure
// here never fails the conversation: the message just goes without
// corrections.

import {
  CORRECTOR_MODEL,
  CORRECTOR_PROMPT_VERSION,
  correctMessage,
  CorrectorError,
  type Correction,
  type CorrectionInput,
  type ConversationScenario,
  type JsonLlm,
  type TurnUsage,
} from '@hanyu/shared';
import type { Types } from 'mongoose';
import { LlmCallModel } from '../models/index.js';
import type { ContentIndex } from './content.js';

export interface CorrectorRequest {
  llm: JsonLlm;
  userId: Types.ObjectId;
  conversationId: Types.ObjectId;
  scenario: ConversationScenario;
  content: Pick<ContentIndex, 'grammarById'>;
  message: string;
  /** What the partner said last. */
  partnerMessage: string | null;
}

/** What the corrector is told about a message in a scenario. */
export function correctorInput(
  scenario: Pick<ConversationScenario, 'level' | 'grammarTargets'>,
  content: Pick<ContentIndex, 'grammarById'>,
  message: string,
  partnerMessage: string | null,
): CorrectionInput {
  return {
    message,
    partnerMessage,
    level: scenario.level,
    grammarPoints: scenario.grammarTargets.flatMap((id) => {
      const point = content.grammarById.get(id);
      return point ? [{ id, title: point.title }] : [];
    }),
  };
}

/**
 * The mistakes in a message, or null if the call failed. Logged in
 * `llmcalls` before and after, like every conversation call.
 */
export async function runCorrector({
  llm,
  userId,
  conversationId,
  scenario,
  content,
  message,
  partnerMessage,
}: CorrectorRequest): Promise<Correction[] | null> {
  const call = await LlmCallModel.create({
    userId,
    conversationId,
    role: 'corrector',
    model: CORRECTOR_MODEL,
    promptVersion: CORRECTOR_PROMPT_VERSION,
    status: 'pending',
  });
  const started = Date.now();
  try {
    const out = await correctMessage(
      correctorInput(scenario, content, message, partnerMessage),
      llm,
    );
    const usage: TurnUsage = {
      model: out.model,
      calls: 1,
      inputTokens: out.usage.input_tokens,
      outputTokens: out.usage.output_tokens,
      cacheReadTokens: out.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: out.usage.cache_creation_input_tokens ?? 0,
      costUsd: out.costUsd,
      latencyMs: Date.now() - started,
      ttftMs: null,
    };
    call.set({ status: 'ok', usage, costUsd: out.costUsd });
    await call.save();
    return out.corrections;
  } catch (error) {
    console.error('Conversation correction failed:', error);
    call.set({
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      costUsd: error instanceof CorrectorError ? error.costUsd : 0,
    });
    await call.save().catch(() => {});
    return null;
  }
}
