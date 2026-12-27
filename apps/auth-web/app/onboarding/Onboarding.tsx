'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, liveApi } from '@/lib/api';
import { birthDateProblem, latestBirthDate } from '@/lib/birth-date';
import DatePicker from '@/components/DatePicker';

interface AccountResponse {
  user: {
    display_name: string | null;
    first_name: string | null;
    second_name: string | null;
    birth_name: string | null;
    birth_date: string | null;
  };
}

const steps = ['Name', 'Birth date', 'Secure', 'Connect'];
const apps = [
  { name: 'HomeStore UG', description: 'Your app marketplace and downloads' },
  { name: 'NusicPlayer', description: 'Music library and playlists' },
  { name: 'Envoy', description: 'Messages and collaboration' },
];

function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/account';
  return value;
}

export default function Onboarding() {
  const router = useRouter();
  const params = useSearchParams();
  const returnTo = safeReturnTo(params.get('return_to'));
  const [step, setStep] = useState(0);
  const [displayName, setDisplayName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [secondName, setSecondName] = useState('');
  const [useBirthName, setUseBirthName] = useState(false);
  const [birthName, setBirthName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    liveApi<AccountResponse>('/api/account')
      .then((account) => {
        const user = account.user;
        setDisplayName(user.display_name ?? '');
        setFirstName(user.first_name ?? '');
        setSecondName(user.second_name ?? '');
        setBirthName(user.birth_name ?? '');
        setUseBirthName(Boolean(user.birth_name));
        setBirthDate(user.birth_date ?? '');
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load your profile'));
  }, []);

  async function saveName(event: FormEvent) {
    event.preventDefault();
    if (useBirthName && !birthName.trim()) {
      setError('Enter your real birth name exactly as it appears on your identity document.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await liveApi('/api/account', {
        method: 'PATCH',
        body: JSON.stringify({
          firstName: firstName.trim(),
          secondName: secondName.trim(),
          birthName: useBirthName ? birthName.trim() : null,
        }),
      });
      setDisplayName(`${firstName.trim()} ${secondName.trim()}`.trim());
      setStep(1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your name');
    } finally {
      setBusy(false);
    }
  }

  async function saveBirthDateStep(event: FormEvent) {
    event.preventDefault();
    const problem = birthDateProblem(birthDate);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await liveApi('/api/account', {
        method: 'PATCH',
        body: JSON.stringify({ birthDate }),
      });
      setStep(2);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your date of birth');
    } finally {
      setBusy(false);
    }
  }

  function finish() {
    window.location.href = returnTo;
  }

  return (
    <div className="onboarding">
      <div className="side-card onboarding-side">
        <figure className="side-bleed" aria-hidden="true">
          <img src="/onboarding-baby.webp" alt="" width={1000} height={1277} decoding="async" />
        </figure>
        <div className="side-copy">
          <div className="sheet-kicker">Getting started</div>
          <h2>Set up your M-ID</h2>
          <p>
            Add your name and date of birth, then choose how you want to secure your account.
            Your date of birth is never shown to connected apps.
          </p>
        </div>
      </div>

      <div className="card">
        <button
          type="button"
          className="back-button"
          aria-label="Go back"
          onClick={() => (step > 0 ? setStep(step - 1) : router.back())}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>

        <div className="onboarding-slide" key={step}>
          <ol className="top-steps" aria-label="Progress">
            {steps.map((label, index) => (
              <li
                key={label}
                className={`${index < step ? 'done' : ''} ${index === step ? 'current' : ''}`}
              >
                <span className="top-step-dot">{index < step ? '✓' : index + 1}</span>
                <span className="top-step-label">{label}</span>
              </li>
            ))}
          </ol>

        {step === 0 && (
          <>
            <div className="onboarding-head">
              <div>
                <h1>Welcome, {displayName.trim() || 'there'}</h1>
                <p>This is the name apps will see when you sign in. You can change it later.</p>
              </div>
              <button className="secondary skip-top" onClick={() => setStep(1)}>
                Skip for now
              </button>
            </div>
            <h2>Your name</h2>
            <form onSubmit={saveName}>
              <label htmlFor="firstName">First name</label>
              <input
                id="firstName"
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
                placeholder="First name"
                autoComplete="given-name"
                required
              />
              <label htmlFor="secondName">Second name</label>
              <input
                id="secondName"
                value={secondName}
                onChange={(event) => setSecondName(event.target.value)}
                placeholder="Second name"
                autoComplete="family-name"
                required
              />
              <p className="field-note">
                Enter both names exactly as they appear on your ID document, passport, or
                another government-issued document.
              </p>
              <label className="check-row" htmlFor="useBirthName">
                <input
                  id="useBirthName"
                  type="checkbox"
                  checked={useBirthName}
                  onChange={(event) => setUseBirthName(event.target.checked)}
                />
                <span>Use my real birth name</span>
              </label>
              {useBirthName && (
                <>
                  <label htmlFor="birthName">Real birth name</label>
                  <input
                    id="birthName"
                    value={birthName}
                    onChange={(event) => setBirthName(event.target.value)}
                    placeholder="Birth name as printed on your document"
                    autoComplete="off"
                    maxLength={100}
                    required
                  />
                  <p className="field-note">
                    It must match your national ID, passport, or other government-issued
                    document exactly.
                  </p>
                </>
              )}
              <button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save and continue'}
              </button>
            </form>
          </>
        )}

        {step === 1 && (
          <>
            <div className="onboarding-head">
              <div>
                <h1>When were you born?</h1>
                <p>
                  Choose your date of birth from the calendar. It follows your device language
                  and region; M-ID stores the exact day.
                </p>
              </div>
              <button className="secondary skip-top" onClick={() => setStep(2)}>
                Skip for now
              </button>
            </div>
            <form onSubmit={saveBirthDateStep} noValidate>
              <div className="birthdate-panel">
                <label htmlFor="birthDate">Date of birth</label>
                <DatePicker
                  id="birthDate"
                  value={birthDate}
                  min="0001-01-01"
                  max={latestBirthDate()}
                  onChange={(value) => {
                    setBirthDate(value);
                    if (error) setError('');
                  }}
                  autoComplete="bday"
                  required
                />
                <p className="field-note">
                  Any real date from one day ago back to year 0001 is accepted. Dates in the
                  future or dates that do not exist are rejected.
                </p>
              </div>
              <button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save and continue'}
              </button>
            </form>
          </>
        )}

        {step === 2 && (
          <>
            <h1>Secure your account</h1>
            <p>Add a second factor so a stolen password is not enough to sign in.</p>
            <div className="grid-stats">
              <div className="stat">
                <div className="stat-value" style={{ fontSize: 16 }}>Authenticator app</div>
                <p style={{ fontSize: 13 }}>Use TOTP codes from your phone.</p>
              </div>
              <div className="stat">
                <div className="stat-value" style={{ fontSize: 16 }}>Recovery codes</div>
                <p style={{ fontSize: 13 }}>One-time codes if you lose your device.</p>
              </div>
              <div className="stat">
                <div className="stat-value" style={{ fontSize: 16 }}>Passkeys</div>
                <p style={{ fontSize: 13 }}>Sign in with your device biometrics.</p>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Link href="/account" className="button">Set up security</Link>
              <button className="secondary" onClick={() => setStep(3)}>I&apos;ll do this later</button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <h1>Connect your apps</h1>
            <p>Your M-ID already works with these apps. No separate passwords needed.</p>
            {apps.map((app) => (
              <div className="row" key={app.name}>
                <span>
                  <strong>{app.name}</strong>
                  <span className="muted" style={{ display: 'block' }}>{app.description}</span>
                </span>
                <span className="badge">ready</span>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <button onClick={finish}>Go to my dashboard</button>
              <Link href="/developer" className="button secondary">Register an app</Link>
            </div>
          </>
        )}

        {error && <p className="error">{error}</p>}
        </div>
      </div>
    </div>
  );
}
