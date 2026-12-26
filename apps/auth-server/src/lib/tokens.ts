import { createHash, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { config } from '../config.js';
import { pool, query, transaction } from '../db.js';
import { constantTimeEqual, hashToken, randomToken } from './crypto.js';
import { getSigningKeys } from './keys.js';

export interface ClientRow {
  id: string;
  tenant_id: string;
  name: string;
  client_secret_hash: string | null;
  redirect_uris: string[];
  scopes: string[];
  is_public: boolean;
  grant_types: string[];
  first_party: boolean;
  status: string;
  app_type: string;
  token_endpoint_auth_method: string;
  description: string | null;
  homepage_url: string | null;
  verified_at: string | null;
}

export async function getClient(clientId: string): Promise<ClientRow | null> {
  const result = await query<ClientRow>(
    `SELECT id, tenant_id, name, client_secret_hash, redirect_uris, scopes,
            is_public, grant_types, first_party, status, app_type,
            token_endpoint_auth_method, description, homepage_url, verified_at
       FROM oauth_clients
      WHERE id = $1 AND status = 'active'`,
    [clientId],
  );
  return result.rows[0] ?? null;
}

export async function getClientRecord(clientId: string): Promise<ClientRow | null> {
  const result = await query<ClientRow>(
    `SELECT id, tenant_id, name, client_secret_hash, redirect_uris, scopes,
            is_public, grant_types, first_party, status, app_type,
            token_endpoint_auth_method, description, homepage_url, verified_at
       FROM oauth_clients WHERE id = $1`,
    [clientId],
  );
  return result.rows[0] ?? null;
}

export function scopesFrom(value: string): string[] {
  return value.split(' ').filter(Boolean);
}

export function validateScopes(requested: string[], allowed: string[]): boolean {
  return requested.every((scope) => allowed.includes(scope));
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

export async function issueAuthorizationCode(params: {
  clientId: string;
  userId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  nonce?: string;
  sessionId: string;
}): Promise<string> {
  const code = randomToken();
  await query(
    `INSERT INTO authorization_codes
       (code_hash, client_id, user_id, redirect_uri, scope,
        code_challenge, code_challenge_method, nonce, session_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'S256', $7, $8, now() + ($9 * interval '1 second'))`,
    [
      hashToken(code),
      params.clientId,
      params.userId,
      params.redirectUri,
      params.scope,
      params.codeChallenge,
      params.nonce ?? null,
      params.sessionId,
      config.authCodeTtlSeconds,
    ],
  );
  return code;
}

async function issueIdToken(params: {
  userId: string;
  clientId: string;
  nonce?: string | null;
  authTime: number;
  amr: string[];
  scope: string;
}): Promise<string | null> {
  if (!scopesFrom(params.scope).includes('openid')) return null;

  const { privateKey, publicJwk } = await getSigningKeys();
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    auth_time: params.authTime,
    amr: params.amr,
  };
  if (params.nonce) payload.nonce = params.nonce;

  if (scopesFrom(params.scope).includes('email')) {
    const identity = await query<{ value: string; verified_at: string | null }>(
      `SELECT value, verified_at FROM identities
        WHERE user_id = $1 AND type = 'email' ORDER BY created_at ASC LIMIT 1`,
      [params.userId],
    );
    const email = identity.rows[0];
    if (email) {
      payload.email = email.value;
      payload.email_verified = email.verified_at !== null;
    }
  }

  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'ES256', kid: publicJwk.kid, typ: 'JWT' })
    .setIssuer(config.issuer)
    .setAudience(params.clientId)
    .setSubject(params.userId)
    .setIssuedAt(now)
    .setExpirationTime(now + config.accessTokenTtlSeconds)
    .sign(privateKey);
}

type Executor = Pick<typeof pool, 'query'>;

async function issueTokenSet(executor: Executor, client: ClientRow, row: {
  user_id: string;
  scope: string;
  nonce: string | null;
  auth_time: number;
  amr: string[];
}, familyId?: string, dpopJkt?: string) {
  const accessToken = randomToken();
  const scopes = scopesFrom(row.scope);
  await executor.query(
    `INSERT INTO access_tokens (client_id, user_id, token_hash, scope, expires_at, dpop_jkt)
     VALUES ($1, $2, $3, $4, now() + ($5 * interval '1 second'), $6)`,
    [
      client.id,
      row.user_id,
      hashToken(accessToken),
      row.scope,
      config.accessTokenTtlSeconds,
      dpopJkt ?? null,
    ],
  );

  const idToken = await issueIdToken({
    userId: row.user_id,
    clientId: client.id,
    nonce: row.nonce,
    authTime: row.auth_time,
    amr: row.amr,
    scope: row.scope,
  });

  const response: Record<string, unknown> = {
    access_token: accessToken,
    token_type: dpopJkt ? 'DPoP' : 'Bearer',
    expires_in: config.accessTokenTtlSeconds,
    scope: row.scope,
  };
  if (idToken) response.id_token = idToken;

  if (scopes.includes('offline_access')) {
    const refreshToken = randomToken();
    const nextFamily = familyId ?? randomUUID();
    await executor.query(
      `INSERT INTO refresh_tokens
         (family_id, client_id, user_id, token_hash, scope, expires_at, dpop_jkt)
       VALUES ($1, $2, $3, $4, $5, now() + ($6 * interval '1 second'), $7)`,
      [
        nextFamily,
        client.id,
        row.user_id,
        hashToken(refreshToken),
        row.scope,
        config.refreshTokenTtlSeconds,
        dpopJkt ?? null,
      ],
    );
    response.refresh_token = refreshToken;
  }

  return response;
}

export async function exchangeAuthorizationCode(params: {
  code: string;
  codeVerifier: string;
  redirectUri?: string;
  client: ClientRow;
  dpopJkt?: string;
}): Promise<Record<string, unknown>> {
  const codeHash = hashToken(params.code);

  return transaction(async (connection) => {
    const found = await connection.query<{
      id: string;
      client_id: string;
      user_id: string;
      redirect_uri: string;
      scope: string;
      code_challenge: string;
      nonce: string | null;
      session_id: string | null;
      expires_at: string;
    }>(
      `SELECT code_hash, client_id, user_id, redirect_uri, scope,
              code_challenge, nonce, session_id, expires_at
         FROM authorization_codes WHERE code_hash = $1`,
      [codeHash],
    );
    const codeRow = found.rows[0];
    if (!codeRow || codeRow.client_id !== params.client.id) {
      throw new TokenError('invalid_grant', 'Unknown authorization code');
    }
    if (params.redirectUri && params.redirectUri !== codeRow.redirect_uri) {
      throw new TokenError('invalid_grant', 'redirect_uri does not match');
    }

    const challenge = pkceChallenge(params.codeVerifier);
    if (!constantTimeEqual(challenge, codeRow.code_challenge)) {
      throw new TokenError('invalid_grant', 'PKCE verification failed');
    }

    const claimed = await connection.query<{
      user_id: string;
      scope: string;
      nonce: string | null;
      expires_at: string;
    }>(
      `UPDATE authorization_codes SET used_at = now()
        WHERE code_hash = $1 AND used_at IS NULL
        RETURNING user_id, scope, nonce, expires_at`,
      [codeHash],
    );
    const claimedRow = claimed.rows[0];
    if (!claimedRow) {
      await revokeUserTokens(params.client.id, codeRow.user_id, connection);
      throw new TokenError('invalid_grant', 'Authorization code already redeemed');
    }
    if (new Date(claimedRow.expires_at).getTime() < Date.now()) {
      throw new TokenError('invalid_grant', 'Authorization code expired');
    }

    const session = await connection.query<{ amr: string[]; created_at: string }>(
      'SELECT amr, created_at FROM sessions WHERE id = $1',
      [codeRow.session_id],
    );
    const amr = session.rows[0]?.amr ?? ['pwd'];
    const authTime = session.rows[0]
      ? Math.floor(new Date(session.rows[0].created_at).getTime() / 1000)
      : Math.floor(Date.now() / 1000);

    return issueTokenSet(connection, params.client, {
      user_id: codeRow.user_id,
      scope: claimedRow.scope,
      nonce: claimedRow.nonce,
      auth_time: authTime,
      amr,
    }, undefined, params.dpopJkt);
  });
}

export async function rotateRefreshToken(params: {
  refreshToken: string;
  client: ClientRow;
  dpopJkt?: string;
}): Promise<Record<string, unknown>> {
  const tokenHash = hashToken(params.refreshToken);

  return transaction(async (connection) => {
    const found = await connection.query<{
      id: string;
      family_id: string;
      user_id: string;
      scope: string;
      client_id: string;
      used_at: string | null;
      revoked_at: string | null;
      expires_at: string;
      dpop_jkt: string | null;
    }>(
      `SELECT id, family_id, client_id, user_id, scope, used_at, revoked_at, expires_at, dpop_jkt
         FROM refresh_tokens WHERE token_hash = $1`,
      [tokenHash],
    );
    const row = found.rows[0];
    if (!row || row.client_id !== params.client.id) {
      throw new TokenError('invalid_grant', 'Unknown refresh token');
    }
    if (row.revoked_at || new Date(row.expires_at).getTime() < Date.now()) {
      throw new TokenError('invalid_grant', 'Refresh token is no longer valid');
    }
    if (row.dpop_jkt && row.dpop_jkt !== params.dpopJkt) {
      throw new TokenError('invalid_grant', 'Refresh token is bound to a different DPoP key');
    }
    if (row.used_at) {
      await revokeFamily(row.family_id, connection);
      throw new TokenError('invalid_grant', 'Refresh token reuse detected');
    }

    const claimed = await connection.query<{ id: string }>(
      `UPDATE refresh_tokens SET used_at = now()
        WHERE id = $1 AND used_at IS NULL RETURNING id`,
      [row.id],
    );
    if (!claimed.rows[0]) {
      await revokeFamily(row.family_id, connection);
      throw new TokenError('invalid_grant', 'Refresh token reuse detected');
    }

    return issueTokenSet(connection, params.client, {
      user_id: row.user_id,
      scope: row.scope,
      nonce: null,
      auth_time: Math.floor(Date.now() / 1000),
      amr: ['pwd'],
    }, row.family_id, params.dpopJkt);
  });
}

/** Reuse detection: revoke every token in a refresh family. */
async function revokeFamily(familyId: string, connection: Executor) {
  await connection.query(
    `UPDATE refresh_tokens SET revoked_at = now()
      WHERE family_id = $1 AND revoked_at IS NULL`,
    [familyId],
  );
}

/** Revoke all tokens for a user+client after code reuse. */
async function revokeUserTokens(
  clientId: string,
  userId: string,
  connection: Executor,
) {
  await connection.query(
    `UPDATE refresh_tokens SET revoked_at = now()
      WHERE client_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [clientId, userId],
  );
  await connection.query(
    `UPDATE access_tokens SET revoked_at = now()
      WHERE client_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [clientId, userId],
  );
}

export async function revokeToken(token: string, clientId?: string): Promise<void> {
  const tokenHash = hashToken(token);
  if (clientId) {
    await query(
      `UPDATE refresh_tokens SET revoked_at = now()
        WHERE token_hash = $1 AND client_id = $2`,
      [tokenHash, clientId],
    );
    await query(
      `UPDATE access_tokens SET revoked_at = now()
        WHERE token_hash = $1 AND client_id = $2`,
      [tokenHash, clientId],
    );
    return;
  }
  await query(
    'UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1',
    [tokenHash],
  );
  await query(
    'UPDATE access_tokens SET revoked_at = now() WHERE token_hash = $1',
    [tokenHash],
  );
}

export async function verifyClientSecret(
  client: ClientRow,
  provided: string | null,
): Promise<boolean> {
  if (client.token_endpoint_auth_method === 'none' && client.is_public) return true;
  if (!provided) return false;

  const candidate = hashToken(provided);
  const active = await query<{ secret_hash: string }>(
    `SELECT secret_hash FROM client_secrets
      WHERE client_id = $1 AND revoked_at IS NULL`,
    [client.id],
  );
  if (active.rows.some((row) => constantTimeEqual(row.secret_hash, candidate))) {
    return true;
  }
  if (client.client_secret_hash && constantTimeEqual(client.client_secret_hash, candidate)) {
    return true;
  }
  return false;
}

export class TokenError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
