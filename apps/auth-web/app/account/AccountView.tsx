'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError, demoMode, post } from '@/lib/api';
import { usePreferences } from '@/lib/preferences';
import ManagementNav from './ManagementNav';
import FaceScanCapture from '@/components/FaceScanCapture';
import {
  clearLocalEnrollment,
  createDemoChallenge,
  createMirpEnrollment,
  createMirpProof,
  generateRestorationPhrase,
  hashProofFactors,
  isValidRestorationPhrase,
  isValidSecretPassword,
  loadLocalEnrollment,
  saveLocalEnrollment,
  verifyFactorProofLocally,
  verifyMirpProofLocally,
  type MirpChallenge,
  type MirpStatus,
} from '@/lib/mirp';
import {
  listRememberedLocations,
  rememberCurrentLocation,
  rememberLocation,
  seedDemoLocations,
  type RememberedLocation,
} from '@/lib/location-history';

interface Identity { type: string; value: string; verified_at: string | null }
interface Session {
  id: string;
  user_agent: string | null;
  ip: string | null;
  last_seen_at: string;
}
interface Connection { client_id: string; name: string; scope: string; granted_at: string }
interface Me {
  user: { id: string; display_name: string | null; email_verified_at: string | null };
  identities: Identity[];
  mfa: { totpEnabled: boolean };
}
interface SecurityEvent { event: string; metadata: unknown; created_at: string }
interface Security {
  mfa: { totpEnabled: boolean; recoveryCodesRemaining: number; passkeys: number };
  recoveryAccount?: MirpStatus;
  currentSessionId: string;
  sessions: Session[];
  connectedApps: number;
  events: SecurityEvent[];
}
interface ServerLocation {
  id: string;
  label: string;
  cell: string;
  capturedAt: string;
  source: string;
}
interface LocationHistoryResponse {
  autoLocationEnabled: boolean;
  locations: ServerLocation[];
}

const emptyMirp: MirpStatus = {
  enrolled: false,
  version: null,
  hint: null,
  minAgeHours: 0,
  factorSalt: null,
  secretConfigured: false,
  faceConfigured: false,
  locations: [],
  createdAt: null,
  rotatedAt: null,
  lastUsedAt: null,
};

function fail(err: unknown): string {
  return err instanceof ApiError ? err.message : 'MIRP update failed';
}

export default function AccountView() {
  const { formatDate } = usePreferences();
  const [me, setMe] = useState<Me | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState('');
  const [connections, setConnections] = useState<Connection[]>([]);
  const [security, setSecurity] = useState<Security | null>(null);
  const [error, setError] = useState('');
  const [enrollSecret, setEnrollSecret] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [mirp, setMirp] = useState<MirpStatus>(emptyMirp);
  const [policyHint, setPolicyHint] = useState('');
  const [currentPhrase, setCurrentPhrase] = useState('');
  const [newPhrase, setNewPhrase] = useState('');
  const [mirpMessage, setMirpMessage] = useState('');
  const [secret, setSecret] = useState('');
  const [currentSecret, setCurrentSecret] = useState('');
  const [faceDescriptor, setFaceDescriptor] = useState('');
  const [currentFaceDescriptor, setCurrentFaceDescriptor] = useState('');
  const [locations, setLocations] = useState<RememberedLocation[]>([]);
  const [selectedLocationIds, setSelectedLocationIds] = useState<string[]>([]);
  const [currentLocationId, setCurrentLocationId] = useState('');
  const [newLocationLabel, setNewLocationLabel] = useState('');
  const [serverLocations, setServerLocations] = useState<ServerLocation[]>([]);
  const [autoLocationEnabled, setAutoLocationEnabled] = useState(false);

  async function load() {
    try {
      const [profile, securityData, connectionList, mirpStatus, locationHistory] = await Promise.all([
        api<Me>('/api/account'),
        api<Security>('/api/security'),
        api<{ connections: Connection[] }>('/api/connected-apps'),
        api<MirpStatus>('/api/mirp/status'),
        api<LocationHistoryResponse>('/api/security/location-history'),
      ]);
      setMe(profile);
      setSecurity(securityData);
      setSessions(securityData.sessions);
      setCurrentSessionId(securityData.currentSessionId);
      setConnections(connectionList.connections);
      setMirp(mirpStatus);
      setServerLocations(locationHistory.locations ?? []);
      setAutoLocationEnabled(Boolean(locationHistory.autoLocationEnabled));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load account');
    }
  }

  useEffect(() => { void load(); }, []);

  useEffect(() => {
    setLocations(demoMode ? seedDemoLocations() : listRememberedLocations());
  }, []);

  function identifierFor(profile: Me): string {
    return profile.identities.find((identity) => identity.type === 'email')?.value ?? 'Unnamed M-ID';
  }

  /** Local labels plus server-side automatic check-ins, deduplicated by cell. */
  function allLocations(): RememberedLocation[] {
    const bySignature = new Map<string, RememberedLocation>();
    for (const item of locations) bySignature.set(item.signature.toLowerCase(), item);
    for (const item of serverLocations) {
      const signature = item.cell;
      if (!bySignature.has(signature.toLowerCase())) {
        bySignature.set(signature, {
          id: item.id,
          label: item.label,
          signature,
          createdAt: item.capturedAt,
        });
      }
    }
    return Array.from(bySignature.values()).slice(0, 10);
  }

  async function toggleAutoLocation(enabled: boolean) {
    setError('');
    setAutoLocationEnabled(enabled);
    if (demoMode) return;
    try {
      const result = await api<{ ok: boolean; enabled: boolean }>('/api/security/location-history', {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
      setAutoLocationEnabled(result.enabled);
    } catch (err) {
      setAutoLocationEnabled(!enabled);
      setError(err instanceof ApiError ? err.message : 'Could not update check-in settings');
    }
  }

  function readCoarseCell(): Promise<{ cell: string; label: string }> {
    if (!navigator.geolocation) {
      return Promise.reject(new Error('Location is not available in this browser'));
    }
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const lat = position.coords.latitude.toFixed(2);
          const lon = position.coords.longitude.toFixed(2);
          resolve({ cell: `geo:${lat}:${lon}`, label: `Near ${lat}, ${lon}` });
        },
        reject,
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 5 * 60 * 1000 },
      );
    });
  }

  async function captureCurrentServerLocation() {
    setError('');
    try {
      const sample = await readCoarseCell();
      setLocations(await rememberCurrentLocation(sample.label));
      if (demoMode) {
        setServerLocations((items) => [
          {
            id: `demo-server-${Date.now()}`,
            label: sample.label,
            cell: sample.cell,
            capturedAt: new Date().toISOString(),
            source: 'account',
          },
          ...items,
        ].slice(0, 10));
        return;
      }
      const result = await post<LocationHistoryResponse>('/api/security/location-history', {
        cell: sample.cell,
        label: sample.label,
        source: 'account',
      });
      setServerLocations(result.locations ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the location check-in');
    }
  }

  async function removeServerLocation(id: string) {
    setError('');
    try {
      if (!demoMode) {
        await api(`/api/security/location-history/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      setServerLocations((items) => items.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove the check-in');
    }
  }

  async function enrollMirp() {
    if (!me) return;
    setError('');
    setMirpMessage('');
    try {
      const cleanSecret = secret.trim().toUpperCase();
      if (cleanSecret && !isValidSecretPassword(cleanSecret)) {
        throw new ApiError(400, 'invalid_secret', 'The secret password must be exactly 10 letters');
      }
      const selectedLocations = locations
        .filter((location) => selectedLocationIds.includes(location.id))
        .slice(0, 10);
      const phrase = generateRestorationPhrase();
      const enrollment = await createMirpEnrollment(phrase, policyHint, {
        secret: cleanSecret || undefined,
        faceDescriptor: faceDescriptor || undefined,
        locations: selectedLocations,
      });
      const result = await post<{ version: number }>('/api/mirp/enroll', enrollment);
      if (demoMode) {
        saveLocalEnrollment({
          ...enrollment,
          userId: me.user.id,
          identifier: identifierFor(me),
          version: result.version,
          createdAt: new Date().toISOString(),
        });
      }
      setNewPhrase(phrase);
      setPolicyHint('');
      setSecret('');
      setFaceDescriptor('');
      setMirp({
        enrolled: true,
        version: result.version,
        hint: enrollment.hint,
        minAgeHours: 0,
        factorSalt: enrollment.factorSalt,
        secretConfigured: Boolean(enrollment.secretHash),
        faceConfigured: Boolean(enrollment.faceHash),
        locations: enrollment.locations.map(({ id, label }) => ({ id, label })),
        createdAt: new Date().toISOString(),
        rotatedAt: null,
        lastUsedAt: null,
      });
      setMirpMessage(
        'MIRP enrollment complete. Save this phrase now — it is shown only once and is never stored by M-ID.',
      );
    } catch (err) {
      setError(fail(err));
    }
  }

  async function rotateMirp() {
    if (!me) return;
    setError('');
    setMirpMessage('');
    try {
      const phrase = currentPhrase.trim().toUpperCase();
      if (!isValidRestorationPhrase(phrase)) {
        throw new ApiError(400, 'invalid_phrase', 'Enter your current MID restoration phrase');
      }

      let challenge: MirpChallenge;
      if (demoMode) {
        const record = loadLocalEnrollment(me.user.id);
        if (!record) throw new ApiError(404, 'enrollment_missing', 'No local enrollment found');
        challenge = createDemoChallenge(record, 'rotate');
      } else {
        challenge = await post<MirpChallenge>('/api/mirp/challenge', {
          identifier: identifierFor(me),
          purpose: 'rotate',
        });
      }
      const signature = await createMirpProof(challenge, phrase);
      const currentLocation = locations.find((item) => item.id === currentLocationId);
      const factorProof = await hashProofFactors(challenge.factors?.salt ?? null, {
        secret: currentSecret.trim().toUpperCase() || undefined,
        faceDescriptor: currentFaceDescriptor || undefined,
        locationSignature: currentLocation?.signature,
      });
      if (demoMode) {
        const record = loadLocalEnrollment(me.user.id);
        if (!record) throw new ApiError(404, 'enrollment_missing', 'No local enrollment found');
        if (!verifyFactorProofLocally(record, factorProof)) {
          throw new ApiError(401, 'factor_invalid', 'Current recovery factor was not accepted');
        }
      }

      const cleanSecret = secret.trim().toUpperCase();
      if (cleanSecret && !isValidSecretPassword(cleanSecret)) {
        throw new ApiError(400, 'invalid_secret', 'The secret password must be exactly 10 letters');
      }
      const selectedLocations = locations
        .filter((location) => selectedLocationIds.includes(location.id))
        .slice(0, 10);
      const nextPhrase = generateRestorationPhrase();
      const enrollment = await createMirpEnrollment(nextPhrase, policyHint, {
        secret: cleanSecret || undefined,
        faceDescriptor: faceDescriptor || undefined,
        locations: selectedLocations,
      });

      if (demoMode) {
        const valid = await verifyMirpProofLocally(challenge, phrase, signature);
        if (!valid) throw new ApiError(401, 'proof_invalid', 'Current restoration phrase was not accepted');
        saveLocalEnrollment({
          ...enrollment,
          userId: me.user.id,
          identifier: identifierFor(me),
          version: challenge.policyVersion + 1,
          createdAt: new Date().toISOString(),
        });
      } else {
        await post('/api/mirp/rotate', {
          sessionId: challenge.sessionId,
          signature,
          factors: factorProof,
          ...enrollment,
        });
      }

      setNewPhrase(nextPhrase);
      setCurrentPhrase('');
      setCurrentSecret('');
      setCurrentFaceDescriptor('');
      setCurrentLocationId('');
      setPolicyHint('');
      setSecret('');
      setFaceDescriptor('');
      setMirp({
        ...mirp,
        version: challenge.policyVersion + 1,
        hint: enrollment.hint,
        factorSalt: enrollment.factorSalt,
        secretConfigured: Boolean(enrollment.secretHash),
        faceConfigured: Boolean(enrollment.faceHash),
        locations: enrollment.locations.map(({ id, label }) => ({ id, label })),
        rotatedAt: new Date().toISOString(),
      });
      setMirpMessage('Reconstruction policy rotated. The old phrase no longer works.');
    } catch (err) {
      setError(fail(err));
    }
  }

  async function removeMirp() {
    if (!me) return;
    setError('');
    setMirpMessage('');
    try {
      await api('/api/mirp/policy', { method: 'DELETE' });
      if (demoMode) clearLocalEnrollment(me.user.id);
      setMirp(emptyMirp);
      setNewPhrase('');
      setCurrentPhrase('');
      setMirpMessage('MIRP enrollment removed.');
    } catch (err) {
      setError(fail(err));
    }
  }

  async function enroll() {
    setEnrollSecret(await post('/api/mfa/totp/enroll', {}));
  }

  async function enableTotp() {
    const result = await post<{ recoveryCodes: string[] }>('/api/mfa/totp/enable', {
      code: totpCode,
    });
    setRecoveryCodes(result.recoveryCodes);
    setEnrollSecret(null);
    await load();
  }

  async function logout() {
    await post('/api/logout', {});
    window.location.href = '/';
  }

  function addLocation() {
    setLocations(rememberLocation(newLocationLabel));
    setNewLocationLabel('');
  }

  async function addCurrentLocation() {
    try {
      setLocations(await rememberCurrentLocation());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read location');
    }
  }

  function factorInputs(mode: 'new' | 'current') {
    const isNew = mode === 'new';
    const secretValue = isNew ? secret : currentSecret;
    const setSecretValue = isNew ? setSecret : setCurrentSecret;
    const descriptor = isNew ? faceDescriptor : currentFaceDescriptor;
    const setDescriptor = isNew ? setFaceDescriptor : setCurrentFaceDescriptor;
    const availableLocations = allLocations();
    return (
      <div className="mirp-factors">
        <h3>{isNew ? 'Recovery factors for the new policy' : 'Existing recovery factors (required to rotate)'}</h3>
        <label htmlFor={`${mode}-secret`}>
          {isNew ? 'Secret password (optional, exactly 10 letters)' : 'Current secret password (if enrolled)'}
        </label>
        <input
          id={`${mode}-secret`}
          value={secretValue}
          onChange={(event) => setSecretValue(event.target.value.toUpperCase())}
          placeholder="ABCDEFGHIJ"
          maxLength={10}
          autoComplete="off"
          spellCheck={false}
        />
        <p className="muted">A private 10-letter secret known only to you, used only when recovering a lost account.</p>

        <label>{isNew ? 'Real face scan (optional)' : 'Current face (if enrolled)'}</label>
        {descriptor ? (
          <p className="hash-status safe">
            Face captured — only a one-way hash will be stored.{' '}
            <button className="link-button" onClick={() => setDescriptor('')}>Clear</button>
          </p>
        ) : (
          <FaceScanCapture onCapture={(value) => setDescriptor(value)} />
        )}

        <label>
          {isNew
            ? 'Remembered locations (select up to 10 from your location history)'
            : 'Remembered location (if enrolled)'}
        </label>
        <div className="location-history">
          {availableLocations.length === 0 && <p className="muted">No remembered locations yet.</p>}
          {availableLocations.map((location) => (
            <label className="location-option" key={location.id}>
              <input
                type={isNew ? 'checkbox' : 'radio'}
                checked={isNew
                  ? selectedLocationIds.includes(location.id)
                  : currentLocationId === location.id}
                onChange={() => {
                  if (isNew) {
                    setSelectedLocationIds((ids) =>
                      ids.includes(location.id)
                        ? ids.filter((id) => id !== location.id)
                        : [...ids, location.id].slice(0, 10),
                    );
                  } else {
                    setCurrentLocationId(location.id);
                  }
                }}
              />
              <span>{location.label}</span>
              <span className="muted">{formatDate(location.createdAt, { dateOnly: true })}</span>
            </label>
          ))}
        </div>
        <div className="actions">
          <input
            aria-label="New location label"
            value={newLocationLabel}
            onChange={(event) => setNewLocationLabel(event.target.value)}
            placeholder="Add a location label (e.g. Home)"
            maxLength={120}
          />
          <button type="button" className="secondary" onClick={addLocation}>Add</button>
          <button type="button" className="secondary" onClick={addCurrentLocation}>Use current location</button>
        </div>
      </div>
    );
  }

  if (error) return <div className="card"><ManagementNav current="security" /><h1>Security &amp; safety</h1><p className="error">{error}</p></div>;
  if (!me) return <div className="card">Loading…</div>;

  return (
    <div className="account-single">
      <div className="card">
      <ManagementNav current="security" />
      <h1>Security &amp; safety</h1>
      <p>
        Manage how you sign in, how you recover your account, and which devices and
        applications still have access.
      </p>

      <div className="grid-stats">
        <a className="stat stat-link" href="#security-totp">
          <div className="stat-label">Two-factor</div>
          <div className="stat-value" style={{ fontSize: 18 }}>{security?.mfa.totpEnabled ? 'On' : 'Off'}</div>
        </a>
        <a className="stat stat-link" href="#security-mirp">
          <div className="stat-label">MIRP</div>
          <div className="stat-value" style={{ fontSize: 18 }}>{mirp.enrolled ? `Enrolled (v${mirp.version})` : 'Not enrolled'}</div>
        </a>
        <a className="stat stat-link" href="#security-checkins">
          <div className="stat-label">Auto check-ins</div>
          <div className="stat-value" style={{ fontSize: 18 }}>{autoLocationEnabled ? 'On' : 'Off'} ({serverLocations.length}/10)</div>
        </a>
        <a className="stat stat-link" href="#security-totp">
          <div className="stat-label">Recovery codes</div>
          <div className="stat-value">{security?.mfa.recoveryCodesRemaining ?? 0}</div>
        </a>
        <a className="stat stat-link" href="#security-totp">
          <div className="stat-label">Passkeys</div>
          <div className="stat-value">{security?.mfa.passkeys ?? 0}</div>
        </a>
        <a className="stat stat-link" href="#security-sessions">
          <div className="stat-label">Devices</div>
          <div className="stat-value">{sessions.length}</div>
        </a>
      </div>

      <h2>Sign-in methods</h2>
      <div className="recovery-method" id="security-mirp">
        <div className="row">
          <span>
            <strong>MIRP reconstruction policy</strong>{' '}
            <span className="muted">Project PHOENIX · cryptographic ownership</span>
          </span>
          <span className={mirp.enrolled ? 'badge' : 'badge draft'}>
            {mirp.enrolled ? `v${mirp.version}` : 'Not enrolled'}
          </span>
        </div>

        {!mirp.enrolled ? (
          <>
            <p className="muted">
              Enroll a restoration phrase that only you know. M-ID stores a public key and a
              wrapped private key — never the phrase or plaintext private key. No reset links,
              PINs, security questions or trusted-device approvals are used.
            </p>
            <label htmlFor="policyHint">Hint (optional — never the phrase)</label>
            <input
              id="policyHint"
              value={policyHint}
              onChange={(event) => setPolicyHint(event.target.value)}
              placeholder="e.g. my safe"
              maxLength={80}
            />
            {factorInputs('new')}
            <button onClick={enrollMirp}>Enroll in Project PHOENIX</button>
            <p className="muted">
              Restore later at <Link href="/restore" className="link">/restore</Link>.
            </p>
          </>
        ) : (
          <>
            <p className="muted">
              Hint: {mirp.hint ?? 'Personal restoration phrase'}
              {mirp.createdAt ? ` · Enrolled ${formatDate(mirp.createdAt, { dateOnly: true })}` : ''}
              {mirp.rotatedAt ? ` · Rotated ${formatDate(mirp.rotatedAt, { dateOnly: true })}` : ''}
            </p>
            <label htmlFor="currentPhrase">Current phrase (required to rotate)</label>
            <input
              id="currentPhrase"
              value={currentPhrase}
              onChange={(event) => setCurrentPhrase(event.target.value)}
              placeholder="MID-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
              autoComplete="off"
              spellCheck={false}
            />
            {factorInputs('current')}
            <label htmlFor="newHint">Hint for the next phrase (optional)</label>
            <input
              id="newHint"
              value={policyHint}
              onChange={(event) => setPolicyHint(event.target.value)}
              placeholder="e.g. my new safe"
              maxLength={80}
            />
            <div className="actions">
              <button className="secondary" onClick={rotateMirp}>Rotate reconstruction key</button>
              <button className="secondary" onClick={removeMirp}>Remove enrollment</button>
            </div>
          </>
        )}

        {newPhrase && (
          <div className="recovery-key-box">
            <span className="muted">Save your restoration phrase now — shown only once:</span>
            <code className="recovery-key">{newPhrase}</code>
            <button
              className="secondary"
              onClick={() => { void navigator.clipboard?.writeText(newPhrase); }}
            >
              Copy
            </button>
          </div>
        )}
        {mirpMessage && <p className="hash-status safe">{mirpMessage}</p>}
      </div>

      <div className="recovery-method" id="security-checkins">
        <div className="row">
          <span>
            <strong>Automatic recovery check-ins</strong>{' '}
            <span className="muted">Optional · MIRP location factor</span>
          </span>
          <label>
            <input
              type="checkbox"
              checked={autoLocationEnabled}
              onChange={(event) => void toggleAutoLocation(event.target.checked)}
            />{' '}
            {autoLocationEnabled ? 'On' : 'Off'}
          </label>
        </div>
        <p className="muted">
          When enabled, apps using the M-ID SDK send a coarse location cell (two decimal places)
          whenever M-ID authentication starts or refreshes. Browsers cannot track silently in the
          background; location permission is requested by the app, and you can turn this off here.
        </p>
        <div className="actions">
          <button
            type="button"
            className="secondary"
            disabled={!autoLocationEnabled}
            onClick={() => void captureCurrentServerLocation()}
          >
            Check in now
          </button>
        </div>
        <div className="location-history">
          {serverLocations.length === 0 && <p className="muted">No server-side check-ins yet.</p>}
          {serverLocations.map((location) => (
            <div className="row" key={location.id}>
              <span>
                {location.label} <span className="muted">({location.cell})</span>
              </span>
              <span className="muted">{formatDate(location.capturedAt)}</span>
              <button
                type="button"
                className="link-button"
                onClick={() => void removeServerLocation(location.id)}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      </div>

      {me.identities.map((identity) => (
        <div className="row" key={`${identity.type}:${identity.value}`}>
          <span>{identity.value} <span className="muted">({identity.type})</span></span>
          <span className="muted">{identity.verified_at ? 'Verified' : 'Unverified'}</span>
        </div>
      ))}

      <h2 id="security-totp">Account security</h2>
      <div className="row">
        <span>Authenticator app (TOTP)</span>
        <span className="muted">{security?.mfa.totpEnabled ? 'Enabled' : 'Not enabled'}</span>
      </div>
      <div className="row">
        <span>Recovery codes remaining</span>
        <span className="muted">{security?.mfa.recoveryCodesRemaining ?? 0}</span>
      </div>
      <div className="row">
        <span>Passkeys</span>
        <span className="muted">{security?.mfa.passkeys ?? 0}</span>
      </div>
      {!me.mfa.totpEnabled && !enrollSecret && (
        <button onClick={enroll}>Set up an authenticator app</button>
      )}
      {enrollSecret && (
        <div>
          <p>Add this secret to your authenticator app, then enter a code:</p>
          <p><code>{enrollSecret.secret}</code></p>
          <input
            inputMode="numeric"
            placeholder="000000"
            value={totpCode}
            onChange={(event) => setTotpCode(event.target.value)}
          />
          <button onClick={enableTotp}>Enable</button>
        </div>
      )}
      {recoveryCodes.length > 0 && (
        <div>
          <p>Save these recovery codes now — they are shown once:</p>
          <p><code>{recoveryCodes.join(' ')}</code></p>
        </div>
      )}

      <h2 id="security-sessions">Active sessions</h2>
      {sessions.map((session) => (
        <div className="row" key={session.id}>
          <span>{session.user_agent ?? 'Unknown device'} · {session.ip ?? 'unknown IP'}</span>
          {session.id === currentSessionId ? (
            <span className="muted">This device</span>
          ) : (
            <button
              className="secondary"
              onClick={async () => {
                await api(`/api/sessions/${session.id}`, { method: 'DELETE' });
                await load();
              }}
            >
              Revoke
            </button>
          )}
        </div>
      ))}

      <h2>Connected applications</h2>
      {connections.length === 0 && <p className="muted">None yet.</p>}
      {connections.map((connection) => (
        <div className="row" key={connection.client_id}>
          <span>{connection.name} <span className="muted">({connection.scope})</span></span>
          <button
            className="secondary"
            onClick={async () => {
              await api(`/api/connected-apps/${connection.client_id}`, { method: 'DELETE' });
              await load();
            }}
          >
            Disconnect
          </button>
        </div>
      ))}

      <h2>Recent security activity</h2>
      {(security?.events ?? []).length === 0 && <p className="muted">No events yet.</p>}
      {(security?.events ?? []).map((event, index) => (
        <div className="row" key={`${event.created_at}:${index}`}>
          <span>{event.event}</span>
          <span className="muted">{formatDate(event.created_at)}</span>
        </div>
      ))}

      <h2>Quick links</h2>
      <div className="app-chips">
        <Link href="/onboarding" className="app-chip">Onboarding</Link>
        <Link href="/restore" className="app-chip">Restore</Link>
        <Link href="/developer" className="app-chip">Developer</Link>
        <Link href="/admin" className="app-chip">Admin</Link>
      </div>

      <button onClick={logout}>Sign out</button>
      </div>
    </div>
  );
}
