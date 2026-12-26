'use client';

import { useEffect, useState } from 'react';
import { ApiError, liveApi } from '@/lib/api';
import { usePreferences } from '@/lib/preferences';
import ManagementNav from '../ManagementNav';

interface Connection {
  client_id: string;
  name: string;
  scope: string;
  granted_at: string;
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

export default function PrivacyPage() {
  const { formatDate } = usePreferences();
  const [connections, setConnections] = useState<Connection[]>([]);
  const [locations, setLocations] = useState<ServerLocation[]>([]);
  const [autoLocationEnabled, setAutoLocationEnabled] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);

  async function load() {
    setError('');
    try {
      const [appData, locationData] = await Promise.all([
        liveApi<{ connections: Connection[] }>('/api/connected-apps'),
        liveApi<LocationHistoryResponse>('/api/security/location-history'),
      ]);
      setConnections(appData.connections ?? []);
      setLocations(locationData.locations ?? []);
      setAutoLocationEnabled(Boolean(locationData.autoLocationEnabled));
      setLoading(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your privacy settings');
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function revokeApp(clientId: string) {
    setMessage('');
    setError('');
    try {
      await liveApi(`/api/connected-apps/${encodeURIComponent(clientId)}`, { method: 'DELETE' });
      setMessage('That app no longer has access to your M-ID.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not revoke that app');
    }
  }

  async function deleteLocation(id: string) {
    setMessage('');
    setError('');
    try {
      await liveApi(`/api/security/location-history/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setMessage('That recovery check-in has been removed.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove that check-in');
    }
  }

  async function setAutoLocation(enabled: boolean) {
    setMessage('');
    setError('');
    try {
      await liveApi('/api/security/location-history', {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
      setAutoLocationEnabled(enabled);
      setMessage(enabled ? 'Automatic recovery check-ins are on.' : 'Automatic recovery check-ins are off.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not change recovery check-ins');
    }
  }

  async function downloadData() {
    setMessage('');
    setError('');
    try {
      const [account, security, apps, history] = await Promise.all([
        liveApi('/api/account'),
        liveApi('/api/security'),
        liveApi('/api/connected-apps'),
        liveApi('/api/security/location-history'),
      ]);
      const blob = new Blob(
        [JSON.stringify({ generatedAt: new Date().toISOString(), account, security, apps, history }, null, 2)],
        { type: 'application/json' },
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'm-id-data.json';
      link.click();
      URL.revokeObjectURL(url);
      setMessage('Your M-ID data export has been downloaded.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not export your data');
    }
  }

  return (
    <div className="card">
      <ManagementNav current="privacy" />
      <h1>Data &amp; privacy</h1>
      <p>
        M-ID stores account data, app permissions and coarse recovery check-ins.
        Your restoration phrase, camera images and precise locations are never stored.
      </p>

      {message && <p className="hash-status safe">{message}</p>}
      {error && <p className="error">{error}</p>}
      {loading ? <p className="muted">Loading privacy settings…</p> : (
        <>
          <h2>Your data</h2>
          <div className="grid-stats">
            <div className="stat">
              <div className="stat-label">Connected apps</div>
              <div className="stat-value">{connections.length}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Recovery check-ins</div>
              <div className="stat-value">{locations.length}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Auto check-ins</div>
              <div className="stat-value">{autoLocationEnabled ? 'On' : 'Off'}</div>
            </div>
          </div>
          <button className="secondary" onClick={downloadData}>Download my data</button>

          <h2>App permissions</h2>
          {connections.length === 0 ? (
            <p className="empty">No app currently has access to your M-ID.</p>
          ) : (
            connections.map((connection) => (
              <div className="row" key={connection.client_id}>
                <span>
                  <strong>{connection.name}</strong>
                  <span className="muted" style={{ display: 'block' }}>{connection.scope}</span>
                </span>
                <button
                  className="secondary"
                  onClick={() => revokeApp(connection.client_id)}
                >
                  Revoke
                </button>
              </div>
            ))
          )}

          <h2>Recovery check-ins</h2>
          <label className="check-row" htmlFor="privacyAutoLocation">
            <input
              id="privacyAutoLocation"
              type="checkbox"
              checked={autoLocationEnabled}
              onChange={(event) => setAutoLocation(event.target.checked)}
            />
            <span>Allow coarse recovery check-ins from connected apps</span>
          </label>
          <p className="field-note">
            Apps can only send rounded location cells or labels. No precise coordinates
            are stored on M-ID servers.
          </p>
          {locations.length === 0 ? (
            <p className="empty">No recovery check-ins are stored.</p>
          ) : (
            locations.map((location) => (
              <div className="row" key={location.id}>
                <span>
                  <strong>{location.label}</strong>
                  <span className="muted" style={{ display: 'block' }}>
                    {location.source} · {formatDate(location.capturedAt)}
                  </span>
                </span>
                <button className="secondary" onClick={() => deleteLocation(location.id)}>Delete</button>
              </div>
            ))
          )}
        </>
      )}
    </div>
  );
}
