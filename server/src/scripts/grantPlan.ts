// Sets a user's plan by hand: for the owner, testers, and app-store reviewers.
// Usage: npm run user:plan -w server -- <email> <free|granted|lifetime|subscription> [days]
// `days` ends a granted or subscription plan that long from now; without it, it doesn't end.

import mongoose from 'mongoose';
import { PLAN_KINDS, normalizeEmail, type PlanKind } from '@hanyu/shared';
import { config } from '../config.js';
import { connectDb } from '../db.js';
import { UserModel } from '../models/index.js';

const [email, kind, days] = process.argv.slice(2);
if (!email || !PLAN_KINDS.includes(kind as PlanKind)) {
  console.error(`Usage: user:plan <email> <${PLAN_KINDS.join('|')}> [days]`);
  process.exit(1);
}

await connectDb(config.mongodbUri);
try {
  const expiresAt = days
    ? new Date(Date.now() + Number(days) * 24 * 60 * 60 * 1000)
    : null;
  const user = await UserModel.findOneAndUpdate(
    { email: normalizeEmail(email) },
    {
      plan: {
        kind,
        expiresAt: kind === 'free' || kind === 'lifetime' ? null : expiresAt,
        source: 'manual',
      },
    },
  );
  if (!user) {
    console.error(`No user with the email ${email}`);
    process.exitCode = 1;
  } else {
    console.log(
      `${user.email} is now on the ${kind} plan${expiresAt ? ` until ${expiresAt.toISOString()}` : ''}.`,
    );
  }
} finally {
  await mongoose.disconnect();
}
