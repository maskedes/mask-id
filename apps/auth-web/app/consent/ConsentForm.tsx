'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError, api, post } from '@/lib/api';

const scopeLabels: Record<string, string> = {
  openid: 'Sign you in',
  profile: 'Your name and profile picture',
  email: 'Your M-ID',
  phone: 'Your phone number',
  offline_access: 'Stay signed in',
};

export default function ConsentForm() {
  const params = useSearchParams();
  const requestToken = params.get('request') ?? '';
  const [clientName, setClientName] = useState('an application');
  const [scopes, setScopes] = useState<string[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ clientName: string; scopes: string[] }>(
      `/api/consent-info?request=${encodeURIComponent(requestToken)}`,
    )
      .then((info) => {
        setClientName(info.clientName);
        setScopes(info.scopes);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Invalid request'));
  }, [requestToken]);

  async function decide(approved: boolean) {
    const result = await post<{ redirectTo: string }>('/api/consent', {
      request: requestToken,
      approved,
    });
    window.location.href = result.redirectTo;
  }

  return (
    <div className="card">
      <h1>Authorize {clientName}</h1>
      <p>{clientName} is asking to use your M-ID.</p>
      {scopes.length > 0 && (
        <>
          <h2>Access requested</h2>
          <ul>
            {scopes.map((scope) => <li key={scope}>{scopeLabels[scope] ?? scope}</li>)}
          </ul>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <div style={{ display: 'flex', gap: 12 }}>
        <button onClick={() => decide(true)} disabled={Boolean(error)}>Allow</button>
        <button className="secondary" onClick={() => decide(false)} disabled={Boolean(error)}>
          Deny
        </button>
      </div>
    </div>
  );
}
