'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ApiError, livePost } from '@/lib/api';
import { MID_SUFFIX, fullMid } from '@/lib/mid';
import AuthAside from '@/components/AuthAside';
import CreateAccountLauncher from '@/components/CreateAccountLauncher';

function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/account';
  return value;
}

export default function LoginForm() {
  const params = useSearchParams();
  const returnTo = safeReturnTo(params.get('return_to'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await livePost<{ mfaRequired?: boolean }>('/api/login', {
        identifier: fullMid(email),
        password,
        returnTo,
      });
      if (result.mfaRequired) {
        setMfaRequired(true);
      } else {
        window.location.href = returnTo;
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  }

  async function verifyMfa(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await livePost<{ returnTo: string }>('/api/mfa/verify', { code });
      window.location.href = safeReturnTo(result.returnTo);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-split signin-split">
      <div className="card">
      <h1>{mfaRequired ? 'Two-step verification' : 'Sign in with M-ID'}</h1>
      <p>
        {mfaRequired
          ? 'Enter the 6-digit code from your authenticator app, or an unused recovery code.'
          : 'Lost access to your password or devices? Restore your identity cryptographically.'}
      </p>

      {mfaRequired ? (
        <form onSubmit={verifyMfa}>
          <label htmlFor="code">Verification code</label>
          <input
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            required
          />
          <button type="submit" disabled={busy}>Verify</button>
        </form>
      ) : (
        <>
          <Link href="/restore" className="restore-launch">
            <strong>Restore your digital identity</strong>
            <span>MIRP 1.0 · Project PHOENIX</span>
          </Link>
          <div className="or-divider"><span>or sign in with a password</span></div>
          <form onSubmit={signIn}>
            <label htmlFor="mid">M-ID</label>
            <div className="mid-field">
              <input
                id="mid"
                type="text"
                inputMode="email"
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="yourname"
                required
              />
              {!email.includes('@') && (
                <span className="mid-suffix" aria-hidden="true">{MID_SUFFIX}</span>
              )}
            </div>
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <button type="submit" disabled={busy}>Continue</button>
          </form>
        </>
      )}

      {error && <p className="error">{error}</p>}
      <p className="muted">
        New here? <CreateAccountLauncher returnTo={returnTo} />
      </p>
      </div>
      <AuthAside
        title="Welcome back"
        body="One M-ID works across every app you use. When everything else is lost, MIRP rebuilds ownership from cryptography."
      />
    </div>
  );
}
