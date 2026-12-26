'use client';

import { useEffect, useState } from 'react';
import { ApiError, liveApi } from '@/lib/api';
import ManagementNav from '../ManagementNav';

interface AccountResponse {
  identities: unknown[];
}

interface SecurityResponse {
  sessions: unknown[];
  events: unknown[];
  connectedApps: number;
}

interface LocationHistoryResponse {
  locations: unknown[];
}

function browserStorageBytes(): number {
  if (typeof localStorage === 'undefined') return 0;
  let total = 0;
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (!key?.startsWith('m-id:')) continue;
    total += key.length + (localStorage.getItem(key)?.length ?? 0);
  }
  return total;
}

export default function AccountSpacePage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [counts, setCounts] = useState({
    identities: 0,
    sessions: 0,
    events: 0,
    connections: 0,
    checkIns: 0,
  });
  const [localBytes, setLocalBytes] = useState(0);

  useEffect(() => {
    Promise.all([
      liveApi<AccountResponse>('/api/account'),
      liveApi<SecurityResponse>('/api/security'),
      liveApi<LocationHistoryResponse>('/api/security/location-history'),
    ])
      .then(([account, security, history]) => {
        setCounts({
          identities: account.identities?.length ?? 0,
          sessions: security.sessions?.length ?? 0,
          events: security.events?.length ?? 0,
          connections: security.connectedApps ?? 0,
          checkIns: history.locations?.length ?? 0,
        });
        setLocalBytes(browserStorageBytes());
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : 'Could not load account space');
        setLoading(false);
      });
  }, []);

  const rows = [
    { label: 'Verified identities', value: `${counts.identities} records`, detail: 'Your M-ID and phone identities.' },
    { label: 'Active sessions', value: `${counts.sessions} sessions`, detail: 'Devices currently signed in with your account.' },
    { label: 'Connected applications', value: `${counts.connections} apps`, detail: 'Applications with an active M-ID grant.' },
    { label: 'Recovery check-ins', value: `${counts.checkIns} places`, detail: 'Coarse location cells used only for account recovery.' },
    { label: 'Security activity', value: `${counts.events} events`, detail: 'Audit entries for changes made to your account.' },
    { label: 'Browser-only data', value: `${localBytes} characters`, detail: 'Local preferences and recovery settings kept on this device.' },
  ];

  return (
    <div className="card">
      <ManagementNav current="space" />
      <h1>Account Space</h1>
      <p>
        M-ID is an identity service, not a file drive. This screen shows the account
        data M-ID keeps and the small amount of recovery data kept only in this browser.
      </p>
      {error && <p className="error">{error}</p>}
      {loading ? <p className="muted">Measuring your account space…</p> : (
        <>
          <div className="grid-stats">
            <div className="stat">
              <div className="stat-label">Server records</div>
              <div className="stat-value">{counts.identities + counts.sessions + counts.connections + counts.checkIns + counts.events}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Browser records</div>
              <div className="stat-value">{localBytes > 0 ? 'Yes' : 'None'}</div>
            </div>
            <div className="stat">
              <div className="stat-label">File storage</div>
              <div className="stat-value" style={{ fontSize: 16 }}>Not used</div>
            </div>
          </div>

          <h2>What is stored</h2>
          {rows.map((row) => (
            <div className="row" key={row.label}>
              <span>
                <strong>{row.label}</strong>
                <span className="muted" style={{ display: 'block' }}>{row.detail}</span>
              </span>
              <span className="badge">{row.value}</span>
            </div>
          ))}

          <h2>What is never stored</h2>
          <p className="muted">
            M-ID never stores your restoration phrase, camera images, face descriptors,
            exact GPS coordinates or password in plaintext. Recovery proofs use one-way
            hashes and coarse cells only.
          </p>
        </>
      )}
    </div>
  );
}
