import { useState, type FormEvent } from 'react';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type AuthResponse,
  type AuthUser,
  type ForgotPasswordRequest,
  type SignInRequest,
  type SignUpRequest,
} from '@hanyu/shared';
import { postJson } from './api';

type Mode = 'sign-in' | 'sign-up' | 'forgot';

export function AuthForm({
  onSignedIn,
}: {
  onSignedIn: (user: AuthUser) => void;
}) {
  const [mode, setMode] = useState<Mode>('sign-in');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // After asking for a password reset link.
  const [sent, setSent] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    const displayName = String(form.get('displayName') ?? '').trim();
    if (mode === 'forgot') {
      setPending(true);
      setError(null);
      try {
        const body: ForgotPasswordRequest = { email };
        await postJson('/auth/forgot-password', body);
        setSent(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setPending(false);
      }
      return;
    }
    const body: SignInRequest | SignUpRequest =
      mode === 'sign-up'
        ? { email, password, ...(displayName && { displayName }) }
        : { email, password };

    setPending(true);
    setError(null);
    try {
      const { user } = await postJson<AuthResponse>(`/auth/${mode}`, body);
      onSignedIn(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  const signingUp = mode === 'sign-up';
  if (mode === 'forgot' && sent) {
    return (
      <div className="auth">
        <h2>Check your email</h2>
        <p>
          If that address has an account, we’ve sent a link to choose a new
          password. It works for an hour.
        </p>
        <button
          type="button"
          className="link"
          onClick={() => {
            setMode('sign-in');
            setSent(false);
          }}
        >
          Back to sign in
        </button>
      </div>
    );
  }
  return (
    <form className="auth" onSubmit={submit}>
      <h2>
        {signingUp
          ? 'Create an account'
          : mode === 'forgot'
            ? 'Reset your password'
            : 'Sign in'}
      </h2>
      {signingUp && (
        <label>
          Name <span className="hint">(optional)</span>
          <input name="displayName" autoComplete="nickname" maxLength={64} />
        </label>
      )}
      <label>
        Email
        <input name="email" type="email" autoComplete="email" required />
      </label>
      {mode !== 'forgot' && (
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={signingUp ? 'new-password' : 'current-password'}
            minLength={signingUp ? PASSWORD_MIN_LENGTH : undefined}
            maxLength={PASSWORD_MAX_LENGTH}
            required
          />
        </label>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="primary" disabled={pending}>
        {signingUp
          ? 'Sign up'
          : mode === 'forgot'
            ? 'Send reset link'
            : 'Sign in'}
      </button>
      <button
        type="button"
        className="link"
        onClick={() => {
          setMode(signingUp || mode === 'forgot' ? 'sign-in' : 'sign-up');
          setError(null);
        }}
      >
        {signingUp || mode === 'forgot'
          ? 'Have an account? Sign in'
          : 'New here? Create an account'}
      </button>
      {mode === 'sign-in' && (
        <button
          type="button"
          className="link"
          onClick={() => {
            setMode('forgot');
            setError(null);
          }}
        >
          Forgot your password?
        </button>
      )}
      <p className="hint">
        {signingUp && (
          <>
            By signing up you agree to the <a href="/terms">terms</a> and the{' '}
            <a href="/privacy">privacy policy</a>.{' '}
          </>
        )}
        <a href="/credits">Credits and licenses</a>
      </p>
    </form>
  );
}
