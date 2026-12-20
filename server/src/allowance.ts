import { TYPICAL_MESSAGE_USD, type AiAllowance } from '@hanyu/shared';
import { config } from './config.js';
import { LlmCallModel, TranslationGradingModel } from './models/index.js';
import type { UserDocument } from './models/user.js';
import { userPlan } from './plans.js';

/** What a call still running is assumed to cost, so a burst can't outrun the allowance. */
const PENDING_ESTIMATE_USD = 0.03;

function monthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function nextMonthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/**
 * What a user's AI calls (conversation and grading, both logged with their
 * cost) have cost, from `since` on, counting calls still pending at an estimate.
 */
export async function aiSpend(user: UserDocument, since: Date | null) {
  const match = {
    userId: user._id,
    ...(since ? { createdAt: { $gte: since } } : {}),
  };
  const group = {
    $group: {
      _id: null,
      cost: { $sum: '$costUsd' },
      pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
    },
  };
  const rows = await Promise.all(
    [LlmCallModel, TranslationGradingModel].map((model) =>
      model.aggregate<{ cost: number; pending: number }>([
        { $match: match },
        group,
      ]),
    ),
  );
  return rows.reduce(
    (total, [row]) =>
      total + (row?.cost ?? 0) + (row?.pending ?? 0) * PENDING_ESTIMATE_USD,
    0,
  );
}

const MONTH_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
});

/**
 * The user's AI allowance. Free accounts get a one-time trial once their email
 * is verified (which keeps throwaway signups from draining it); paid accounts
 * get a monthly allowance. Measured in dollars of actual cost, the same unit
 * the monthly budgets use. Unlimited while plans aren't enforced.
 */
export async function aiAllowance(
  user: UserDocument,
  now = new Date(),
): Promise<AiAllowance> {
  const plan = userPlan(user.plan, now);
  if (!plan.enforced) {
    return {
      period: 'unlimited',
      allowanceUsd: 0,
      spentUsd: 0,
      remainingUsd: 0,
      renewsAt: null,
      blocked: null,
      messagesLeft: 0,
    };
  }
  const trial = !plan.paid;
  const allowanceUsd = trial
    ? config.plans.freeTrialUsd
    : plan.kind === 'lifetime'
      ? config.plans.lifetimeMonthlyUsd
      : config.plans.plusMonthlyUsd;
  const spentUsd = await aiSpend(user, trial ? null : monthStart(now));
  const remainingUsd = Math.max(0, allowanceUsd - spentUsd);

  let blocked: string | null = null;
  if (trial && !user.emailVerifiedAt) {
    blocked = 'Verify your email address to try the AI features.';
  } else if (remainingUsd <= 0) {
    blocked = trial
      ? 'You’ve used your free AI trial. Plus includes a monthly AI allowance.'
      : `You’ve used this month’s AI allowance. It renews on ${MONTH_FORMAT.format(nextMonthStart(now))}.`;
  }
  return {
    period: trial ? 'trial' : 'monthly',
    allowanceUsd,
    spentUsd: Math.round(spentUsd * 1e4) / 1e4,
    remainingUsd: Math.round(remainingUsd * 1e4) / 1e4,
    renewsAt: trial ? null : nextMonthStart(now).toISOString(),
    blocked,
    messagesLeft: Math.floor(remainingUsd / TYPICAL_MESSAGE_USD),
  };
}
