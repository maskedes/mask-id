/**
 * Demo responses for previewing the dashboards without a running backend.
 * Enabled with NEXT_PUBLIC_DEMO_MODE=true. Never enable in production.
 */

export const demoUser = {
  id: '7f3c1a90-5d2e-4b18-9a6f-2c8e1b4d7f30',
  display_name: 'Alex Morgan',
  first_name: 'Alex',
  second_name: 'Morgan',
  birth_name: null,
  birth_date: null,
  picture_url: null,
  preferred_language: 'auto',
  preferred_time_zone: 'auto',
  date_format: 'device',
  sign_in_alerts: true,
  email_verified_at: '2026-01-15T10:30:00Z',
};

export const demoIdentities = [
  { type: 'email', value: 'alex@example.com', verified_at: '2026-01-15T10:30:00Z', created_at: '2026-01-15T10:29:00Z' },
  { type: 'phone', value: '+15551234567', verified_at: '2026-02-02T08:12:00Z', created_at: '2026-02-02T08:10:00Z' },
];

export const demoTotp = { enabled_at: '2026-03-01T12:00:00Z' };

export const demoMirpStatus = {
  enrolled: false,
  version: null as number | null,
  hint: null as string | null,
  minAgeHours: 0,
  factorSalt: null as string | null,
  secretConfigured: false,
  faceConfigured: false,
  locations: [] as Array<{ id: string; label: string }>,
  createdAt: null as string | null,
  rotatedAt: null as string | null,
  lastUsedAt: null as string | null,
};

export const demoLocationHistory = {
  autoLocationEnabled: false,
  locations: [
    { id: 'demo-checkin-1', label: 'Home', cell: 'label:home', capturedAt: '2026-11-27T08:00:00Z', source: 'sdk' },
    { id: 'demo-checkin-2', label: 'Office', cell: 'label:office', capturedAt: '2026-11-26T18:30:00Z', source: 'native' },
  ],
};

export const demoSessions = [
  { id: 'sess_current', user_agent: 'Chrome on Windows', ip: '203.0.113.42', last_seen_at: '2026-11-27T09:14:00Z', created_at: '2026-11-20T08:00:00Z' },
  { id: 'sess_2', user_agent: 'Safari on iPhone', ip: '198.51.100.17', last_seen_at: '2026-11-25T18:42:00Z', created_at: '2026-11-25T18:42:00Z' },
  { id: 'sess_3', user_agent: 'Firefox on macOS', ip: '192.0.2.88', last_seen_at: '2026-11-10T11:05:00Z', created_at: '2026-11-01T09:00:00Z' },
];

export const demoConnections = [
  { client_id: 'homestore', name: 'HomeStore UG', scope: 'openid profile email', granted_at: '2026-05-10T14:00:00Z' },
  { client_id: 'nusicplayer', name: 'NusicPlayer', scope: 'openid profile email', granted_at: '2026-06-22T19:30:00Z' },
  { client_id: 'envoy', name: 'Envoy', scope: 'openid profile email offline_access', granted_at: '2026-08-03T07:45:00Z' },
];

export const demoEvents = [
  { event: 'login.success', metadata: { method: 'pwd' }, created_at: '2026-11-27T09:14:00Z' },
  { event: 'mfa.verified', metadata: { method: 'totp' }, created_at: '2026-11-27T09:14:02Z' },
  { event: 'consent.granted', metadata: { clientId: 'envoy' }, created_at: '2026-08-03T07:45:00Z' },
  { event: 'session.revoked', metadata: {}, created_at: '2026-07-12T13:20:00Z' },
  { event: 'email.verified', metadata: {}, created_at: '2026-01-15T10:30:00Z' },
];

export const demoTenants = [
  { id: '00000000-0000-0000-0000-000000000001', name: 'M-ID Internal', slug: 'internal', kind: 'internal', role: 'owner' },
  { id: 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d', name: 'Acme Labs', slug: 'acme-labs', kind: 'external', role: 'owner' },
];

export const demoDeveloperClients = [
  { id: 'cl_demo001', name: 'Acme Analytics', status: 'active', app_type: 'confidential', redirect_uris: ['https://acme.example.com/callback'], scopes: ['openid', 'profile', 'email'], created_at: '2026-09-01T10:00:00Z' },
  { id: 'cl_demo002', name: 'Acme Mobile', status: 'draft', app_type: 'native', redirect_uris: ['com.acme.app:/oauth/callback'], scopes: ['openid', 'profile'], created_at: '2026-11-20T16:30:00Z' },
];

export const demoAdminSummary = {
  users: '1,248',
  tenants: '86',
  clients: '214',
  draft_clients: '12',
  active_sessions: '3,902',
  external_clients: '210',
};

export const demoAdminClients = [
  { id: 'cl_demo002', name: 'Acme Mobile', status: 'draft', app_type: 'native', scopes: ['openid', 'profile'], redirect_uris: ['com.acme.app:/oauth/callback'], homepage_url: null, terms_url: null, privacy_url: null, verified_at: null, tenant_name: 'Acme Labs', created_at: '2026-11-20T16:30:00Z' },
  { id: 'cl_demo003', name: 'Global Connect', status: 'active', app_type: 'confidential', scopes: ['openid', 'profile', 'email', 'offline_access'], redirect_uris: ['https://globalconnect.io/callback'], homepage_url: 'https://globalconnect.io', terms_url: 'https://globalconnect.io/terms', privacy_url: 'https://globalconnect.io/privacy', verified_at: '2026-10-01T00:00:00Z', tenant_name: 'Global Connect Inc', created_at: '2026-09-28T09:00:00Z' },
];

export const demoAuditEvents = [
  { id: 1, event: 'admin.client_verified', metadata: { clientId: 'cl_demo003' }, email: 'admin@maskid.local', created_at: '2026-10-01T00:00:00Z' },
  { id: 2, event: 'developer.client_created', metadata: { clientId: 'cl_demo002' }, email: 'alex@example.com', created_at: '2026-11-20T16:30:00Z' },
  { id: 3, event: 'login.success', metadata: { method: 'pwd' }, email: 'alex@example.com', created_at: '2026-11-27T09:14:00Z' },
];

/** Resolve a demo response for a given method + path. */
export function getDemoResponse(method: string, path: string): unknown {
  const key = `${method.toUpperCase()} ${path}`;
  const map: Record<string, unknown> = {
    'GET /api/account': {
      user: demoUser,
      identities: demoIdentities,
      mfa: { totpEnabled: true },
    },
    'GET /api/me': {
      user: demoUser,
      identities: demoIdentities,
      mfa: { totpEnabled: true },
    },
    'GET /api/security': {
      mfa: { totpEnabled: true, recoveryCodesRemaining: 8, passkeys: 1 },
      recoveryAccount: demoMirpStatus,
      currentSessionId: 'sess_current',
      sessions: demoSessions,
      connectedApps: demoConnections.length,
      events: demoEvents,
    },
    'GET /api/mirp/status': demoMirpStatus,
    'GET /api/security/location-history': demoLocationHistory,
    'PATCH /api/security/location-history': { ok: true, enabled: true },
    'POST /api/security/location-history': demoLocationHistory,
    'POST /api/mirp/enroll': { ok: true, version: 1 },
    'POST /api/mirp/rotate': { ok: true, version: 2 },
    'GET /api/sessions': { currentSessionId: 'sess_current', sessions: demoSessions },
    'GET /api/connected-apps': { connections: demoConnections },
    'GET /api/tenants': { tenants: demoTenants },
    'GET /api/admin/summary': { summary: demoAdminSummary },
    'GET /api/admin/clients': { clients: demoAdminClients },
    'GET /api/admin/audit': { events: demoAuditEvents, adminActions: [] },
  };
  if (key in map) return map[key];
  if (method.toUpperCase() === 'GET' && /^\/api\/tenants\/[^/]+\/clients$/.test(path)) {
    return { clients: demoDeveloperClients };
  }
  return { ok: true };
}
