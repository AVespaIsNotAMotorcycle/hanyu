import { createHash, randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { AuthTokenModel, type TokenPurpose } from '../models/authToken.js';

const HOUR_MS = 60 * 60 * 1000;
export const TOKEN_TTL_MS: Record<TokenPurpose, number> = {
  'verify-email': 24 * HOUR_MS,
  'reset-password': HOUR_MS,
};
/** A new link can't be requested more often than this, per user and purpose. */
export const TOKEN_COOLDOWN_MS = 60 * 1000;

const hash = (token: string) =>
  createHash('sha256').update(token).digest('base64url');

/**
 * Makes a link token for a user, replacing any earlier one for the same
 * purpose. Returns null (and makes nothing) if one was made under a minute
 * ago, so a form can't be used to flood someone's inbox.
 */
export async function issueToken(
  userId: Types.ObjectId,
  purpose: TokenPurpose,
  now = new Date(),
): Promise<string | null> {
  const recent = await AuthTokenModel.exists({
    userId,
    purpose,
    createdAt: { $gt: new Date(now.getTime() - TOKEN_COOLDOWN_MS) },
  });
  if (recent) return null;
  const token = randomBytes(32).toString('base64url');
  await AuthTokenModel.deleteMany({ userId, purpose });
  await AuthTokenModel.create({
    _id: hash(token),
    userId,
    purpose,
    expiresAt: new Date(now.getTime() + TOKEN_TTL_MS[purpose]),
  });
  return token;
}

/**
 * Uses a token up: returns the user it belongs to, or null if it's unknown,
 * expired, or for another purpose. Deleting it first makes it single-use even
 * if the link is opened twice at once.
 */
export async function consumeToken(
  token: string,
  purpose: TokenPurpose,
  now = new Date(),
): Promise<Types.ObjectId | null> {
  const found = await AuthTokenModel.findOneAndDelete({
    _id: hash(token),
    purpose,
    expiresAt: { $gt: now },
  }).lean();
  return found?.userId ?? null;
}
