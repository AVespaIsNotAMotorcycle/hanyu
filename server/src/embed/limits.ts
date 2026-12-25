// What anonymous visitors to the embeds may spend: a daily allowance each, by
// IP address, and a monthly budget for all of them together, separate from the
// signed-in budgets.

import type { ChatLlm, JsonLlm } from '@hanyu/shared';
import { ipKeyGenerator } from 'express-rate-limit';
import { monthStart } from '../conversation/limits.js';
import { EmbedCallModel } from '../models/index.js';

export interface EmbedOptions {
  /** Sites allowed to frame the /embed pages, as CSP sources (https://example.com). */
  origins: readonly string[];
  /** The clients for each job; null turns it off (no API key). */
  grader: JsonLlm | null;
  partner: ChatLlm | null;
  /** Without it messages go uncorrected. */
  corrector?: JsonLlm | null;
  /** Gradings and conversation messages per visitor in any 24 hours. */
  gradingDailyLimit: number;
  messageDailyLimit: number;
  /** Spending cap for every embed and visitor together per calendar month (UTC). */
  monthlyBudgetUsd: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** What a call still running, or about to be made, is assumed to cost. */
const CALL_ESTIMATE_USD = 0.03;

/**
 * Counts what each visitor used in the last 24 hours. In memory, so no IP
 * address is ever stored; a restart forgets the counts, and the monthly budget
 * is what bounds the cost. One dyno serves everyone, so one count is enough.
 */
export function createVisitorCounter(windowMs = DAY_MS) {
  const times = new Map<string, number[]>();

  function recent(key: string, now: number): number[] {
    const kept = (times.get(key) ?? []).filter((t) => t > now - windowMs);
    if (kept.length) times.set(key, kept);
    else times.delete(key);
    return kept;
  }

  return {
    used: (key: string, now = Date.now()) => recent(key, now).length,
    /** Counts one use, or returns false if that would pass the limit. */
    take(key: string, limit: number, now = Date.now()): boolean {
      // Forget visitors whose uses have all lapsed.
      for (const other of [...times.keys()]) recent(other, now);
      const uses = recent(key, now);
      if (uses.length >= limit) return false;
      times.set(key, [...uses, now]);
      return true;
    },
  };
}

/** A visitor's key: their address, or their network's for IPv6. */
export const visitorKey = (ip: string | undefined) =>
  ip ? ipKeyGenerator(ip) : 'unknown';

/** Whether this month's embed budget has room for another call. */
export async function embedBudgetLeft(
  monthlyBudgetUsd: number,
  now = new Date(),
): Promise<boolean> {
  const [row] = await EmbedCallModel.aggregate<{
    cost: number;
    pending: number;
  }>([
    { $match: { createdAt: { $gte: monthStart(now) } } },
    {
      $group: {
        _id: null,
        cost: { $sum: '$costUsd' },
        pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
      },
    },
  ]);
  const spent = (row?.cost ?? 0) + (row?.pending ?? 0) * CALL_ESTIMATE_USD;
  return spent + CALL_ESTIMATE_USD <= monthlyBudgetUsd;
}
