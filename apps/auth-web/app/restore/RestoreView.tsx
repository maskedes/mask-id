'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, demoMode, post } from '@/lib/api';
import FaceScanCapture from '@/components/FaceScanCapture';
import {
  createDemoChallenge,
  createMirpProof,
  findLocalEnrollmentByIdentifier,
  hashProofFactors,
  isValidRestorationPhrase,
  isValidSecretPassword,
  verifyFactorProofLocally,
  verifyMirpProofLocally,
  type MirpChallenge,
} from '@/lib/mirp';
import {
  listRememberedLocations,
  seedDemoLocations,
  type RememberedLocation,
} from '@/lib/location-history';
import AuthAside from '@/components/AuthAside';

const STEPS = [
  'Identity Declaration',
  'Ownership Reconstruction',
  'Proof Generation',
  'Protocol Evaluation',
  'Identity Restoration',
];

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 180));
}

export default function RestoreView() {
  const [step, setStep] = useState(1);
  const [identifier, setIdentifier] = useState('');
  const [phrase, setPhrase] = useState('');
  const [challenge, setChallenge] = useState<MirpChallenge | null>(null);
  const [signature, setSignature] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [secret, setSecret] = useState('');
  const [faceDescriptor, setFaceDescriptor] = useState('');
  const [locationId, setLocationId] = useState('');
  const [locations, setLocations] = useState<ReturnType<typeof listRememberedLocations>>([]);

  useEffect(() => {
    setLocations(demoMode ? seedDemoLocations() : listRememberedLocations());
  }, []);

  /** Combine browser history with the coarse check-ins returned by M-ID. */
  function availableLocations(): RememberedLocation[] {
    const bySignature = new Map<string, RememberedLocation>();
    for (const item of locations) bySignature.set(item.signature.toLowerCase(), item);
    for (const item of challenge?.factors?.locations ?? []) {
      if (!item.signature) continue;
      if (!bySignature.has(item.signature.toLowerCase())) {
        bySignature.set(item.signature.toLowerCase(), {
          id: item.id,
          label: item.label,
          signature: item.signature,
          createdAt: '',
        });
      }
    }
    return Array.from(bySignature.values()).slice(0, 10);
  }

  async function begin(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (demoMode) {
        const record = findLocalEnrollmentByIdentifier(identifier);
        if (!record) {
          throw new ApiError(
            404,
            'identity_unknown',
            'No reconstruction enrollment found in this browser. Enroll in M-ID Management first.',
          );
        }
        setChallenge(createDemoChallenge(record));
      } else {
        const result = await post<MirpChallenge>('/api/mirp/challenge', { identifier });
        setChallenge(result);
      }
      setStep(2);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not start reconstruction');
    } finally {
      setBusy(false);
    }
  }

  async function prove(event: FormEvent) {
    event.preventDefault();
    if (!challenge) return;
    setBusy(true);
    setError('');
    try {
      const normalized = phrase.trim().toUpperCase();
      if (!isValidRestorationPhrase(normalized)) {
        throw new ApiError(400, 'invalid_phrase', 'Use your MID-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX phrase');
      }

      setStep(3);
      await pause();
      const proof = await createMirpProof(challenge, normalized);
      const presentedSecret = secret.trim().toUpperCase();
      if (presentedSecret && !isValidSecretPassword(presentedSecret)) {
        throw new ApiError(400, 'invalid_secret', 'The secret password must be exactly 10 letters');
      }
      const selectedLocation = availableLocations().find((item) => item.id === locationId);
      const factors = await hashProofFactors(challenge.factors?.salt ?? null, {
        secret: presentedSecret || undefined,
        faceDescriptor: faceDescriptor || undefined,
        locationSignature: selectedLocation?.signature,
      });
      setSignature(proof);
      setStep(4);
      await pause();

      if (demoMode) {
        const record = findLocalEnrollmentByIdentifier(identifier);
        if (!record) throw new ApiError(404, 'enrollment_missing', 'No local enrollment found');
        if (!verifyFactorProofLocally(record, factors)) {
          throw new ApiError(401, 'factor_invalid', 'Recovery factor was not accepted');
        }
        const valid = await verifyMirpProofLocally(challenge, normalized, proof);
        if (!valid) throw new ApiError(401, 'proof_invalid', 'Ownership proof was not accepted');
      } else {
        await post('/api/mirp/proof', {
          sessionId: challenge.sessionId,
          signature: proof,
          factors,
        });
      }
      setStep(5);
      setRestored(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ownership proof failed');
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await post('/api/account/password', { password: newPassword });
      setPasswordSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not set a new password');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-split">
      <div className="card">
        <div className="sheet-kicker">Project PHOENIX · MIRP 1.0</div>
        <h1>Restore your digital identity</h1>
        <p>
          No reset links, PINs, security questions or trusted-device approvals. MIRP rebuilds
          ownership from cryptographic proof created before access was lost.
        </p>

        <div className="protocol-steps">
          {STEPS.map((label, index) => {
            const position = index + 1;
            return (
              <div
                key={label}
                className={`protocol-step ${step === position ? 'active' : ''} ${step > position ? 'done' : ''}`}
              >
                <span className="step-number">{step > position ? '✓' : String(position).padStart(2, '0')}</span>
                <span>{label}</span>
              </div>
            );
          })}
        </div>

        {step === 1 && (
          <form onSubmit={begin}>
            <label htmlFor="identifier">Identity Declaration</label>
            <input
              id="identifier"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder="your M-ID"
              autoComplete="username"
              required
            />
            <p className="muted">
              M-ID locates the reconstruction policy without sending a verification code.
            </p>
            <button type="submit" disabled={busy}>
              {busy ? 'Establishing session…' : 'Begin reconstruction'}
            </button>
          </form>
        )}

        {step === 2 && challenge && (
          <div>
            <h2>Ownership Reconstruction</h2>
            <p className="hash-status safe">
              Session <code>{challenge.sessionId.slice(0, 8)}…</code> established. The wrapped
              cryptographic material is ready for your browser.
            </p>
            <p className="muted">
              Hint: {challenge.hint ?? 'Personal restoration phrase'}
            </p>
            <p className="muted">
              Required factors: phrase
              {challenge.factors?.secretConfigured ? ' · 10-letter secret' : ''}
              {challenge.factors?.faceConfigured ? ' · face scan' : ''}
              {(challenge.factors?.locations?.length ?? 0) > 0
                ? ' · remembered location or recent check-in'
                : ''}
            </p>
            <button onClick={() => setStep(3)}>Continue to Proof Generation</button>
          </div>
        )}

        {step === 3 && challenge && (
          <form onSubmit={prove}>
            <label htmlFor="phrase">Restoration phrase</label>
            <input
              id="phrase"
              value={phrase}
              onChange={(event) => setPhrase(event.target.value)}
              placeholder="MID-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
              autoComplete="off"
              spellCheck={false}
              required
            />
            <p className="muted">
              Your phrase never leaves this browser. It unwraps a private key that signs a
              one-time server challenge.
            </p>

            {challenge.factors?.secretConfigured && (
              <>
                <label htmlFor="secret">10-letter secret password</label>
                <input
                  id="secret"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value.toUpperCase())}
                  placeholder="ABCDEFGHIJ"
                  maxLength={10}
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </>
            )}

            {challenge.factors?.faceConfigured && (
              <>
                <label>Face scan</label>
                {faceDescriptor ? (
                  <p className="hash-status safe">
                    Face captured.{' '}
                    <button type="button" className="link-button" onClick={() => setFaceDescriptor('')}>
                      Scan again
                    </button>
                  </p>
                ) : (
                  <FaceScanCapture onCapture={setFaceDescriptor} label="Scan your face" />
                )}
              </>
            )}

            {availableLocations().length > 0 && (
              <>
                <label htmlFor="location">Remembered location or recent check-in</label>
                <select
                  id="location"
                  value={locationId}
                  onChange={(event) => setLocationId(event.target.value)}
                  required
                >
                  <option value="">Select a place you remember</option>
                  {availableLocations().map((location) => (
                    <option key={location.id} value={location.id}>{location.label}</option>
                  ))}
                </select>
              </>
            )}

            <button type="submit" disabled={busy}>
              {busy ? 'Generating proof…' : 'Generate ownership proof'}
            </button>
          </form>
        )}

        {step === 4 && (
          <div>
            <h2>Protocol Evaluation</h2>
            <p className="muted">Verifying the signature, challenge validity and policy…</p>
            {signature && <p><code>{signature.slice(0, 24)}…</code></p>}
          </div>
        )}

        {step === 5 && restored && (
          <div>
            <h2>Identity Restored</h2>
            <p className="hash-status safe">
              Ownership established. Previous sessions, tokens and password were invalidated.
            </p>
            <form onSubmit={savePassword}>
              <label htmlFor="newPassword">Set a new password</label>
              <input
                id="newPassword"
                type="password"
                autoComplete="new-password"
                minLength={12}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                placeholder="At least 12 characters"
                required
              />
              <button type="submit" disabled={busy || passwordSaved}>
                {passwordSaved ? 'Password saved' : busy ? 'Saving…' : 'Save new password'}
              </button>
            </form>
            <p className="muted">
              <Link href="/account" className="link">Continue to M-ID Management →</Link>
            </p>
          </div>
        )}

        {error && <p className="error">{error}</p>}
      </div>
      <AuthAside
        title="Project PHOENIX"
        body="If every secret, device and ownership proof is lost, no protocol can safely establish ownership. Enroll MIRP while you still have access."
        imageSrc="/restore-house.svg"
        imageAlt="A house being repaired and rebuilt, half damaged with scaffolding and half restored"
      />
    </div>
  );
}
