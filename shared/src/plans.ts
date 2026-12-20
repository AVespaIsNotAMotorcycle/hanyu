// Plans and what they unlock. The free plan keeps every level's flashcards
// (pinyin and handwriting) and the reading, listening, and translation
// exercises up to FREE_CONTENT_MAX_LEVEL, with a small one-time taste of the
// AI features. A paid plan unlocks the exercises above that level and a
// monthly AI allowance. Both sides of the API use these rules.

/**
 * `free`; `subscription` (until `expiresAt`, which the billing provider keeps
 * extending); `lifetime` (never expires); `granted` (by hand, for the owner,
 * testers, and reviewers; optionally expires).
 */
export type PlanKind = 'free' | 'subscription' | 'lifetime' | 'granted';

export const PLAN_KINDS: readonly PlanKind[] = [
  'free',
  'subscription',
  'lifetime',
  'granted',
];

/** Reading, listening, and translate exercises up to this HSK level are free. */
export const FREE_CONTENT_MAX_LEVEL = 2;

export interface UserPlan {
  kind: PlanKind;
  /** ISO time a subscription or grant ends; null if it doesn't. */
  expiresAt: string | null;
  /** Whether the plan is paid and in force now. */
  paid: boolean;
  /**
   * Whether this server limits free accounts at all. Off until billing
   * exists, so nobody is locked out of something they can't buy yet.
   */
  enforced: boolean;
}

export function isPaidPlan(
  plan: { kind: PlanKind; expiresAt?: Date | string | null },
  now = new Date(),
): boolean {
  if (plan.kind === 'free') return false;
  if (plan.kind === 'lifetime' || !plan.expiresAt) return true;
  return new Date(plan.expiresAt).getTime() > now.getTime();
}

/**
 * The HSK level an exercise ID belongs to: passages `p3-0001`, listening
 * `l3-0001`, Translate `t3-0001`. Null for anything else.
 */
export function exerciseLevel(id: string): number | null {
  const match = /^[plt](\d)-/.exec(id);
  return match ? Number(match[1]) : null;
}

/** The level a recorded clip's content belongs to (words are free at every level). */
export function audioKeyLevel(key: string): number | null {
  const match = /^(?:passage|listening):([plt]\d-[^:]*)/.exec(key);
  return match ? exerciseLevel(match[1]!) : null;
}

/** Whether a free account is shut out of content at this level. */
export function levelLocked(
  plan: Pick<UserPlan, 'paid' | 'enforced'> | undefined,
  level: number | null,
): boolean {
  if (!plan || !plan.enforced || plan.paid) return false;
  return level !== null && level > FREE_CONTENT_MAX_LEVEL;
}

/** Whether a free account may use the exercise with this ID. */
export function exerciseLocked(
  plan: Pick<UserPlan, 'paid' | 'enforced'> | undefined,
  id: string,
): boolean {
  return levelLocked(plan, exerciseLevel(id));
}

/** Error code on a 402 response for locked content or an exhausted allowance. */
export const PLUS_REQUIRED = 'plus-required';

/** GET /api/allowance: the user's AI allowance, spent in dollars of actual cost. */
export interface AiAllowance {
  /** `trial`: a one-time amount for free accounts. `monthly`: renews each month. */
  period: 'trial' | 'monthly' | 'unlimited';
  allowanceUsd: number;
  spentUsd: number;
  remainingUsd: number;
  /** ISO time a monthly allowance renews; null otherwise. */
  renewsAt: string | null;
  /** Why the AI features are closed to this user right now, or null. */
  blocked: string | null;
  /** Roughly how many conversation messages the remainder buys. */
  messagesLeft: number;
}

/** Typical cost of one conversation message (reply and correction), from the partner eval. */
export const TYPICAL_MESSAGE_USD = 0.0163;
