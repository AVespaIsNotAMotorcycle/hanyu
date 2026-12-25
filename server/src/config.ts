const nodeEnv = process.env.NODE_ENV ?? 'development';

/**
 * The sites in EMBED_ORIGINS (comma-separated). Anything but a plain origin is
 * dropped with an error, since it would end up in a security header.
 */
export function parseOrigins(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter((origin) => {
      if (!origin) return false;
      if (/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) return true;
      console.error(
        `EMBED_ORIGINS must list origins like https://example.com; ignoring ${JSON.stringify(origin)}.`,
      );
      return false;
    });
}

export const config = {
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: Number(process.env.PORT ?? 5000),
  mongodbUri: process.env.MONGODB_URI ?? 'mongodb://localhost:27017/hanyu',
  /** Password reset and verification emails go through Resend; off in production without a key. */
  resendApiKey: process.env.RESEND_API_KEY ?? null,
  /** The sender, such as `Hanyu <hello@example.com>`, on a domain verified with Resend. */
  mailFrom: process.env.MAIL_FROM ?? null,
  /** Where replies to our emails go, if the sender address has no inbox of its own. */
  mailReplyTo: process.env.MAIL_REPLY_TO ?? null,
  /** Where the links in emails point; the Vite dev server by default. */
  appUrl: (process.env.APP_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
  /** Error reporting is off without it. */
  sentryDsn: process.env.SENTRY_DSN ?? null,
  /** Translation grading is off without it. */
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? null,
  /** Daily reminders are off without these. */
  vapid:
    process.env.VAPID_PUBLIC_KEY &&
    process.env.VAPID_PRIVATE_KEY &&
    process.env.VAPID_SUBJECT
      ? {
          publicKey: process.env.VAPID_PUBLIC_KEY,
          privateKey: process.env.VAPID_PRIVATE_KEY,
          subject: process.env.VAPID_SUBJECT,
        }
      : null,
  plans: {
    /**
     * Limit free accounts (content above HSK 2, AI after a small trial). Off
     * until billing exists: nobody should be locked out of what they can't buy.
     */
    enforced: process.env.PLANS_ENFORCED === 'true',
    /** One-time AI spend (dollars of actual cost) a verified free account may use. */
    freeTrialUsd: Number(process.env.AI_FREE_TRIAL_USD ?? 0.15),
    /** Monthly AI spend allowance of every paid account: subscription, lifetime, or granted. */
    plusMonthlyUsd: Number(process.env.AI_PLUS_MONTHLY_USD ?? 3),
  },
  grading: {
    /** Gradings per user in any 24 hours. */
    dailyLimit: Number(process.env.GRADING_DAILY_LIMIT ?? 20),
    /** Spending cap across all users per calendar month (UTC). */
    monthlyBudgetUsd: Number(process.env.GRADING_MONTHLY_BUDGET_USD ?? 10),
  },
  conversation: {
    /** Learner messages per user in any 24 hours. */
    dailyLimit: Number(process.env.CONVERSATION_DAILY_LIMIT ?? 15),
    /** Spending cap across all users per calendar month (UTC). */
    monthlyBudgetUsd: Number(process.env.CONVERSATION_MONTHLY_BUDGET_USD ?? 15),
  },
  embed: {
    /** Sites that may frame the /embed pages. Without any, production has no embeds. */
    origins: parseOrigins(process.env.EMBED_ORIGINS),
    /** Per visitor (by IP address) in any 24 hours. */
    gradingDailyLimit: Number(process.env.EMBED_GRADING_DAILY_LIMIT ?? 5),
    messageDailyLimit: Number(process.env.EMBED_MESSAGE_DAILY_LIMIT ?? 10),
    /** Spending cap across all visitors per calendar month (UTC), apart from the budgets above. */
    monthlyBudgetUsd: Number(process.env.EMBED_MONTHLY_BUDGET_USD ?? 10),
  },
};
