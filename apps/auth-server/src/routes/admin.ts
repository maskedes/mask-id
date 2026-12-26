import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../db.js';
import { audit } from '../lib/audit.js';
import { forbidden } from '../lib/http.js';
import { requireSession } from '../lib/session.js';
import { getClientRecord } from '../lib/tokens.js';

async function requirePlatformAdmin(request: FastifyRequest): Promise<string> {
  const session = await requireSession(request);
  const result = await query<{ role: string }>(
    'SELECT role FROM platform_admins WHERE user_id = $1',
    [session.userId],
  );
  if (!result.rowCount) {
    throw forbidden('admin_only', 'Platform administrator access required');
  }
  return session.userId;
}

async function recordAdminAction(
  adminId: string,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {},
) {
  await query(
    `INSERT INTO admin_actions (admin_user_id, action, target_type, target_id, metadata)
     VALUES ($1, $2, $3, $4, $5)`,
    [adminId, action, targetType, targetId, JSON.stringify(metadata)],
  );
  await audit(action, { targetType, targetId, ...metadata }, adminId);
}

export async function registerAdminRoutes(app: FastifyInstance) {
  app.get('/api/admin/summary', async (request) => {
    await requirePlatformAdmin(request);
    const result = await query<{
      users: string;
      tenants: string;
      clients: string;
      draft_clients: string;
      active_sessions: string;
      external_clients: string;
    }>(
      `SELECT
         (SELECT count(*) FROM users)::text AS users,
         (SELECT count(*) FROM tenants WHERE kind = 'external')::text AS tenants,
         (SELECT count(*) FROM oauth_clients)::text AS clients,
         (SELECT count(*) FROM oauth_clients WHERE status = 'draft')::text AS draft_clients,
         (SELECT count(*) FROM sessions WHERE expires_at > now())::text AS active_sessions,
         (SELECT count(*) FROM oauth_clients WHERE first_party = false)::text AS external_clients`,
    );
    return { summary: result.rows[0] };
  });

  app.get('/api/admin/clients', async (request) => {
    await requirePlatformAdmin(request);
    const { status } = request.query as { status?: string };
    const result = await query<{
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
      tenant_id: string;
      tenant_name: string;
      created_at: string;
    }>(
      `SELECT c.id, c.name, c.status, c.app_type, c.scopes, c.redirect_uris,
              c.homepage_url, c.terms_url, c.privacy_url, c.verified_at,
              c.tenant_id, t.name AS tenant_name, c.created_at
         FROM oauth_clients c JOIN tenants t ON t.id = c.tenant_id
        WHERE c.first_party = false AND ($1::text IS NULL OR c.status = $1)
        ORDER BY c.created_at DESC`,
      [status ?? null],
    );
    return { clients: result.rows };
  });

  app.get('/api/admin/tenants', async (request) => {
    await requirePlatformAdmin(request);
    const result = await query(
      `SELECT t.id, t.name, t.slug, t.status, t.created_at,
              count(c.id)::int AS client_count
         FROM tenants t LEFT JOIN oauth_clients c ON c.tenant_id = t.id
        GROUP BY t.id ORDER BY t.created_at DESC`,
    );
    return { tenants: result.rows };
  });

  app.get('/api/admin/users', async (request) => {
    await requirePlatformAdmin(request);
    const result = await query(
      `SELECT u.id, u.display_name, u.status, u.created_at,
              i.value AS email, i.verified_at AS email_verified_at
         FROM users u
         LEFT JOIN identities i ON i.user_id = u.id AND i.type = 'email'
        ORDER BY u.created_at DESC LIMIT 200`,
    );
    return { users: result.rows };
  });

  app.post('/api/admin/clients/:id/verify', async (request) => {
    const adminId = await requirePlatformAdmin(request);
    const { id } = request.params as { id: string };
    const client = await getClientRecord(id);
    if (!client || client.first_party) {
      throw forbidden('invalid_target', 'Only external applications can be verified');
    }
    await query(
      `UPDATE oauth_clients SET verified_at = now(), status = 'active' WHERE id = $1`,
      [id],
    );
    await query(
      `UPDATE client_limits SET allow_offline_access = true, updated_at = now()
        WHERE client_id = $1`,
      [id],
    );
    await recordAdminAction(adminId, 'admin.client_verified', 'client', id);
    return { ok: true };
  });

  const clientStatusSchema = z.object({ status: z.enum(['active', 'suspended', 'draft']) });

  app.post('/api/admin/clients/:id/status', async (request) => {
    const adminId = await requirePlatformAdmin(request);
    const { id } = request.params as { id: string };
    const input = clientStatusSchema.parse(request.body);
    const client = await getClientRecord(id);
    if (!client) throw forbidden('invalid_target', 'Unknown application');
    await query('UPDATE oauth_clients SET status = $2 WHERE id = $1', [id, input.status]);
    await recordAdminAction(adminId, `admin.client_${input.status}`, 'client', id);
    return { ok: true };
  });

  const limitsSchema = z.object({
    requestsPerMinute: z.number().int().min(1).max(100_000).optional(),
    dailyActiveUsers: z.number().int().min(1).optional(),
    allowOfflineAccess: z.boolean().optional(),
  });

  app.patch('/api/admin/clients/:id/limits', async (request) => {
    const adminId = await requirePlatformAdmin(request);
    const { id } = request.params as { id: string };
    const input = limitsSchema.parse(request.body);
    await query(
      `UPDATE client_limits
          SET requests_per_minute = COALESCE($2, requests_per_minute),
              daily_active_users = COALESCE($3, daily_active_users),
              allow_offline_access = COALESCE($4, allow_offline_access),
              updated_at = now()
        WHERE client_id = $1`,
      [
        id,
        input.requestsPerMinute ?? null,
        input.dailyActiveUsers ?? null,
        input.allowOfflineAccess ?? null,
      ],
    );
    await recordAdminAction(adminId, 'admin.limits_updated', 'client', id, input);
    return { ok: true };
  });

  const tenantStatusSchema = z.object({ status: z.enum(['active', 'suspended']) });

  app.post('/api/admin/tenants/:id/status', async (request) => {
    const adminId = await requirePlatformAdmin(request);
    const { id } = request.params as { id: string };
    const input = tenantStatusSchema.parse(request.body);
    await query('UPDATE tenants SET status = $2 WHERE id = $1', [id, input.status]);
    if (input.status === 'suspended') {
      await query(
        `UPDATE oauth_clients SET status = 'suspended'
          WHERE tenant_id = $1 AND first_party = false`,
        [id],
      );
    }
    await recordAdminAction(adminId, `admin.tenant_${input.status}`, 'tenant', id);
    return { ok: true };
  });

  const userStatusSchema = z.object({ status: z.enum(['active', 'suspended', 'disabled']) });

  app.post('/api/admin/users/:id/status', async (request) => {
    const adminId = await requirePlatformAdmin(request);
    const { id } = request.params as { id: string };
    const input = userStatusSchema.parse(request.body);
    await query('UPDATE users SET status = $2, updated_at = now() WHERE id = $1', [
      id,
      input.status,
    ]);
    if (input.status !== 'active') {
      await query('DELETE FROM sessions WHERE user_id = $1', [id]);
    }
    await recordAdminAction(adminId, `admin.user_${input.status}`, 'user', id);
    return { ok: true };
  });

  app.get('/api/admin/audit', async (request) => {
    await requirePlatformAdmin(request);
    const result = await query(
      `SELECT a.id, a.event, a.metadata, a.ip::text, a.created_at, a.user_id,
              u.display_name, i.value AS email
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN identities i ON i.user_id = a.user_id AND i.type = 'email'
        ORDER BY a.created_at DESC LIMIT 200`,
    );
    const actions = await query(
      `SELECT aa.id, aa.action, aa.target_type, aa.target_id, aa.metadata,
              aa.created_at, u.display_name AS admin_name
         FROM admin_actions aa JOIN users u ON u.id = aa.admin_user_id
        ORDER BY aa.created_at DESC LIMIT 100`,
    );
    return { events: result.rows, adminActions: actions.rows };
  });
}
