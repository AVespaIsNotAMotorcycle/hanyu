// Conversation limits: learner messages per user per 24 hours, and a
// monthly spending cap across users. Both are counted from `llmcalls`, which
// logs each call before it's made.

import type {
  ChatLlm,
  ConversationLimits,
  JsonLlm,
  UsageRow,
} from '@hanyu/shared';
import { aiAllowance } from '../allowance.js';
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

export function monthStart(now: Date) {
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

export const DAY_WINDOW_MS = DAY_MS;

export async function conversationLimits(
  options: ConversationOptions,
  user: UserDocument,
  now = new Date(),
): Promise<ConversationLimits> {
  const [used, spent, allowance] = await Promise.all([
    LlmCallModel.countDocuments({
      userId: user._id,
      role: 'partner',
      createdAt: { $gte: new Date(now.getTime() - DAY_MS) },
    }),
    spentThisMonth(now),
    aiAllowance(user, now),
  ]);
  let unavailable: string | null = null;
  if (!options.llm) {
    unavailable = 'Conversations aren’t set up on this server.';
  } else if (used >= options.dailyLimit) {
    unavailable = `You’ve sent all ${options.dailyLimit} messages for the last 24 hours. Try again later.`;
  } else if (spent + MESSAGE_ESTIMATE_USD > options.monthlyBudgetUsd) {
    unavailable =
      'This month’s conversation budget is used up. Conversations resume next month.';
  } else if (allowance.blocked) {
    unavailable = allowance.blocked;
  }
  return {
    used,
    dailyLimit: options.dailyLimit,
    unavailable,
    ...(unavailable !== null &&
      unavailable === allowance.blocked && { allowanceBlocked: true }),
  };
}

/** A user's calls since the start of the month, by role and model. */
export async function monthlyUsage(
  user: UserDocument,
  now = new Date(),
): Promise<UsageRow[]> {
  const rows = await LlmCallModel.aggregate<{
    _id: { role: UsageRow['role']; model: string };
    calls: number;
    failed: number;
    costUsd: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    latencySum: number;
    latencyCount: number;
  }>([
    { $match: { userId: user._id, createdAt: { $gte: monthStart(now) } } },
    {
      $group: {
        _id: { role: '$role', model: '$model' },
        calls: { $sum: 1 },
        failed: {
          $sum: { $cond: [{ $in: ['$status', ['failed', 'aborted']] }, 1, 0] },
        },
        costUsd: { $sum: '$costUsd' },
        inputTokens: { $sum: { $ifNull: ['$usage.inputTokens', 0] } },
        outputTokens: { $sum: { $ifNull: ['$usage.outputTokens', 0] } },
        cacheReadTokens: { $sum: { $ifNull: ['$usage.cacheReadTokens', 0] } },
        latencySum: { $sum: { $ifNull: ['$usage.latencyMs', 0] } },
        latencyCount: {
          $sum: { $cond: [{ $gt: ['$usage.latencyMs', 0] }, 1, 0] },
        },
      },
    },
    { $sort: { '_id.role': 1, '_id.model': 1 } },
  ]);
  return rows.map((r) => ({
    role: r._id.role,
    model: r._id.model,
    calls: r.calls,
    failed: r.failed,
    costUsd: Math.round(r.costUsd * 1e6) / 1e6,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    cacheReadTokens: r.cacheReadTokens,
    avgLatencyMs: r.latencyCount
      ? Math.round(r.latencySum / r.latencyCount)
      : null,
  }));
}
