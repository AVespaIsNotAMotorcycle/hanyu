import { useEffect, useState, type FormEvent } from 'react';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type ResetPasswordRequest,
  type VerifyEmailRequest,
} from '@hanyu/shared';
import { postJson } from './api';
import type { EmailLink } from './emailLinks';

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/** Leaves for the app proper (a full load, so it picks up the new state). */
function Continue({ children }: { children: string }) {
  return (
    <p>
      <a href="/">{children}</a>
    </p>
  );
}

function VerifyEmail({ token }: { token: string }) {
  const [state, setState] = useState<'checking' | 'done' | string>('checking');

  useEffect(() => {
    let cancelled = false;
    const body: VerifyEmailRequest = { token };
    postJson('/auth/verify-email', body).then(
      () => !cancelled && setState('done'),
      (err: unknown) => !cancelled && setState(message(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (state === 'checking') return <p className="status">Confirming…</p>;
  if (state === 'done') {
    return (
      <>
        <h2>Email confirmed</h2>
        <Continue>Continue to Hanyu</Continue>
      </>
    );
  }
  return (
    <>
      <h2>Couldn’t confirm your email</h2>
      <p className="error" role="alert">
        {state}
      </p>
      <p className="hint">
        Sign in and use “Send verification email” under Settings for a new link.
      </p>
      <Continue>Go to Hanyu</Continue>
    </>
  );
}

function ResetPassword({ token }: { token: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('password'));
    setPending(true);
    setError(null);
    try {
      const body: ResetPasswordRequest = { token, password };
      await postJson('/auth/reset-password', body);
      setDone(true);
    } catch (err) {
      setError(message(err));
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <>
        <h2>Password changed</h2>
        <p className="hint">
          You’ve been signed out everywhere. Sign in again.
        </p>
        <Continue>Sign in</Continue>
      </>
    );
  }
  return (
    <form className="auth" onSubmit={submit}>
      <h2>Choose a new password</h2>
      <label>
        New password
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          required
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="primary" disabled={pending || !token}>
        Change password
      </button>
      <Continue>Back to Hanyu</Continue>
    </form>
  );
}

/** What a link in a verification or password-reset email opens. */
export function EmailLinkPage({ link }: { link: EmailLink }) {
  return (
    <main className="welcome">
      <h1 lang="zh-Hans">汉语</h1>
      {link.page === 'verify-email' ? (
        <VerifyEmail token={link.token} />
      ) : (
        <ResetPassword token={link.token} />
      )}
    </main>
  );
}
