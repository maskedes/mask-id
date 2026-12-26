'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, livePost } from '@/lib/api';
import { MID_SUFFIX, midLocalPart } from '@/lib/mid';
import { solvePowFromServer } from '@/lib/pow';
import {
  checkPasswordSafety,
  type PasswordSafety,
} from '@/lib/password-safety';

export interface CreateAccountSheetProps {
  open: boolean;
  returnTo?: string;
  onClose: () => void;
}

const idle: PasswordSafety = {
  state: 'idle',
  message: 'Enter a password and we will quietly check it against known data breaches.',
};

/** Create-account sheet with an asynchronous, privacy-preserving hash check. */
export default function CreateAccountSheet({
  open,
  returnTo = '/onboarding',
  onClose,
}: CreateAccountSheetProps) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [safety, setSafety] = useState<PasswordSafety>(idle);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !password) {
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
  }, [password, open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (safety.state === 'weak' || safety.state === 'compromised') {
      setError('Choose a stronger password before continuing.');
      return;
    }
    setBusy(true);
    try {
      const pow = await solvePowFromServer();
      await livePost('/api/register', { identifier: midLocalPart(email), password, pow });
      onClose();
      router.push(`/onboarding?return_to=${encodeURIComponent(returnTo)}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create account');
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div className="sheet-backdrop" onMouseDown={onClose} role="presentation">
      <div
        className="android-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Create a M-ID account"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="sheet-handle" />
        <div className="sheet-body">
          <div className="sheet-kicker">Create account</div>
          <h2 style={{ margin: '6px 0 0' }}>Create M-ID account</h2>
          <p style={{ margin: '4px 0 0', fontSize: 14 }}>
            Start with your sign-in details. You will add your name on the next screen.
          </p>

          <form onSubmit={submit}>
            <label htmlFor="sheetMid">M-ID</label>
            <div className="mid-field">
              <input
                id="sheetMid"
                type="text"
                inputMode="email"
                value={email}
                onChange={(event) => setEmail(midLocalPart(event.target.value))}
                autoComplete="username"
                placeholder="choose a name"
                required
              />
              <span className="mid-suffix" aria-hidden="true">{MID_SUFFIX}</span>
            </div>
            <label htmlFor="sheetPassword">Password</label>
            <input
              id="sheetPassword"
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
            {error && <p className="error">{error}</p>}

            <div className="sheet-actions">
              <button type="button" className="secondary" onClick={onClose}>Cancel</button>
              <button type="submit" disabled={busy || (safety.state !== 'safe' && safety.state !== 'unavailable')}>
                {busy ? 'Creating…' : 'Create M-ID account'}
              </button>
            </div>
          </form>

          <p className="muted" style={{ fontSize: 12, marginTop: 14 }}>
            We only send the first 5 hash characters to check known breaches. Your password never leaves this form.
          </p>
        </div>
      </div>
    </div>
  );
}
