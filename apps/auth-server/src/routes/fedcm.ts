import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SignJWT } from 'jose';
import { config } from '../config.js';
import { query } from '../db.js';
import { badRequest, unauthorized } from '../lib/http.js';
import { getSigningKeys } from '../lib/keys.js';
import { getSession } from '../lib/session.js';

/**
 * FedCM identity provider endpoints (Federated Credential Management).
 *
 * FedCM lets a relying party (e.g. HomeStore) offer "Continue with M-ID"
 * without third-party cookies or redirects. The browser mediates:
 *   1. well-known + config.json declare this provider
 *   2. the browser fetches /fedcm/accounts with the user's M-ID cookies
 *   3. the user picks an account, and the browser posts to /fedcm/assertion
 *   4. M-ID returns a signed ID token the RP can verify against the JWKS
 *
 * In development UI and API share localhost, so the session cookie is
 * same-site. In production set COOKIE_DOMAIN/COOKIE_SECURE and SameSite=None so
 * the cookie is sent to the IdP during these browser-mediated requests.
 */

const UI = config.uiOrigin;

function json(reply: FastifyReply): void {
  reply.header('content-type', 'application/json');
  reply.header('cache-control', 'no-store');
}

/** FedCM fetches the accounts endpoint itself; anything else is not the browser. */
function isWebIdentityRequest(request: FastifyRequest): boolean {
  return request.headers['sec-fetch-dest'] === 'webidentity';
}

async function primaryEmail(userId: string): Promise<string | null> {
  const result = await query<{ value: string }>(
    `SELECT value FROM identities
      WHERE user_id = $1 AND type = 'email'
      ORDER BY verified_at DESC NULLS LAST, created_at
      LIMIT 1`,
    [userId],
  );
  return result.rows[0]?.value ?? null;
}

export async function registerFedcmRoutes(app: FastifyInstance) {
  // Web Identity well-known: points the browser at our config.
  app.get('/.well-known/web-identity', async (_request, reply) => {
    json(reply);
    return { provider_urls: [`${UI}/fedcm/config.json`] };
  });

  app.get('/fedcm/config.json', async (_request, reply) => {
    json(reply);
    return {
      accounts_endpoint: `${UI}/fedcm/accounts`,
      client_metadata_endpoint: `${UI}/fedcm/client_metadata`,
      id_assertion_endpoint: `${UI}/fedcm/assertion`,
      disconnect_endpoint: `${UI}/fedcm/disconnect`,
      login_url: `${UI}/login`,
      branding: {
        background_color: '#f7d1dc',
        color: '#5b2c3e',
        icons: [{ url: `${UI}/m-id-logo.png` }].filter((icon) => icon.url),
      },
    };
  });

  // Called by the browser with the user's cookies. No CORS response headers.
  app.get('/fedcm/accounts', async (request, reply) => {
    if (!isWebIdentityRequest(request)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    json(reply);
    reply.header('vary', 'Sec-Fetch-Dest, Cookie');
    const session = await getSession(request);
    if (!session) return { accounts: [] };

    const email = await primaryEmail(session.userId);
    const name = session.user.display_name ?? email ?? 'M-ID user';
    const picture = session.user.picture_url
      ? new URL(session.user.picture_url, UI).toString()
      : undefined;

    return {
      accounts: [
        {
          id: session.userId,
          name,
          email: email ?? '',
          given_name: session.user.first_name ?? undefined,
          picture,
        },
      ],
    };
  });

  // RP-facing metadata, fetched with CORS from the RP origin.
  app.get('/fedcm/client_metadata', async (request, reply) => {
    const clientId = (request.query as { client_id?: string }).client_id;
    if (!clientId) throw badRequest('invalid_client', 'client_id is required');
    const client = await query<{ id: string; name: string; redirect_uris: string[] }>(
      'SELECT id, name, redirect_uris FROM oauth_clients WHERE id = $1',
      [clientId],
    );
    const row = client.rows[0];
    if (!row) throw badRequest('invalid_client', 'Unknown client');

    let origin = UI;
    try {
      origin = new URL(row.redirect_uris[0]!).origin;
    } catch {
      // keep the UI origin when the client has no absolute redirect URI
    }
    reply.header('access-control-allow-origin', origin);
    reply.header('vary', 'Origin');
    json(reply);
    return {
      privacy_policy_url: `${UI}/privacy`,
      terms_of_service_url: `${UI}/terms`,
      brand_icon_url: `${UI}/m-id-logo.png`,
    };
  });

  // The browser posts the chosen account here and relays the token to the RP.
  app.post('/fedcm/assertion', async (request, reply) => {
    json(reply);
    const body = (request.body ?? {}) as Record<string, string | undefined>;
    const accountId = body.account_id;
    const clientId = body.client_id;
    const nonce = body.nonce;
    if (!clientId) throw badRequest('invalid_client', 'client_id is required');

    const session = await getSession(request);
    if (!session) throw unauthorized('unauthorized', 'Sign in to M-ID first');
    if (!accountId || accountId !== session.userId) {
      throw badRequest('account_mismatch', 'That account does not match this session');
    }

    const client = await query('SELECT 1 FROM oauth_clients WHERE id = $1', [clientId]);
    if (!client.rowCount) throw badRequest('invalid_client', 'Unknown client');

    const [email, keys] = await Promise.all([primaryEmail(session.userId), getSigningKeys()]);
    const payload: Record<string, unknown> = {
      email: email ?? undefined,
      email_verified: Boolean(session.user.email_verified_at) || undefined,
      name: session.user.display_name ?? undefined,
      given_name: session.user.first_name ?? undefined,
      family_name: session.user.second_name ?? undefined,
      picture: session.user.picture_url
        ? new URL(session.user.picture_url, UI).toString()
        : undefined,
      nonce,
    };

    const token = await new SignJWT(payload)
      .setProtectedHeader({ alg: 'ES256', kid: keys.publicJwk.kid, typ: 'JWT' })
      .setIssuer(config.issuer)
      .setSubject(session.userId)
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(keys.privateKey);

    return { token };
  });

  // Revoke this provider's link for the RP; FedCM calls this when the user
  // disconnects M-ID from the site.
  app.post('/fedcm/disconnect', async (request, reply) => {
    json(reply);
    const body = (request.body ?? {}) as Record<string, string | undefined>;
    const session = await getSession(request);
    if (!session) return { ok: true };
    if (body.client_id) {
      await query(
        'DELETE FROM consents WHERE user_id = $1 AND client_id = $2',
        [session.userId, body.client_id],
      ).catch(() => undefined);
    }
    return { ok: true };
  });
}
