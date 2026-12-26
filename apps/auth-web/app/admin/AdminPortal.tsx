'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, ApiError, post } from '@/lib/api';
import { usePreferences } from '@/lib/preferences';

interface Summary {
  users: string;
  tenants: string;
  clients: string;
  draft_clients: string;
  active_sessions: string;
  external_clients: string;
}
interface AdminClient {
  id: string;
  name: string;
  status: string;
  app_type: string;
  scopes: string[];
  redirect_uris: string[];
  homepage_url: string | null;
  terms_url: string | null;
  privacy_url: string | null;
  verified_at: string | null;
  tenant_name: string;
  created_at: string;
}
interface AuditRow {
  id: number | string;
  event: string;
  created_at: string;
  email: string | null;
}

export default function AdminPortal() {
  const { formatDate } = usePreferences();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [clients, setClients] = useState<AdminClient[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [error, setError] = useState('');

  async function load() {
    try {
      const [summaryResult, clientResult, auditResult] = await Promise.all([
        api<{ summary: Summary }>('/api/admin/summary'),
        api<{ clients: AdminClient[] }>('/api/admin/clients'),
        api<{ events: AuditRow[] }>('/api/admin/audit'),
      ]);
      setSummary(summaryResult.summary);
      setClients(clientResult.clients);
      setAudit(auditResult.events.slice(0, 30));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Admin access denied');
    }
  }

  useEffect(() => { void load(); }, []);

  async function verify(clientId: string) {
    await post(`/api/admin/clients/${clientId}/verify`, {});
    await load();
  }

  async function setClientStatus(clientId: string, status: 'active' | 'suspended') {
    await post(`/api/admin/clients/${clientId}/status`, { status });
    await load();
  }

  return (
    <div className="dashboard-grid">
      <div className="card">
      <h1>Admin portal</h1>
      <p>Platform oversight: developer applications, organizations, users and audit trail.</p>
      {error && <p className="error">{error}</p>}

      {summary && (
        <>
          <h2>Overview</h2>
          <div className="grid-stats">
            <div className="stat"><div className="stat-label">Users</div><div className="stat-value">{summary.users}</div></div>
            <div className="stat"><div className="stat-label">Organizations</div><div className="stat-value">{summary.tenants}</div></div>
            <div className="stat"><div className="stat-label">Applications</div><div className="stat-value">{summary.clients}</div></div>
            <div className="stat"><div className="stat-label">Awaiting review</div><div className="stat-value">{summary.draft_clients}</div></div>
            <div className="stat"><div className="stat-label">Active sessions</div><div className="stat-value">{summary.active_sessions}</div></div>
          </div>
        </>
      )}

      <h2>External applications</h2>
      {clients.length === 0 && <p className="muted">No external applications yet.</p>}
      {clients.map((client) => (
        <div key={client.id} style={{ padding: '12px 0' }}>
          <div className="row">
            <span>
              <strong>{client.name}</strong> · {client.tenant_name} · <code>{client.id}</code>
            </span>
            <span>
              <span className={`badge ${client.status}`}>{client.status}</span>
              {client.verified_at && <span className="muted" style={{ marginLeft: 8 }}>verified</span>}
            </span>
          </div>
          <p className="muted">
            Scopes: {client.scopes.join(', ')} · Redirects: {client.redirect_uris.join(', ')}
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            {!client.verified_at && (
              <button className="secondary" onClick={() => verify(client.id)}>Verify & activate</button>
            )}
            {client.status === 'suspended' ? (
              <button className="secondary" onClick={() => setClientStatus(client.id, 'active')}>
                Unsuspend
              </button>
            ) : (
              <button className="secondary" onClick={() => setClientStatus(client.id, 'suspended')}>
                Suspend
              </button>
            )}
          </div>
        </div>
      ))}

      <h2>Recent audit events</h2>
      {audit.map((event) => (
        <div className="row" key={event.id}>
          <span>{event.event} {event.email && <span className="muted">({event.email})</span>}</span>
          <span className="muted">{formatDate(event.created_at)}</span>
        </div>
      ))}

      <p className="muted"><Link href="/developer">Back to developer portal</Link></p>
      </div>

      <aside className="side-card">
        <h2>Review queue</h2>
        <p>Awaiting review: {summary?.draft_clients ?? '—'}</p>
        <p>Registered apps: {summary?.clients ?? '—'}</p>
        <p>External clients: {summary?.external_clients ?? '—'}</p>
        <div className="app-chips" style={{ marginTop: 20 }}>
          <Link href="/developer" className="app-chip">Developer portal</Link>
          <Link href="/account" className="app-chip">My account</Link>
        </div>
      </aside>
    </div>
  );
}
