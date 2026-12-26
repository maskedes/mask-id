import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { hashToken, randomToken } from '../lib/crypto.js';
import { badRequest, forbidden } from '../lib/http.js';
import { clientIp } from '../lib/rate-limit.js';
import { requireSession } from '../lib/session.js';
import { getClientRecord } from '../lib/tokens.js';

const ALLOWED_SCOPES = ['openid', 'profile', 'email', 'phone'];
const PRIVILEGED_SCOPES = ['offline_access'];

const createTenantSchema = z.object({
  name: z.string().min(2).max(100),
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/)
    .optional(),
  websiteUrl: z.string().url().max(2048).optional(),
});

const createClientSchema = z.object({
  name: z.string().min(2).max(100),
  appType: z.enum(['web', 'spa', 'native', 'confidential']),
  redirectUris: z.array(z.string().min(1)).min(1).max(10),
  scopes: z.array(z.string()).min(1),
  description: z.string().max(500).optional(),
  homepageUrl: z.string().url().max(2048).optional(),
  tokenEndpointAuthMethod: z
    .enum(['none', 'client_secret_basic', 'client_secret_post'])
    .optional(),
});

const updateClientSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  description: z.string().max(500).optional(),
  redirectUris: z.array(z.string().min(1)).min(1).max(10).optional(),
  scopes: z.array(z.string()).min(1).optional(),
  homepageUrl: z.string().url().max(2048).optional(),
  logoUrl: z.string().url().max(2048).optional(),
  termsUrl: z.string().url().max(2048).optional(),
  privacyUrl: z.string().url().max(2048).optional(),
  status: z.enum(['draft', 'active', 'suspended']).optional(),
});

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return slug.length >= 3 ? slug : `team-${randomToken(4).toLowerCase()}`;
}

function validateRedirectUri(uri: string, appType: string): boolean {
  try {
    const url = new URL(uri);
    if (url.hash) return false;
    if (url.protocol === 'https:') return true;
    if (
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    ) {
      return true;
    }
    // Native apps may register OS-specific custom schemes.
    if (appType === 'native' && /^[a-z][a-z0-9+.-]*:$/i.test(url.protocol)) return true;
    return false;
  } catch {
    return false;
  }
}

function validateScopes(scopes: string[], verified = false): void {
  const unknown = scopes.filter(
    (scope) => !ALLOWED_SCOPES.includes(scope) && !PRIVILEGED_SCOPES.includes(scope),
  );
  if (unknown.length) {
    throw badRequest('invalid_scope', `Unsupported scopes: ${unknown.join(', ')}`);
  }
  if (scopes.includes('offline_access') && !verified) {
    throw badRequest(
      'unverified_scope',
      'offline_access requires a verified application (platform review)',
    );
  }
}

async function assertTenantRole(
  tenantId: string,
  userId: string,
  roles: string[] = ['owner', 'admin', 'developer'],
) {
  const result = await query<{ role: string }>(
    'SELECT role FROM tenant_members WHERE tenant_id = $1 AND user_id = $2',
    [tenantId, userId],
  );
  const role = result.rows[0]?.role;
  if (!role || !roles.includes(role)) {
    throw forbidden('forbidden', 'You do not have access to this developer organization');
  }
  return role;
}

async function assertClientAccess(clientId: string, userId: string, roles?: string[]) {
  const client = await getClientRecord(clientId);
  if (!client) throw badRequest('unknown_client', 'Unknown application');
  await assertTenantRole(client.tenant_id, userId, roles);
  return client;
}

export async function registerDeveloperRoutes(app: FastifyInstance) {
  app.post('/api/tenants', async (request) => {
    const session = await requireSession(request);
    const input = createTenantSchema.parse(request.body);
    const slug = input.slug ?? slugify(input.name);
    const exists = await query('SELECT 1 FROM tenants WHERE slug = $1', [slug]);
    if (exists.rowCount) throw badRequest('slug_taken', 'That organization slug is taken');

    const tenant = await transaction(async (connection) => {
      const created = await connection.query<{
        id: string;
        name: string;
        slug: string;
        kind: string;
      }>(
        `INSERT INTO tenants (name, slug, kind, website_url)
         VALUES ($1, $2, 'external', $3) RETURNING id, name, slug, kind`,
        [input.name, slug, input.websiteUrl ?? null],
      );
      await connection.query(
        `INSERT INTO tenant_members (tenant_id, user_id, role)
         VALUES ($1, $2, 'owner')`,
        [created.rows[0]!.id, session.userId],
      );
      return created.rows[0]!;
    });
    await audit('tenant.created', { tenantId: tenant.id }, session.userId, request.ip);
    return { tenant };
  });

  app.get('/api/tenants', async (request) => {
    const session = await requireSession(request);
    const result = await query<{
      id: string;
      name: string;
      slug: string;
      kind: string;
      role: string;
    }>(
      `SELECT t.id, t.name, t.slug, t.kind, m.role
         FROM tenants t JOIN tenant_members m ON m.tenant_id = t.id
        WHERE m.user_id = $1 ORDER BY t.created_at DESC`,
      [session.userId],
    );
    return { tenants: result.rows };
  });

  app.get<{ Params: { id: string } }>('/api/tenants/:id', async (request) => {
    const session = await requireSession(request);
    await assertTenantRole(request.params.id, session.userId);
    const tenant = await query(
      'SELECT id, name, slug, kind, website_url, created_at FROM tenants WHERE id = $1',
      [request.params.id],
    );
    return { tenant: tenant.rows[0] };
  });

  app.post<{ Params: { id: string } }>('/api/tenants/:id/clients', async (request) => {
    const session = await requireSession(request);
    await assertTenantRole(request.params.id, session.userId, ['owner', 'admin']);
    const input = createClientSchema.parse(request.body);
    validateScopes(input.scopes);
    if (!input.redirectUris.every((uri) => validateRedirectUri(uri, input.appType))) {
      throw badRequest('invalid_redirect_uri', 'Redirect URIs must be HTTPS or localhost');
    }

    const confidential =
      input.appType === 'confidential' || input.tokenEndpointAuthMethod !== undefined;
    const clientId = `cl_${randomToken(12)}`;
    const secret = confidential ? `cs_${randomToken(24)}` : null;
    const authMethod = input.tokenEndpointAuthMethod ?? (confidential ? 'client_secret_basic' : 'none');

    await transaction(async (connection) => {
      await connection.query(
        `INSERT INTO oauth_clients
           (id, tenant_id, name, redirect_uris, scopes, is_public, first_party,
            status, app_type, token_endpoint_auth_method, description, homepage_url, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, false, 'draft', $7, $8, $9, $10, $11)`,
        [
          clientId,
          request.params.id,
          input.name,
          input.redirectUris,
          input.scopes,
          !confidential,
          input.appType,
          authMethod,
          input.description ?? null,
          input.homepageUrl ?? null,
          session.userId,
        ],
      );
      await connection.query(
        `INSERT INTO client_limits (client_id) VALUES ($1)`,
        [clientId],
      );
      if (secret) {
        await connection.query(
          `INSERT INTO client_secrets (client_id, key_id, secret_hash)
           VALUES ($1, $2, $3)`,
          [clientId, `kid_${randomToken(6)}`, hashToken(secret)],
        );
      }
    });

    await audit(
      'developer.client_created',
      { clientId, tenantId: request.params.id },
      session.userId,
      request.ip,
    );
    return {
      client: {
        clientId,
        status: 'draft',
        appType: input.appType,
        tokenEndpointAuthMethod: authMethod,
        redirectUris: input.redirectUris,
        scopes: input.scopes,
      },
      // Returned once. Store it securely in your application.
      clientSecret: secret,
    };
  });

  app.get<{ Params: { id: string } }>('/api/tenants/:id/clients', async (request) => {
    const session = await requireSession(request);
    await assertTenantRole(request.params.id, session.userId);
    const result = await query<{
      id: string;
      name: string;
      status: string;
      app_type: string;
      redirect_uris: string[];
      scopes: string[];
      created_at: string;
    }>(
      `SELECT id, name, status, app_type, redirect_uris, scopes, created_at
         FROM oauth_clients WHERE tenant_id = $1 ORDER BY created_at DESC`,
      [request.params.id],
    );
    return { clients: result.rows };
  });

  app.get<{ Params: { id: string } }>('/api/clients/:id', async (request) => {
    const session = await requireSession(request);
    const client = await assertClientAccess(request.params.id, session.userId);
    return {
      client: {
        id: client.id,
        name: client.name,
        status: client.status,
        appType: client.app_type,
        redirectUris: client.redirect_uris,
        scopes: client.scopes,
        description: client.description,
        homepageUrl: client.homepage_url,
        tokenEndpointAuthMethod: client.token_endpoint_auth_method,
        verified: client.verified_at !== null,
      },
    };
  });

  app.patch<{ Params: { id: string } }>('/api/clients/:id', async (request) => {
    const session = await requireSession(request);
    const client = await assertClientAccess(request.params.id, session.userId, [
      'owner',
      'admin',
    ]);
    const input = updateClientSchema.parse(request.body);
    if (input.scopes) validateScopes(input.scopes, client.verified_at !== null);
    if (input.redirectUris) {
      if (!input.redirectUris.every((uri) => validateRedirectUri(uri, client.app_type))) {
        throw badRequest('invalid_redirect_uri', 'Redirect URIs must be HTTPS or localhost');
      }
    }
    if (input.status === 'active' && client.status === 'draft' && client.verified_at === null) {
      // Self-service activation is allowed for the scaffold; production should
      // require domain ownership proof and manual review before this step.
      await audit('developer.client_self_activated', { clientId: client.id }, session.userId, request.ip);
    }

    await query(
      `UPDATE oauth_clients
          SET name = COALESCE($2, name),
              description = COALESCE($3, description),
              redirect_uris = COALESCE($4, redirect_uris),
              scopes = COALESCE($5, scopes),
              homepage_url = COALESCE($6, homepage_url),
              logo_url = COALESCE($7, logo_url),
              terms_url = COALESCE($8, terms_url),
              privacy_url = COALESCE($9, privacy_url),
              status = COALESCE($10, status)
        WHERE id = $1`,
      [
        client.id,
        input.name ?? null,
        input.description ?? null,
        input.redirectUris ?? null,
        input.scopes ?? null,
        input.homepageUrl ?? null,
        input.logoUrl ?? null,
        input.termsUrl ?? null,
        input.privacyUrl ?? null,
        input.status ?? null,
      ],
    );
    await audit('developer.client_updated', { clientId: client.id }, session.userId, request.ip);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/clients/:id/secrets/rotate', async (request) => {
    const session = await requireSession(request);
    const client = await assertClientAccess(request.params.id, session.userId, [
      'owner',
      'admin',
    ]);
    if (client.is_public) {
      throw badRequest('public_client', 'Public clients do not have a client secret');
    }

    const secret = `cs_${randomToken(24)}`;
    await transaction(async (connection) => {
      await connection.query(
        'UPDATE client_secrets SET revoked_at = now() WHERE client_id = $1 AND revoked_at IS NULL',
        [client.id],
      );
      await connection.query(
        `INSERT INTO client_secrets (client_id, key_id, secret_hash)
         VALUES ($1, $2, $3)`,
        [client.id, `kid_${randomToken(6)}`, hashToken(secret)],
      );
      await connection.query(
        'UPDATE oauth_clients SET client_secret_hash = $2 WHERE id = $1',
        [client.id, hashToken(secret)],
      );
    });
    await audit('developer.client_secret_rotated', { clientId: client.id }, session.userId, request.ip);
    // Shown once.
    return { clientSecret: secret };
  });

  app.delete<{ Params: { id: string } }>('/api/clients/:id', async (request) => {
    const session = await requireSession(request);
    const client = await assertClientAccess(request.params.id, session.userId, [
      'owner',
      'admin',
    ]);
    if (client.first_party) {
      throw forbidden('protected_client', 'First-party applications cannot be deleted here');
    }
    await query("UPDATE oauth_clients SET status = 'suspended' WHERE id = $1", [client.id]);
    await audit('developer.client_suspended', { clientId: client.id }, session.userId, request.ip);
    return { ok: true };
  });
}
