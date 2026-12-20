import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  DISPLAY_NAME_MAX_LENGTH,
  isPlausibleEmail,
  normalizeEmail,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type AuthResponse,
} from '@hanyu/shared';
import { mongo, type Types } from 'mongoose';
import {
  hashPassword,
  verifyAgainstDummy,
  verifyPassword,
} from '../auth/password.js';
import { requireAuth } from '../auth/requireAuth.js';
import { endSession, startSession } from '../auth/session.js';
import { consumeToken, issueToken } from '../auth/tokens.js';
import { passwordResetEmail, verificationEmail } from '../mail/messages.js';
import type { MailSettings } from '../mail/mailer.js';
import { AuthTokenModel, SessionModel } from '../models/index.js';
import { deleteAccount } from '../accountDeletion.js';
import { toAuthUser, UserModel } from '../models/user.js';

const MINUTE_MS = 60 * 1000;

function limiter(windowMs: number, limit: number, error: string) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // Only failures count, so a learner signing in normally is never blocked.
    skipSuccessfulRequests: true,
    message: { error },
  });
}

function badRequest(error: string) {
  return Object.assign(new Error(error), { status: 400, expose: true });
}

function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string') return 'Password is required';
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters`;
  }
  return null;
}

/**
 * Sign-up, sign-in, and sign-out are the only API routes reachable without a
 * session. A factory so each app (and each test) gets its own rate limiters.
 */
export function createAuthRouter(
  mail: MailSettings = { mailer: null, appUrl: '' },
) {
  const router = Router();

  /** Emails a verification or reset link; false if mail is off or one went out a minute ago. */
  async function sendLink(
    user: { _id: Types.ObjectId; email: string },
    purpose: 'verify-email' | 'reset-password',
  ) {
    if (!mail.mailer) return false;
    const token = await issueToken(user._id, purpose);
    if (!token) return false;
    const url = `${mail.appUrl}/${purpose === 'verify-email' ? 'verify-email' : 'reset-password'}?token=${token}`;
    await mail.mailer.send(
      (purpose === 'verify-email' ? verificationEmail : passwordResetEmail)(
        user.email,
        url,
      ),
    );
    return true;
  }

  router.post(
    '/sign-up',
    limiter(60 * MINUTE_MS, 10, 'Too many sign-up attempts; try again later'),
    async (req, res) => {
      const { email, password, displayName } = req.body ?? {};
      if (
        typeof email !== 'string' ||
        !isPlausibleEmail(normalizeEmail(email))
      ) {
        throw badRequest('A valid email address is required');
      }
      const problem = passwordProblem(password);
      if (problem) throw badRequest(problem);
      if (
        displayName !== undefined &&
        (typeof displayName !== 'string' ||
          displayName.length > DISPLAY_NAME_MAX_LENGTH)
      ) {
        throw badRequest(
          `Display name must be text of at most ${DISPLAY_NAME_MAX_LENGTH} characters`,
        );
      }

      let user;
      try {
        user = await UserModel.create({
          email: normalizeEmail(email),
          passwordHash: await hashPassword(password),
          displayName: displayName?.trim() || undefined,
        });
      } catch (err) {
        if (err instanceof mongo.MongoServerError && err.code === 11000) {
          res
            .status(409)
            .json({ error: 'An account with this email already exists' });
          return;
        }
        throw err;
      }

      // Not waited for: a slow or failing mail service must not hold up sign-up.
      void sendLink(user, 'verify-email').catch((err: unknown) =>
        console.error('Verification email failed:', err),
      );
      await startSession(res, user._id);
      const body: AuthResponse = { user: toAuthUser(user) };
      res.status(201).json(body);
    },
  );

  router.post(
    '/sign-in',
    limiter(
      15 * MINUTE_MS,
      10,
      'Too many failed sign-in attempts; try again later',
    ),
    async (req, res) => {
      const { email, password } = req.body ?? {};
      if (typeof email !== 'string' || typeof password !== 'string') {
        throw badRequest('Email and password are required');
      }
      const user =
        password.length <= PASSWORD_MAX_LENGTH
          ? await UserModel.findOne({ email: normalizeEmail(email) }).select(
              '+passwordHash',
            )
          : null;
      const valid = user
        ? await verifyPassword(password, user.passwordHash)
        : await verifyAgainstDummy(password.slice(0, PASSWORD_MAX_LENGTH));
      if (!user || !valid) {
        res.status(401).json({ error: 'Incorrect email or password' });
        return;
      }

      await startSession(res, user._id);
      const body: AuthResponse = { user: toAuthUser(user) };
      res.json(body);
    },
  );

  // Public so that a client with an expired session can still clear its
  // cookie; it only ever ends the caller's own session.
  router.post('/sign-out', async (req, res) => {
    await endSession(req, res);
    res.status(204).end();
  });

  // Permanent. Asks for the password again, so a stolen session can't erase
  // the account; wrong passwords are rate-limited like failed sign-ins.
  router.delete(
    '/account',
    limiter(15 * MINUTE_MS, 10, 'Too many failed attempts; try again later'),
    requireAuth,
    async (req, res) => {
      const { password } = req.body ?? {};
      if (
        typeof password !== 'string' ||
        password.length > PASSWORD_MAX_LENGTH
      ) {
        throw badRequest('Your password is required to delete your account');
      }
      const user = await UserModel.findById(req.user!._id).select(
        '+passwordHash',
      );
      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        res.status(401).json({ error: 'Incorrect password' });
        return;
      }
      await deleteAccount(user._id);
      await endSession(req, res); // clears the cookie
      res.status(204).end();
    },
  );

  // Every request counts here (a form that mails people can't wait for failures).
  const mailLimiter = (limit: number) =>
    rateLimit({
      windowMs: 60 * MINUTE_MS,
      limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Too many requests; try again later' },
    });

  // Asks for another verification email (for a signed-in, unverified user).
  router.post(
    '/verify-email/send',
    mailLimiter(10),
    requireAuth,
    async (req, res) => {
      if (!mail.mailer) {
        res.status(503).json({ error: 'Email isn’t set up on this server.' });
        return;
      }
      if (!req.user!.emailVerifiedAt) await sendLink(req.user!, 'verify-email');
      res.status(204).end();
    },
  );

  // Body: VerifyEmailRequest. The link in the email leads to a page that sends this.
  router.post(
    '/verify-email',
    limiter(15 * MINUTE_MS, 20, 'Too many attempts; try again later'),
    async (req, res) => {
      const { token } = req.body ?? {};
      const userId =
        typeof token === 'string'
          ? await consumeToken(token, 'verify-email')
          : null;
      if (!userId) {
        res.status(400).json({
          error:
            'This link has expired or was already used. Request a new one.',
        });
        return;
      }
      await UserModel.updateOne(
        { _id: userId, emailVerifiedAt: null },
        { emailVerifiedAt: new Date() },
      );
      res.status(204).end();
    },
  );

  // Body: ForgotPasswordRequest. Always answers the same, so it can't be used
  // to learn which addresses have accounts.
  router.post('/forgot-password', mailLimiter(10), async (req, res) => {
    const { email } = req.body ?? {};
    if (typeof email !== 'string' || !isPlausibleEmail(normalizeEmail(email))) {
      throw badRequest('A valid email address is required');
    }
    const user = await UserModel.findOne({ email: normalizeEmail(email) });
    if (user) {
      // Not waited for, so the response time doesn't give an account away either.
      void sendLink(user, 'reset-password').catch((err: unknown) =>
        console.error('Password reset email failed:', err),
      );
    }
    res.status(202).json({});
  });

  // Body: ResetPasswordRequest. Signs the account out everywhere.
  router.post(
    '/reset-password',
    limiter(15 * MINUTE_MS, 10, 'Too many attempts; try again later'),
    async (req, res) => {
      const { token, password } = req.body ?? {};
      // Checked first, so a too-short password doesn't use the link up.
      const problem = passwordProblem(password);
      if (problem) throw badRequest(problem);
      const userId =
        typeof token === 'string'
          ? await consumeToken(token, 'reset-password')
          : null;
      if (!userId) {
        res.status(400).json({
          error:
            'This link has expired or was already used. Request a new one.',
        });
        return;
      }
      await UserModel.updateOne(
        { _id: userId },
        { passwordHash: await hashPassword(password) },
      );
      // Following the link proves control of the address.
      await UserModel.updateOne(
        { _id: userId, emailVerifiedAt: null },
        { emailVerifiedAt: new Date() },
      );
      await Promise.all([
        SessionModel.deleteMany({ userId }),
        AuthTokenModel.deleteMany({ userId }),
      ]);
      res.status(204).end();
    },
  );

  router.get('/me', requireAuth, (req, res) => {
    const body: AuthResponse = { user: toAuthUser(req.user!) };
    res.json(body);
  });

  return router;
}
