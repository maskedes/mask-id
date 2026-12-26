import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config, SESSION_COOKIE, urls } from '../config.js';
import { query } from '../db.js';
import { audit } from '../lib/audit.js';
import { clearCookie, readCookie } from '../lib/cookies.js';
import { hashToken } from '../lib/crypto.js';
import { signConsentRequest, type ConsentRequest } from '../lib/consent.js';
import { verifyDpopProof } from '../lib/dpop.js';
import { badRequest } from '../lib/http.js';
import { getSigningKeys } from '../lib/keys.js';
import { clientIp, rateLimit } from '../lib/rate-limit.js';
import { getSession } from '../lib/session.js';
import {
  exchangeAuthorizationCode,
  getClient,
  issueAuthorizationCode,
  revokeToken,
  rotateRefreshToken,
  scopesFrom,
  TokenError,
  validateScopes,
  verifyClientSecret,
  type ClientRow,
} from '../lib/tokens.js';

const authorizeSchema = z.object({
  client_id: z.string().min(1),
  redirect_uri: z.string().url(),
  response_type: z.literal('code'),
  scope: z.string().min(1),
  state: z.string().max(512).optional(),
  nonce: z.string().max(256).optional(),
  code_challenge: z.string().min(43).max(128),
  code_challenge_method: z.literal('S256'),
});

const tokenSchema = z.object({
  grant_type: z.enum(['authorization_code', 'refresh_token']),
  code: z.string().optional(),
  redirect_uri: z.string().url().optional(),
  code_verifier: z.string().min(43).max(128).optional(),
  refresh_token: z.string().optional(),
  client_id: z.string().optional(),
  client_secret: z.string().optional(),
});

function redirectWithParams(uri: string, params: Record<string, string>): string {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

function clientSecretFromRequest(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (header?.startsWith('Basic ')) {
    try {
      const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
      const separator = decoded.indexOf(':');
      return separator >= 0 ? decodeURIComponent(decoded.slice(separator + 1)) : null;
    } catch {
      return null;
    }
  }
  const body = request.body as { client_secret?: unknown } | undefined;
  return typeof body?.client_secret === 'string' ? body.client_secret : null;
}

async function resolveClient(request: FastifyRequest): Promise<ClientRow> {
  const body = request.body as { client_id?: unknown };
  const clientId = typeof body.client_id === 'string' ? body.client_id : '';
  const client = await getClient(clientId);
  if (!client) throw new TokenError('invalid_client', 'Unknown client');
  if (!(await verifyClientSecret(client, clientSecretFromRequest(request)))) {
    throw new TokenError('invalid_client', 'Invalid client credentials');
  }
  if (!client.grant_types.includes((request.body as { grant_type: string }).grant_type)) {
    throw new TokenError('unauthorized_client', 'Grant type not allowed for this client');
  }
  return client;
}

export async function registerOauthRoutes(app: FastifyInstance) {
  app.get('/.well-known/openid-configuration', async () => ({
    issuer: config.issuer,
    authorization_endpoint: urls.authorize,
    token_endpoint: urls.token,
    userinfo_endpoint: urls.userinfo,
    jwks_uri: urls.jwks,
    end_session_endpoint: urls.endSession,
    revocation_endpoint: urls.revoke,
    introspection_endpoint: urls.introspect,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['ES256'],
    dpop_signing_alg_values_supported: ['ES256', 'ES384', 'EdDSA', 'RS256', 'PS256'],
    token_endpoint_auth_methods_supported: [
      'none',
      'client_secret_basic',
      'client_secret_post',
    ],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
    claims_supported: [
      'sub',
      'iss',
      'aud',
      'exp',
      'iat',
      'auth_time',
      'amr',
      'nonce',
      'name',
      'picture',
      'email',
      'email_verified',
    ],
    claims_parameter_supported: false,
  }));

  app.get('/.well-known/jwks.json', async () => {
    const { publicJwk } = await getSigningKeys();
    return { keys: [publicJwk] };
  });

  app.get('/health', async () => ({ ok: true }));

  app.get('/oauth/authorize', async (request, reply) => {
    const parsed = authorizeSchema.safeParse(request.query);
    if (!parsed.success) {
      throw badRequest('invalid_request', 'Invalid authorization request');
    }
    const input = parsed.data;
    const client = await getClient(input.client_id);
    if (!client || !client.redirect_uris.includes(input.redirect_uri)) {
      throw badRequest('invalid_client', 'Unknown client or redirect URI');
    }
    if (input.response_type !== 'code') {
      return reply.redirect(
        redirectWithParams(input.redirect_uri, { error: 'unsupported_response_type' }),
      );
    }
    const scopes = scopesFrom(input.scope);
    if (!validateScopes(scopes, client.scopes)) {
      return reply.redirect(
        redirectWithParams(input.redirect_uri, { error: 'invalid_scope' }),
      );
    }

    const session = await getSession(request);
    if (!session) {
      const returnTo = request.raw.url ?? '/oauth/authorize';
      return reply.redirect(
        `${config.uiOrigin}/login?return_to=${encodeURIComponent(returnTo)}`,
      );
    }

    // First-party apps are trusted and do not show a consent screen.
    // External developer apps always require an explicit grant.
    const consent = client.first_party
      ? { rows: [{ scope: input.scope }] }
      : await query<{ scope: string }>(
          'SELECT scope FROM consents WHERE user_id = $1 AND client_id = $2',
          [session.userId, input.client_id],
        );
    const granted = scopesFrom(consent.rows[0]?.scope ?? '');
    if (!scopes.every((scope) => granted.includes(scope))) {
      const consentRequest: ConsentRequest = {
        userId: session.userId,
        sessionId: session.sessionId,
        clientId: input.client_id,
        redirectUri: input.redirect_uri,
        scope: input.scope,
        state: input.state,
        nonce: input.nonce,
        codeChallenge: input.code_challenge,
      };
      const token = await signConsentRequest(consentRequest);
      return reply.redirect(
        `${config.uiOrigin}/consent?request=${encodeURIComponent(token)}`,
      );
    }

    const code = await issueAuthorizationCode({
      clientId: input.client_id,
      userId: session.userId,
      redirectUri: input.redirect_uri,
      scope: input.scope,
      codeChallenge: input.code_challenge,
      nonce: input.nonce,
      sessionId: session.sessionId,
    });
    const params: Record<string, string> = { code };
    if (input.state) params.state = input.state;
    await audit('oauth.code_issued', { clientId: input.client_id }, session.userId, request.ip);
    return reply.redirect(redirectWithParams(input.redirect_uri, params));
  });

  app.post('/oauth/token', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Pragma', 'no-cache');

    const parsed = tokenSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new TokenError('invalid_request', 'Malformed token request');
    }
    const input = parsed.data;
    const limit = rateLimit(`token:${clientIp(request)}`, 30, 60 * 1000);
    if (!limit.allowed) throw new TokenError('invalid_request', 'Too many token requests');

    const client = await resolveClient(request);
    // Optional DPoP proof: when present, bind the issued tokens to its key.
    const dpopHeader = request.headers['dpop'];
    const dpopJkt =
      typeof dpopHeader === 'string'
        ? (await verifyDpopProof(request, dpopHeader)).jkt
        : undefined;
    try {
      if (input.grant_type === 'authorization_code') {
        if (!input.code || !input.code_verifier) {
          throw new TokenError('invalid_request', 'code and code_verifier are required');
        }
        return await exchangeAuthorizationCode({
          code: input.code,
          codeVerifier: input.code_verifier,
          redirectUri: input.redirect_uri,
          client,
          dpopJkt,
        });
      }
      if (!input.refresh_token) {
        throw new TokenError('invalid_request', 'refresh_token is required');
      }
      return await rotateRefreshToken({ refreshToken: input.refresh_token, client, dpopJkt });
    } catch (error) {
      if (error instanceof TokenError) {
        return reply.code(400).send({
          error: error.code,
          error_description: error.message,
        });
      }
      throw error;
    }
  });

  app.get('/oauth/userinfo', async (request, reply) => {
    const header = request.headers.authorization;
    const scheme = header?.startsWith('DPoP ')
      ? 'DPoP'
      : header?.startsWith('Bearer ')
        ? 'Bearer'
        : null;
    if (!scheme) {
      reply.header('WWW-Authenticate', 'Bearer, DPoP');
      throw badRequest('invalid_token', 'Bearer or DPoP token required');
    }
    const token = header!.slice(scheme.length + 1);
    const result = await query<{
      user_id: string;
      scope: string;
      dpop_jkt: string | null;
      display_name: string | null;
      picture_url: string | null;
    }>(
      `SELECT a.user_id, a.scope, a.dpop_jkt, u.display_name, u.picture_url
         FROM access_tokens a JOIN users u ON u.id = a.user_id
        WHERE a.token_hash = $1 AND a.revoked_at IS NULL AND a.expires_at > now()`,
      [hashToken(token)],
    );
    const row = result.rows[0];
    if (!row) {
      reply.header('WWW-Authenticate', `${scheme} error="invalid_token"`);
      throw badRequest('invalid_token', 'Unknown or expired access token');
    }
    if (row.dpop_jkt) {
      if (scheme !== 'DPoP') {
        reply.header('WWW-Authenticate', 'DPoP algs="ES256 RS256 EdDSA"');
        throw badRequest('invalid_token', 'This token is bound to a DPoP key');
      }
      const dpopHeader = request.headers['dpop'];
      await verifyDpopProof(request, typeof dpopHeader === 'string' ? dpopHeader : undefined, {
        accessToken: token,
      });
    }

    const scopes = scopesFrom(row.scope);
    const claims: Record<string, unknown> = { sub: row.user_id };
    if (scopes.includes('profile')) {
      claims.name = row.display_name ?? undefined;
      claims.picture = row.picture_url ?? undefined;
    }
    if (scopes.includes('email')) {
      const identity = await query<{ value: string; verified_at: string | null }>(
        `SELECT value, verified_at FROM identities
          WHERE user_id = $1 AND type = 'email' ORDER BY created_at ASC LIMIT 1`,
        [row.user_id],
      );
      if (identity.rows[0]) {
        claims.email = identity.rows[0].value;
        claims.email_verified = identity.rows[0].verified_at !== null;
      }
    }
    return claims;
  });

  app.post('/oauth/revoke', async (request, reply) => {
    const parsed = z
      .object({ token: z.string().min(1), token_type_hint: z.string().optional() })
      .safeParse(request.body);
    if (!parsed.success) throw new TokenError('invalid_request', 'token is required');
    const client = await getClient(
      (request.body as { client_id?: string }).client_id ?? '',
    );
    if (!client || !(await verifyClientSecret(client, clientSecretFromRequest(request)))) {
      throw new TokenError('invalid_client', 'Invalid client credentials');
    }
    await revokeToken(parsed.data.token, client.id);
    await audit('oauth.token_revoked', { clientId: client.id }, undefined, request.ip);
    reply.header('Cache-Control', 'no-store');
    return { ok: true };
  });

  // RFC 7662. Resource servers can check opaque access tokens and refresh
  // tokens. This endpoint itself requires authenticated client credentials.
  app.post('/oauth/introspect', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const parsed = z
      .object({
        token: z.string().min(1),
        token_type_hint: z.string().optional(),
      })
      .safeParse(request.body);
    if (!parsed.success) throw new TokenError('invalid_request', 'token is required');

    const client = await getClient(
      (request.body as { client_id?: string }).client_id ?? '',
    );
    if (!client || !(await verifyClientSecret(client, clientSecretFromRequest(request)))) {
      throw new TokenError('invalid_client', 'Invalid client credentials');
    }

    const tokenHash = hashToken(parsed.data.token);
    const access = await query<{
      client_id: string;
      user_id: string;
      scope: string;
      expires_at: string;
      revoked_at: string | null;
      created_at: string;
    }>(
      `SELECT client_id, user_id, scope, expires_at, revoked_at, created_at
         FROM access_tokens WHERE token_hash = $1`,
      [tokenHash],
    );
    const refresh = await query<{
      client_id: string;
      user_id: string;
      scope: string;
      expires_at: string;
      revoked_at: string | null;
      created_at: string;
    }>(
      `SELECT client_id, user_id, scope, expires_at, revoked_at, created_at
         FROM refresh_tokens WHERE token_hash = $1`,
      [tokenHash],
    );
    const isAccess = Boolean(access.rows[0]);
    const row = isAccess ? access.rows[0]! : refresh.rows[0];
    if (
      !row ||
      row.revoked_at ||
      new Date(row.expires_at).getTime() < Date.now()
    ) {
      return { active: false };
    }

    return {
      active: true,
      scope: row.scope,
      client_id: row.client_id,
      username: row.user_id,
      sub: row.user_id,
      token_type: isAccess ? 'Bearer' : 'refresh_token',
      iss: config.issuer,
      aud: row.client_id,
      iat: Math.floor(new Date(row.created_at).getTime() / 1000),
      exp: Math.floor(new Date(row.expires_at).getTime() / 1000),
    };
  });

  app.get('/oauth/end_session', async (request, reply) => {
    const input = z
      .object({ post_logout_redirect_uri: z.string().url().optional() })
      .safeParse(request.query);
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    clearCookie(reply, SESSION_COOKIE);

    const target = input.success ? input.data.post_logout_redirect_uri : undefined;
    if (target) {
      const allowed = await query<{ redirect_uris: string[] }>(
        'SELECT redirect_uris FROM oauth_clients WHERE $1 = ANY(redirect_uris)',
        [target],
      );
      if (allowed.rowCount) return reply.redirect(target);
    }
    return reply.redirect(`${config.uiOrigin}/logged-out`);
  });
}
