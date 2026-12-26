'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, livePost } from '@/lib/api';
import { MID_SUFFIX, midHandleInput, midLocalPart } from '@/lib/mid';
import { checkPasswordSafety, type PasswordSafety } from '@/lib/password-safety';
import { solvePowFromServer } from '@/lib/pow';

const idle: PasswordSafety = {
  state: 'idle',
  message: 'Enter a password and we will quietly check it against known data breaches.',
};

function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/account';
  return value;
}

export default function RegisterForm() {
  const params = useSearchParams();
  const returnTo = safeReturnTo(params.get('return_to'));
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [safety, setSafety] = useState<PasswordSafety>(idle);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.body.classList.add('signup-page-active');
    return () => document.body.classList.remove('signup-page-active');
  }, []);

  useEffect(() => {
    if (!password) {
      setSafety(idle);
      return;
    }
    const controller = new AbortController();
    setSafety({
      state: 'hashing',
      message: 'Checking your password safely in the browser…',
    });
    const timer = window.setTimeout(() => {
      checkPasswordSafety(password, controller.signal)
        .then(setSafety)
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setSafety({
            state: 'unavailable',
            message: 'Hash check unavailable; local strength rules still apply.',
          });
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [password]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (safety.state === 'weak' || safety.state === 'compromised') {
      setError('Choose a stronger password before continuing.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      // Solve a small proof-of-work challenge instead of a CAPTCHA.
      const pow = await solvePowFromServer();
      await livePost('/api/register', { identifier: midLocalPart(handle), password, pow });
      window.location.href = `/onboarding?return_to=${encodeURIComponent(returnTo)}`;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="signup-page">
      <div className="signup-card">
        <section className="signup-art" aria-hidden="true">
          <svg viewBox="0 0 480 620" preserveAspectRatio="xMidYMid slice">
            <defs>
              <linearGradient id="signupArtGradient" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#1ca1ff" />
                <stop offset="100%" stopColor="#0a6fd4" />
              </linearGradient>
            </defs>
            <rect width="480" height="620" fill="#f3f5f9" />
            <circle cx="80" cy="90" r="130" fill="#d9ecff" />
            <circle cx="420" cy="520" r="170" fill="#e6f3ff" />
            <rect x="70" y="190" width="300" height="250" rx="28" fill="url(#signupArtGradient)" />
            <rect x="110" y="230" width="220" height="34" rx="17" fill="#ffffff" opacity="0.85" />
            <rect x="110" y="280" width="160" height="20" rx="10" fill="#ffffff" opacity="0.55" />
            <rect x="110" y="316" width="200" height="20" rx="10" fill="#ffffff" opacity="0.55" />
            <rect x="110" y="352" width="120" height="20" rx="10" fill="#ffffff" opacity="0.55" />
            <circle cx="370" cy="180" r="34" fill="#faca04" />
            <circle cx="130" cy="500" r="28" fill="#0fbc90" />
            <circle cx="390" cy="430" r="22" fill="#f6034f" />
          </svg>
        </section>

        <section className="signup-form-panel">
          <svg className="signup-logo" viewBox="0 0 1814 762" aria-hidden="true">
            <image href="/m-id-logo-transparent.png" x="-34" y="-546" width="2000" height="2000" />
          </svg>
          <h1>Create your M-ID</h1>
          <p className="signup-intro">One account for every app you use.</p>

          <form onSubmit={submit}>
            <label htmlFor="mid">M-ID handle</label>
            <div className="mid-field">
              <input
                id="mid"
                type="text"
                inputMode="email"
                value={handle}
                onChange={(event) => setHandle(midHandleInput(event.target.value))}
                autoComplete="username"
                placeholder="choose a name"
                required
              />
              <span className="mid-suffix" aria-hidden="true">{MID_SUFFIX}</span>
            </div>
            <p className="field-hint">This becomes your sign-in name and your M-ID address.</p>

            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              minLength={12}
              placeholder="At least 12 characters"
              required
            />

            <div className={`hash-status ${safety.state}`} aria-live="polite">
              <span className="hash-dot" />
              <span>{safety.message}</span>
            </div>

            <button
              type="submit"
              disabled={busy || (safety.state !== 'safe' && safety.state !== 'unavailable')}
            >
              {busy ? 'Creating…' : 'Create account'}
            </button>
          </form>

          {error && <p className="error">{error}</p>}
          <p className="muted signup-footer">
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
        </section>
      </div>
    </main>
  );
}
