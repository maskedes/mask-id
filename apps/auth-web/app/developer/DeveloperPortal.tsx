'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, post } from '@/lib/api';

interface Tenant {
  id: string;
  name: string;
  slug: string;
  kind: string;
  role: string;
}
interface DeveloperClient {
  id: string;
  name: string;
  status: string;
  app_type: string;
  redirect_uris: string[];
  scopes: string[];
  created_at: string;
}

export default function DeveloperPortal() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [clients, setClients] = useState<DeveloperClient[]>([]);
  const [tenantName, setTenantName] = useState('');
  const [appName, setAppName] = useState('');
  const [redirectUris, setRedirectUris] = useState('http://localhost:3001/callback');
  const [appType, setAppType] = useState('spa');
  const [newSecret, setNewSecret] = useState('');
  const [error, setError] = useState('');

  async function loadTenants() {
    try {
      const result = await api<{ tenants: Tenant[] }>('/api/tenants');
      setTenants(result.tenants);
      setTenantId((current) => current || result.tenants[0]?.id || '');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load organizations');
    }
  }

  async function loadClients(id: string) {
    if (!id) return;
    const result = await api<{ clients: DeveloperClient[] }>(`/api/tenants/${id}/clients`);
    setClients(result.clients);
  }

  useEffect(() => { void loadTenants(); }, []);
  useEffect(() => { void loadClients(tenantId); }, [tenantId]);

  async function createTenant(event: FormEvent) {
    event.preventDefault();
    try {
      await post('/api/tenants', { name: tenantName });
      setTenantName('');
      await loadTenants();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create organization');
    }
  }

  async function createApp(event: FormEvent) {
    event.preventDefault();
    try {
      const result = await post<{ clientSecret: string | null }>(
        `/api/tenants/${tenantId}/clients`,
        {
          name: appName,
          appType,
          redirectUris: redirectUris.split('\n').map((uri) => uri.trim()).filter(Boolean),
          scopes: appType === 'confidential'
            ? ['openid', 'profile', 'email', 'offline_access']
            : ['openid', 'profile', 'email'],
        },
      ).catch((err) => {
        // offline_access is gated until platform verification.
        if (err instanceof ApiError && err.code === 'unverified_scope') {
          return post<{ clientSecret: string | null }>(`/api/tenants/${tenantId}/clients`, {
            name: appName,
            appType,
            redirectUris: redirectUris.split('\n').map((uri) => uri.trim()).filter(Boolean),
            scopes: ['openid', 'profile', 'email'],
          });
        }
        throw err;
      });
      setNewSecret(result.clientSecret ?? '');
      setAppName('');
      await loadClients(tenantId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create application');
    }
  }

  return (
    <div className="dashboard-grid">
      <div className="card">
      <h1>Developer portal</h1>
      <p>
        Register applications for your own projects or for external developers.
        First-party apps (HomeStore, NusicPlayer, Envoy) skip the consent screen;
        third-party apps require an explicit user grant.
      </p>

      <h2>Organizations</h2>
      {tenants.map((tenant) => (
        <div className="row" key={tenant.id}>
          <span>{tenant.name} <span className="muted">({tenant.slug}, {tenant.role})</span></span>
          <button className="secondary" onClick={() => setTenantId(tenant.id)}>Select</button>
        </div>
      ))}
      <form onSubmit={createTenant}>
        <label htmlFor="tenantName">New organization</label>
        <input
          id="tenantName"
          value={tenantName}
          onChange={(event) => setTenantName(event.target.value)}
          placeholder="Acme Labs"
          required
        />
        <button type="submit">Create organization</button>
      </form>

      {tenantId && (
        <>
          <h2>Register an application</h2>
          <form onSubmit={createApp}>
            <label htmlFor="appName">Application name</label>
            <input
              id="appName"
              value={appName}
              onChange={(event) => setAppName(event.target.value)}
              required
            />
            <label htmlFor="appType">Application type</label>
            <select
              id="appType"
              value={appType}
              onChange={(event) => setAppType(event.target.value)}
            >
              <option value="spa">Single-page app (PKCE, public)</option>
              <option value="web">Web app (PKCE, public)</option>
              <option value="native">Native app (PKCE, public)</option>
              <option value="confidential">Server app (client secret)</option>
            </select>
            <label htmlFor="redirectUris">Redirect URIs (one per line)</label>
            <textarea
              id="redirectUris"
              value={redirectUris}
              onChange={(event) => setRedirectUris(event.target.value)}
              rows={2}
              required
            />
            <button type="submit">Register application</button>
          </form>
          {newSecret && (
            <p className="muted">
              Save this client secret now — it is shown once: <code>{newSecret}</code>
            </p>
          )}

          <h2>Applications</h2>
          {clients.map((client) => (
            <div className="row" key={client.id}>
              <span>
                {client.name} · <code>{client.id}</code>{' '}
                <span className={`badge ${client.status}`}>{client.status}</span>
              </span>
              <span className="actions">
                {client.status === 'draft' && (
                  <button
                    className="secondary"
                    onClick={async () => {
                      await api(`/api/clients/${client.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ status: 'active' }),
                      });
                      await loadClients(tenantId);
                    }}
                  >
                    Activate
                  </button>
                )}
                {client.app_type === 'confidential' && (
                  <button
                    className="secondary"
                    onClick={async () => {
                      const result = await post<{ clientSecret: string }>(
                        `/api/clients/${client.id}/secrets/rotate`,
                        {},
                      );
                      setNewSecret(result.clientSecret);
                    }}
                  >
                    Rotate secret
                  </button>
                )}
              </span>
            </div>
          ))}
        </>
      )}

      {error && <p className="error">{error}</p>}
      <p className="muted"><Link href="/account">Back to account</Link></p>
      </div>

      <aside className="side-card">
        <h2>Developer quick view</h2>
        <p>Organizations: {tenants.length}</p>
        <p>Applications: {clients.length}</p>
        <p>Selected: {tenants.find((tenant) => tenant.id === tenantId)?.name ?? 'None'}</p>
        <div className="app-chips" style={{ marginTop: 20 }}>
          <Link href="/admin" className="app-chip">Admin review</Link>
          <Link href="/account" className="app-chip">My account</Link>
        </div>
      </aside>
    </div>
  );
}
