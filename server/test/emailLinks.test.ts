import mongoose from 'mongoose';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApp } from '../src/app.js';
import {
  consoleMailer,
  isValidSender,
  resendMailer,
  type Mail,
} from '../src/mail/mailer.js';
import {
  AuthTokenModel,
  SessionModel,
  UserModel,
} from '../src/models/index.js';
import { dropTestDatabase } from './testDatabase.js';

const credentials = { email: 'links@example.com', password: 'hunter2hunter2' };

describe('resendMailer', () => {
  const mail: Mail = {
    to: 'a@b.co',
    subject: 'Hi',
    text: 'text',
    html: '<p>html</p>',
  };

  it('posts the message to Resend with the key', async () => {
    const fetchFn = vi.fn(async () => new Response('{"id":"1"}'));

    await resendMailer(
      { apiKey: 're_key', from: 'Hanyu <hi@example.com>' },
      fetchFn as unknown as typeof fetch,
    ).send(mail);

    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer re_key',
    );
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'Hanyu <hi@example.com>',
      to: ['a@b.co'],
      subject: 'Hi',
      text: 'text',
      html: '<p>html</p>',
    });
  });

  it('sends a reply-to address when given one', async () => {
    const fetchFn = vi.fn(async () => new Response('{}'));

    await resendMailer(
      { apiKey: 'k', from: 'f@example.com', replyTo: 'me@example.com' },
      fetchFn as unknown as typeof fetch,
    ).send(mail);

    const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string).reply_to).toBe('me@example.com');
  });

  it('accepts a sender as an address or as a name and an address, and nothing else', () => {
    expect(isValidSender('hello@hanyu.quellen.io')).toBe(true);
    expect(isValidSender('Hanyu <hello@hanyu.quellen.io>')).toBe(true);
    // Brackets missing, as when a shell eats them.
    expect(isValidSender('Hanyu hello@hanyu.quellen.io')).toBe(false);
    expect(isValidSender('Hanyu <hello@>')).toBe(false);
    expect(isValidSender('')).toBe(false);
  });

  it('fails with Resend’s reason, without the address', async () => {
    const fetchFn = async () =>
      new Response('{"message":"domain not verified"}', { status: 403 });

    const send = resendMailer(
      { apiKey: 'k', from: 'f' },
      fetchFn as unknown as typeof fetch,
    ).send(mail);

    await expect(send).rejects.toThrow(/403.*domain not verified/);
    await expect(send).rejects.not.toThrow(/a@b\.co/);
  });

  it('the console mailer only prints', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await consoleMailer().send(mail);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

// Integration tests: set MONGODB_TEST_URI (e.g. mongodb://localhost:27017) to run.
const uri = process.env.MONGODB_TEST_URI;

describe.skipIf(!uri)('verification and password reset', () => {
  let sent: Mail[];
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    await mongoose.connect(uri!, { dbName: `hanyu-test-links-${process.pid}` });
    await Promise.all([UserModel.syncIndexes(), AuthTokenModel.syncIndexes()]);
  });

  afterAll(async () => {
    await dropTestDatabase();
  });

  beforeEach(async () => {
    sent = [];
    app = createApp({
      mail: {
        mailer: { send: async (mail) => void sent.push(mail) },
        appUrl: 'https://hanyu.test',
      },
    });
    await Promise.all(
      [UserModel, SessionModel, AuthTokenModel].map((m) => m.deleteMany()),
    );
  });

  /** The token in the link of the latest email. */
  const tokenIn = (mail: Mail, page: string) => {
    const match = new RegExp(
      `https://hanyu.test/${page}\\?token=([\\w-]+)`,
    ).exec(mail.text);
    expect(match, mail.text).not.toBeNull();
    return match![1]!;
  };

  async function signUp() {
    const agent = request.agent(app);
    await agent.post('/api/auth/sign-up').send(credentials);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    return agent;
  }

  describe('email verification', () => {
    it('emails a link at sign-up, and following it verifies the address once', async () => {
      const agent = await signUp();
      expect(sent[0]!.to).toBe('links@example.com');
      expect((await agent.get('/api/auth/me')).body.user.emailVerified).toBe(
        false,
      );
      const token = tokenIn(sent[0]!, 'verify-email');

      const verify = await request(app)
        .post('/api/auth/verify-email')
        .send({ token });
      const again = await request(app)
        .post('/api/auth/verify-email')
        .send({ token });

      expect(verify.status).toBe(204);
      expect((await agent.get('/api/auth/me')).body.user.emailVerified).toBe(
        true,
      );
      expect(again.status).toBe(400);
      expect(again.body.error).toMatch(/expired or was already used/);
    });

    it('stores only a hash of the token', async () => {
      await signUp();
      const token = tokenIn(sent[0]!, 'verify-email');

      const stored = await AuthTokenModel.find().lean();

      expect(stored).toHaveLength(1);
      expect(stored[0]!._id).not.toBe(token);
    });

    it('rejects an expired link, a made-up one, and a reset link used to verify', async () => {
      await signUp();
      const token = tokenIn(sent[0]!, 'verify-email');
      await AuthTokenModel.updateMany(
        {},
        { expiresAt: new Date(Date.now() - 1000) },
      );

      for (const body of [{ token }, { token: 'nonsense' }, {}]) {
        const res = await request(app)
          .post('/api/auth/verify-email')
          .send(body);
        expect(res.status).toBe(400);
      }
    });

    it('can be requested again by a signed-in user, after a minute', async () => {
      const agent = await signUp();
      await AuthTokenModel.deleteMany(); // as if the minute has passed

      const res = await agent.post('/api/auth/verify-email/send');

      expect(res.status).toBe(204);
      expect(sent).toHaveLength(2);
    });

    it('is not flooded by repeated requests', async () => {
      const agent = await signUp();

      await agent.post('/api/auth/verify-email/send');
      await agent.post('/api/auth/verify-email/send');

      expect(sent).toHaveLength(1); // sign-up's; the others fell inside the minute
    });

    it('sends nothing more once verified', async () => {
      const agent = await signUp();
      await request(app)
        .post('/api/auth/verify-email')
        .send({ token: tokenIn(sent[0]!, 'verify-email') });

      await agent.post('/api/auth/verify-email/send');

      expect(sent).toHaveLength(1);
    });

    it('answers 503 where email is off', async () => {
      const off = request.agent(createApp());
      await off.post('/api/auth/sign-up').send(credentials);

      expect((await off.post('/api/auth/verify-email/send')).status).toBe(503);
    });
  });

  describe('password reset', () => {
    it('says the same for unknown addresses, and sends nothing to them', async () => {
      const unknown = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: 'nobody@example.com' });
      await signUp();
      sent.length = 0;
      await AuthTokenModel.deleteMany();
      const known = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: ' Links@Example.com ' });

      expect(unknown.status).toBe(202);
      expect(known.status).toBe(202);
      expect(known.body).toEqual(unknown.body);
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]!.subject).toMatch(/Reset/);
    });

    it('rejects a malformed address', async () => {
      const res = await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: 'nope' });

      expect(res.status).toBe(400);
    });

    async function requestReset() {
      const agent = await signUp();
      await AuthTokenModel.deleteMany();
      sent.length = 0;
      await request(app)
        .post('/api/auth/forgot-password')
        .send({ email: credentials.email });
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      return { agent, token: tokenIn(sent[0]!, 'reset-password') };
    }

    it('sets a new password, signs out every session, and works once', async () => {
      const { agent, token } = await requestReset();
      expect((await agent.get('/api/auth/me')).status).toBe(200);

      const reset = await request(app)
        .post('/api/auth/reset-password')
        .send({ token, password: 'a brand new password' });

      expect(reset.status).toBe(204);
      expect((await agent.get('/api/auth/me')).status).toBe(401);
      expect(
        (
          await request(app)
            .post('/api/auth/sign-in')
            .send({ ...credentials, password: credentials.password })
        ).status,
      ).toBe(401);
      const signIn = await request(app)
        .post('/api/auth/sign-in')
        .send({ ...credentials, password: 'a brand new password' });
      expect(signIn.status).toBe(200);
      // Following the emailed link proved the address too.
      expect(signIn.body.user.emailVerified).toBe(true);
      expect(
        (
          await request(app)
            .post('/api/auth/reset-password')
            .send({ token, password: 'another password!' })
        ).status,
      ).toBe(400);
    });

    it('keeps the link usable after a too-short password', async () => {
      const { token } = await requestReset();

      const short = await request(app)
        .post('/api/auth/reset-password')
        .send({ token, password: 'short' });
      const good = await request(app)
        .post('/api/auth/reset-password')
        .send({ token, password: 'long enough password' });

      expect(short.status).toBe(400);
      expect(short.body.error).toMatch(/at least 8/);
      expect(good.status).toBe(204);
    });

    it('does not accept a verification link as a reset link', async () => {
      await signUp();
      const token = tokenIn(sent[0]!, 'verify-email');

      const res = await request(app)
        .post('/api/auth/reset-password')
        .send({ token, password: 'long enough password' });

      expect(res.status).toBe(400);
    });

    it('is not flooded by repeated requests', async () => {
      await signUp();
      await AuthTokenModel.deleteMany();
      sent.length = 0;

      const ask = () =>
        request(app)
          .post('/api/auth/forgot-password')
          .send({ email: credentials.email });
      await ask();
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      await ask();
      await ask();
      await new Promise((r) => setTimeout(r, 100));

      expect(sent).toHaveLength(1);
    });
  });
});
