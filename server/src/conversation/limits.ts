// Conversation limits: learner messages per user per 24 hours, and a
// monthly spending cap across users. Both are counted from `llmcalls`, which
// logs each call before it's made.

import type { ChatLlm, ConversationLimits, JsonLlm } from '@hanyu/shared';
import { LlmCallModel } from '../models/index.js';
import type { UserDocument } from '../models/user.js';

export interface ConversationOptions {
  /** The partner's LLM client; null turns conversations off (no API key). */
  llm: ChatLlm | null;
  /** The corrector's client; without it messages go uncorrected. */
  corrector?: JsonLlm | null;
  /** The analyst's client; without it conversations can't be turned into reports. */
  analyst?: JsonLlm | null;
  /** Messages per user in any 24 hours. */
  dailyLimit: number;
  /** Spending cap across all users per calendar month (UTC). */
  monthlyBudgetUsd: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** What one message may cost (its reply, and later its correction), for checking the budget before a call. */
export const MESSAGE_ESTIMATE_USD = 0.03;
/** What a lesson report may cost, for the same check. */
export const REPORT_ESTIMATE_USD = 0.05;

function monthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Everything the app has spent on conversation calls this month, across users. */
export async function spentThisMonth(now = new Date()): Promise<number> {
  const [spent] = await LlmCallModel.aggregate<{ total: number }>([
    { $match: { createdAt: { $gte: monthStart(now) } } },
    { $group: { _id: null, total: { $sum: '$costUsd' } } },
  ]);
  return spent?.total ?? 0;
}

export async function conversationLimits(
  options: ConversationOptions,
  user: UserDocument,
  now = new Date(),
): Promise<ConversationLimits> {
  const [used, spent] = await Promise.all([
    LlmCallModel.countDocuments({
      userId: user._id,
      role: 'partner',
      createdAt: { $gte: new Date(now.getTime() - DAY_MS) },
    }),
    spentThisMonth(now),
  ]);
  let unavailable: string | null = null;
  if (!options.llm) {
    unavailable = 'Conversations aren’t set up on this server.';
  } else if (used >= options.dailyLimit) {
    unavailable = `You’ve sent all ${options.dailyLimit} messages for the last 24 hours. Try again later.`;
  } else if (spent + MESSAGE_ESTIMATE_USD > options.monthlyBudgetUsd) {
    unavailable =
      'This month’s conversation budget is used up. Conversations resume next month.';
  }
  return { used, dailyLimit: options.dailyLimit, unavailable };
}
