import {
  audioKeyLevel,
  exerciseLocked,
  isPaidPlan,
  levelLocked,
  type PlanKind,
  type UserPlan,
} from '@hanyu/shared';
import type { UserDocument } from './models/user.js';
import { config } from './config.js';

/** A user's plan as the API shows it. */
export function userPlan(
  plan: { kind?: string | null; expiresAt?: Date | null } | null | undefined,
  now = new Date(),
): UserPlan {
  const kind = (plan?.kind ?? 'free') as PlanKind;
  return {
    kind,
    expiresAt: plan?.expiresAt ? plan.expiresAt.toISOString() : null,
    paid: isPaidPlan({ kind, expiresAt: plan?.expiresAt }, now),
    enforced: config.plans.enforced,
  };
}

/** A client error that tells the app to offer the paid plan. */
export function plusRequired(message: string) {
  return Object.assign(new Error(message), {
    status: 402,
    expose: true,
    code: 'plus-required',
  });
}

const LOCKED = 'This exercise is part of the paid plan.';

/** Throws 402 if a free account asks for an exercise above the free levels. */
export function assertExerciseAccess(user: UserDocument, id: string) {
  if (exerciseLocked(userPlan(user.plan), id)) throw plusRequired(LOCKED);
}

/** The same for a recorded clip of an exercise (word clips are free). */
export function assertAudioAccess(user: UserDocument, key: string) {
  if (levelLocked(userPlan(user.plan), audioKeyLevel(key))) {
    throw plusRequired(LOCKED);
  }
}
