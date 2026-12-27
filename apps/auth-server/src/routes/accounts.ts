import argon2 from 'argon2';
import { createPublicKey, verify as verifySignature } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SignJWT, jwtVerify } from 'jose';
import { authenticator } from 'otplib';
import { z } from 'zod';
import {
  config,
  MFA_COOKIE,
  SESSION_COOKIE,
} from '../config.js';
import { query, transaction } from '../db.js';
import { audit } from '../lib/audit.js';
import {
  clearCookie,
  readCookie,
  setCookie,
} from '../lib/cookies.js';
import {
  constantTimeEqual,
  hashToken,
  numericCode,
  randomToken,
  sha256,
} from '../lib/crypto.js';
import { authorizeUrl, verifyConsentRequest } from '../lib/consent.js';
import { badRequest, notFound, safeReturnTo, unauthorized } from '../lib/http.js';
import { getSigningKeys } from '../lib/keys.js';
import { appendKeyTransparency, merkleAuditPath, merkleRoot } from '../lib/key-transparency.js';
import { issuePowChallenge, verifyPow } from '../lib/pow.js';
import { clientIp, rateLimit } from '../lib/rate-limit.js';
import { createSession, getSession } from '../lib/session.js';

const identifierSchema = z.string().trim().min(1).max(254);
const phoneSchema = z.string().regex(/^\+[1-9]\d{7,14}$/, 'Use E.164 format');

/** A local part such as `ada.lovelace` or `nusic-player`. */
const MID_LOCAL_PART = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i;

/**
 * M-ID identities are real email addresses on our own domain. A bare handle is
 * expanded to `@midDomain`; login also accepts legacy addresses already in the
 * database so existing accounts keep working.
 */
function normalizeMidIdentifier(input: string, mode: 'register' | 'login'): string | null {
  const value = input.trim().toLowerCase();
  if (!value || value.length > 254) return null;

  const separator = value.lastIndexOf('@');
  const local = separator === -1 ? value : value.slice(0, separator);
  const domain = separator === -1 ? config.midDomain : value.slice(separator + 1);

  if (local.length < 2 || local.length > 64 || !MID_LOCAL_PART.test(local)) return null;
  if (domain !== config.midDomain) {
    // Never allow new sign-ups with Gmail/other email domains. Existing
    // identities can still sign in during migration to the M-ID namespace.
    if (mode === 'register' || !/^[a-z0-9.-]+$/i.test(domain)) return null;
  }
  return `${local}@${domain}`;
}

function readIdentifier(input: { identifier?: string; email?: string }): string {
  return (input.identifier ?? input.email ?? '').trim();
}

/** ISO calendar dates from year 0001 onward, checked against real month lengths. */
function isRealCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  if (year < 1) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

/** At least one day old, using UTC so the browser and server agree. */
function isAcceptableBirthDate(value: string): boolean {
  return isRealCalendarDate(value) && value < new Date().toISOString().slice(0, 10);
}

/** Accept the device default or any time zone known to the runtime. */
function isValidTimeZone(value: string): boolean {
  if (value === 'auto') return true;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Profile photos are either ordinary image URLs or browser-resized data URLs. */
function isValidPictureUrl(value: string): boolean {
  if (/^https:\/\//i.test(value) || /^http:\/\//i.test(value)) return true;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
}

const registerSchema = z
  .object({
    identifier: identifierSchema.optional(),
    // Accepted for older clients; the canonical field is `identifier`.
    email: identifierSchema.optional(),
    password: z.string().min(12, 'Use at least 12 characters').max(200),
    displayName: z.string().min(1).max(100).optional(),
    // `challenge:nonce` solution from the proof-of-work anti-bot check.
    pow: z.string().max(256).optional(),
  })
  .refine((value) => Boolean(readIdentifier(value)), {
    message: 'Choose an M-ID handle',
    path: ['identifier'],
  });

const phoneRegisterSchema = z.object({ phone: phoneSchema });

const phoneVerifySchema = z.object({
  phone: phoneSchema,
  code: z.string().regex(/^\d{6}$/),
});

const loginSchema = z
  .object({
    identifier: identifierSchema.optional(),
    email: identifierSchema.optional(),
    password: z.string().min(1),
    returnTo: z.string().max(2048).optional(),
  })
  .refine((value) => Boolean(readIdentifier(value)), {
    message: 'Enter your M-ID',
    path: ['identifier'],
  });

/** Project PHOENIX / MIRP 1.0: only public keys and wrapped key material cross the wire. */
const base64urlSchema = z.string().regex(/^[A-Za-z0-9_-]+$/, 'Invalid encoded value');

const publicJwkSchema = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().min(1),
  y: z.string().min(1),
  alg: z.literal('ES256').optional(),
  use: z.literal('sig').optional(),
  key_ops: z.array(z.string()).optional(),
  ext: z.boolean().optional(),
}).passthrough();

const wrappedPrivateSchema = z.object({
  salt: base64urlSchema,
  iv: base64urlSchema,
  ciphertext: base64urlSchema,
});

const hexHashSchema = z.string().regex(/^[a-f0-9]{64}$/i).transform((value) => value.toLowerCase());

const locationSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  hash: hexHashSchema,
});

/** Coarse cell only; precise latitude/longitude never reaches M-ID. */
const locationCellSchema = z
  .string()
  .regex(
    /^(geo:-?\d{1,2}\.\d{2}:-?\d{1,3}\.\d{2}|label:.{1,120})$/,
    'Use a rounded geo cell or a label cell',
  );
const locationCaptureSchema = z.object({
  cell: locationCellSchema,
  label: z.string().trim().min(1).max(120).optional(),
  source: z.enum(['sdk', 'native', 'account']).optional(),
});
const locationSettingsSchema = z.object({ enabled: z.boolean() });

const factorInputSchema = z.object({
  factorSalt: hexHashSchema.optional(),
  secretHash: hexHashSchema.optional(),
  faceHash: hexHashSchema.optional(),
  locations: z.array(locationSchema).max(10).optional(),
});

const factorProofSchema = z.object({
  secretHash: hexHashSchema.optional(),
  faceHash: hexHashSchema.optional(),
  locationHash: hexHashSchema.optional(),
});

const mirpEnrollSchema = factorInputSchema.extend({
  publicJwk: publicJwkSchema,
  wrappedPrivate: wrappedPrivateSchema,
  hint: z.string().trim().max(80).optional(),
});

const mirpChallengeSchema = z.object({
  identifier: z.string().min(1).max(254),
  purpose: z.enum(['restore', 'rotate']).optional(),
});

const mirpProofSchema = z.object({
  sessionId: z.string().uuid(),
  signature: base64urlSchema,
  factors: factorProofSchema.optional(),
});

const mirpRotateSchema = mirpProofSchema.extend(factorInputSchema.shape).extend({
  publicJwk: publicJwkSchema,
  wrappedPrivate: wrappedPrivateSchema,
  hint: z.string().trim().max(80).optional(),
});

const newPasswordSchema = z.object({
  password: z.string().min(12, 'Use at least 12 characters').max(200),
});

const totpSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

const consentSchema = z.object({
  request: z.string().min(1),
  approved: z.boolean(),
});

async function requireSession(request: FastifyRequest) {
  const session = await getSession(request);
  if (!session) throw unauthorized('unauthorized', 'Sign in required');
  return session;
}

/** Accept either the M-ID session cookie or a valid OAuth access token. */
async function requireUser(
  request: FastifyRequest,
): Promise<{ userId: string; via: 'session' | 'token' }> {
  const session = await getSession(request);
  if (session) return { userId: session.userId, via: 'session' };

  const header = request.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const result = await query<{ user_id: string }>(
      `SELECT a.user_id
         FROM access_tokens a JOIN users u ON u.id = a.user_id
        WHERE a.token_hash = $1 AND a.revoked_at IS NULL
          AND a.expires_at > now() AND u.status = 'active'`,
      [hashToken(header.slice(7))],
    );
    if (result.rows[0]) return { userId: result.rows[0].user_id, via: 'token' };
  }
  throw unauthorized('unauthorized', 'Sign in required');
}

async function findEmail(userId: string): Promise<string | null> {
  const result = await query<{ value: string }>(
    `SELECT value FROM identities WHERE user_id = $1 AND type = 'email'
      ORDER BY created_at ASC LIMIT 1`,
    [userId],
  );
  return result.rows[0]?.value ?? null;
}

interface MirpLocation {
  id: string;
  label: string;
  hash: string;
  /** Coarse cell for server-side check-ins, sent only during recovery. */
  signature?: string;
}

interface MirpPolicyRow {
  version: number;
  public_jwk: unknown;
  wrapped_private: unknown;
  hint: string | null;
  min_age_hours: number;
  factor_salt: string | null;
  secret_hash: string | null;
  locations: MirpLocation[];
  face_hash: string | null;
  created_at: string;
  rotated_at: string | null;
  last_used_at: string | null;
}

interface MirpSessionRow {
  id: string;
  user_id: string;
  purpose: 'restore' | 'rotate';
  nonce: string;
  policy_version: number;
  expires_at: string;
  consumed_at: string | null;
  attempts: number;
}

interface StoredLocationRow {
  id: string;
  label: string;
  cell: string;
  captured_at: string;
  source: string;
}

function publicMirpPolicy(row?: MirpPolicyRow, locations?: MirpLocation[]) {
  return {
    enrolled: Boolean(row),
    version: row?.version ?? null,
    hint: row?.hint ?? null,
    minAgeHours: row?.min_age_hours ?? 0,
    factorSalt: row?.factor_salt ?? null,
    secretConfigured: Boolean(row?.secret_hash),
    faceConfigured: Boolean(row?.face_hash),
    locations: (locations ?? row?.locations ?? []).map(({ id, label }) => ({ id, label })),
    createdAt: row?.created_at ?? null,
    rotatedAt: row?.rotated_at ?? null,
    lastUsedAt: row?.last_used_at ?? null,
  };
}

function factorMatches(stored: string | null | undefined, presented: string | undefined): boolean {
  if (!stored && !presented) return true;
  if (!stored || !presented) return false;
  return constantTimeEqual(stored.toLowerCase(), presented.toLowerCase());
}

function mirpProofPayload(
  sessionId: string,
  nonce: string,
  purpose: 'restore' | 'rotate',
): string {
  return JSON.stringify({
    protocol: 'MIRP/1.0',
    issuer: config.issuer,
    sessionId,
    nonce,
    purpose,
  });
}

function verifyMirpProof(publicJwk: unknown, payload: string, signature: string): boolean {
  try {
    const key = createPublicKey({ key: publicJwk as never, format: 'jwk' });
    return verifySignature(
      'sha256',
      Buffer.from(payload, 'utf8'),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    );
  } catch {
    return false;
  }
}

async function mirpPolicyFor(userId: string) {
  return query<MirpPolicyRow>('SELECT * FROM mirp_policies WHERE user_id = $1', [userId]);
}

async function recentLocationsFor(userId: string): Promise<StoredLocationRow[]> {
  const result = await query<StoredLocationRow>(
    `SELECT id, label, cell, captured_at, source
       FROM user_location_history
      WHERE user_id = $1
      ORDER BY captured_at DESC
      LIMIT 10`,
    [userId],
  );
  return result.rows;
}

/**
 * Combine manually enrolled locations with automatic check-ins. Automatic
 * entries are hashed with the active policy salt so the browser can prove a
 * remembered place without ever sending precise coordinates.
 */
async function effectiveMirpLocations(
  userId: string,
  policy: MirpPolicyRow,
): Promise<MirpLocation[]> {
  const locations: MirpLocation[] = [...(policy.locations ?? [])];
  if (!policy.factor_salt) return locations.slice(0, 10);

  for (const row of await recentLocationsFor(userId)) {
    const hash = sha256(`${policy.factor_salt}:location:${row.cell.trim().toUpperCase()}`);
    if (!locations.some((location) => location.hash.toLowerCase() === hash)) {
      locations.push({ id: row.id, label: row.label, hash, signature: row.cell });
    }
  }
  return locations.slice(0, 10);
}

async function findUserForIdentifier(identifier: string): Promise<string | null> {
  const value = identifier.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    const user = await query<{ id: string }>('SELECT id FROM users WHERE id = $1', [value]);
    return user.rows[0]?.id ?? null;
  }
  const email = normalizeMidIdentifier(value, 'login') ?? value.toLowerCase();
  const identity = await query<{ user_id: string }>(
    `SELECT user_id FROM identities WHERE type = 'email' AND value = $1`,
    [email],
  );
  return identity.rows[0]?.user_id ?? null;
}

async function issueMfaChallenge(
  request: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  returnTo?: string,
  amr: string[] = ['pwd'],
) {
  const { privateKey, publicJwk } = await getSigningKeys();
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({
    purpose: 'mfa',
    amr,
    return_to: safeReturnTo(returnTo),
  })
    .setProtectedHeader({ alg: 'ES256', kid: publicJwk.kid, typ: 'JWT' })
    .setIssuer(config.issuer)
    .setAudience('maskid-mfa')
    .setSubject(userId)
    .setIssuedAt(now)
    .setExpirationTime(now + config.mfaChallengeTtlSeconds)
    .sign(privateKey);

  setCookie(reply, MFA_COOKIE, token, {
    maxAge: config.mfaChallengeTtlSeconds,
  });
  return token;
}

export async function registerAccountRoutes(app: FastifyInstance) {
  // Public proof-of-work challenge: no CAPTCHA, no tracking, just cost.
  app.get('/api/pow/challenge', async () => issuePowChallenge());

  // M-ID + password registration. The handle becomes a real email address on
  // M_ID_EMAIL_DOMAIN; verification is required before the email claim is trusted.
  app.post('/api/register', async (request, reply) => {
    const input = registerSchema.parse(request.body);
    if (!verifyPow(input.pow)) {
      throw badRequest('pow_required', 'Complete the browser security check and try again.');
    }
    const limit = rateLimit(`register:${clientIp(request)}`, 5, 60 * 60 * 1000);
    if (!limit.allowed) throw badRequest('rate_limited', 'Too many registrations');

    const mid = normalizeMidIdentifier(readIdentifier(input), 'register');
    if (!mid) {
      throw badRequest(
        'invalid_mid',
        `Choose an M-ID handle using letters, numbers, dots, underscores or hyphens, ending with @${config.midDomain}`,
      );
    }

    const existing = await query('SELECT 1 FROM identities WHERE type = $1 AND value = $2', [
      'email',
      mid,
    ]);
    if (existing.rowCount) throw badRequest('mid_taken', 'That M-ID is already registered');

    const passwordHash = await argon2.hash(input.password, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
    const verificationToken = randomToken();

    const userId = await transaction(async (connection) => {
      const user = await connection.query<{ id: string }>(
        `INSERT INTO users (display_name) VALUES ($1) RETURNING id`,
        [input.displayName ?? mid.slice(0, mid.lastIndexOf('@'))],
      );
      const id = user.rows[0]!.id;
      await connection.query(
        `INSERT INTO identities (user_id, type, value) VALUES ($1, 'email', $2)`,
        [id, mid],
      );
      await connection.query(
        'INSERT INTO credentials (user_id, password_hash) VALUES ($1, $2)',
        [id, passwordHash],
      );
      await connection.query(
        `INSERT INTO verification_tokens (user_id, type, token_hash, expires_at)
         VALUES ($1, 'email', $2, now() + interval '24 hours')`,
        [id, hashToken(verificationToken)],
      );
      return id;
    });

    // Point M_ID_EMAIL_DOMAIN's MX records at your mail provider and replace
    // this dev-only log with a real send when going live.
    if (!config.isProduction) {
      console.log(
        `[dev] verify ${mid}: ${config.uiOrigin}/api/verify-email?token=${verificationToken}`,
      );
    }

    const session = await createSession(request, userId, ['pwd']);
    setCookie(reply, SESSION_COOKIE, session.token);
    await audit('register.mid', { mid }, userId, request.ip);
    return { ok: true, userId, mid, emailVerified: false };
  });

  // Phone number registration with SMS OTP. Phone is a verifiable identity,
  // not a password reset secret by itself (SIM-swap risk).
  app.post('/api/register/phone', async (request) => {
    const input = phoneRegisterSchema.parse(request.body);
    const existing = await query('SELECT 1 FROM identities WHERE type = $1 AND value = $2', [
      'phone',
      input.phone,
    ]);
    if (existing.rowCount) throw badRequest('phone_taken', 'Phone is already registered');

    const code = numericCode();
    await transaction(async (connection) => {
      const user = await connection.query<{ id: string }>(
        'INSERT INTO users DEFAULT VALUES RETURNING id',
      );
      const userId = user.rows[0]!.id;
      const identity = await connection.query<{ id: string }>(
        `INSERT INTO identities (user_id, type, value)
         VALUES ($1, 'phone', $2) RETURNING id`,
        [userId, input.phone],
      );
      await connection.query(
        `INSERT INTO verification_tokens
           (user_id, identity_id, type, token_hash, code_hash, expires_at)
         VALUES ($1, $2, 'phone', $3, $4, now() + interval '10 minutes')`,
        [
          userId,
          identity.rows[0]!.id,
          hashToken(randomToken()),
          hashToken(code),
        ],
      );
    });

    if (!config.isProduction) console.log(`[dev] SMS OTP for ${input.phone}: ${code}`);
    return { ok: true, hint: 'Check your SMS code' };
  });

  app.post('/api/verify-phone', async (request) => {
    const input = phoneVerifySchema.parse(request.body);
    const result = await query<{ user_id: string; identity_id: string; id: string }>(
      `SELECT vt.user_id, vt.identity_id, vt.id
         FROM verification_tokens vt
         JOIN identities i ON i.id = vt.identity_id
        WHERE i.type = 'phone' AND i.value = $1
          AND vt.code_hash = $2 AND vt.consumed_at IS NULL
          AND vt.expires_at > now()
        ORDER BY vt.created_at DESC LIMIT 1`,
      [input.phone, hashToken(input.code)],
    );
    const token = result.rows[0];
    if (!token) throw badRequest('invalid_code', 'Invalid or expired code');

    await transaction(async (connection) => {
      await connection.query('UPDATE verification_tokens SET consumed_at = now() WHERE id = $1', [
        token.id,
      ]);
      await connection.query('UPDATE identities SET verified_at = now() WHERE id = $1', [
        token.identity_id,
      ]);
      await connection.query('UPDATE users SET phone_verified_at = now() WHERE id = $1', [
        token.user_id,
      ]);
    });
    return { ok: true, phoneVerified: true };
  });

  app.get('/api/verify-email', async (request) => {
    const queryString = request.query as { token?: string };
    if (!queryString.token) throw badRequest('invalid_token', 'Missing token');
    const result = await query<{ id: string; user_id: string; identity_id: string }>(
      `SELECT id, user_id, identity_id FROM verification_tokens
        WHERE token_hash = $1 AND type = 'email'
          AND consumed_at IS NULL AND expires_at > now()`,
      [hashToken(queryString.token)],
    );
    const token = result.rows[0];
    if (!token) throw badRequest('invalid_token', 'Invalid or expired token');

    await transaction(async (connection) => {
      await connection.query('UPDATE verification_tokens SET consumed_at = now() WHERE id = $1', [
        token.id,
      ]);
      await connection.query('UPDATE identities SET verified_at = now() WHERE id = $1', [
        token.identity_id,
      ]);
      await connection.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [
        token.user_id,
      ]);
    });
    await audit('email.verified', {}, token.user_id, request.ip);
    return { ok: true, emailVerified: true };
  });

  app.post('/api/login', async (request, reply) => {
    const input = loginSchema.parse(request.body);
    const ip = clientIp(request);
    const mid = normalizeMidIdentifier(readIdentifier(input), 'login');
    const lookupKey = mid ?? readIdentifier(input).toLowerCase();
    const limit = rateLimit(`login:${ip}:${lookupKey}`, 10, 15 * 60 * 1000);
    if (!limit.allowed) throw badRequest('rate_limited', 'Too many attempts');

    const identity = await query<{ user_id: string }>(
      `SELECT user_id FROM identities WHERE type = 'email' AND value = $1`,
      [lookupKey],
    );
    const userId = identity.rows[0]?.user_id;
    const credential = userId
      ? await query<{ password_hash: string }>(
          'SELECT password_hash FROM credentials WHERE user_id = $1',
          [userId],
        )
      : null;
    const passwordHash = credential?.rows[0]?.password_hash;
    if (!userId || !passwordHash || !(await argon2.verify(passwordHash, input.password))) {
      await audit('login.failed', { mid: lookupKey }, undefined, request.ip);
      throw unauthorized('invalid_credentials', 'Invalid M-ID or password');
    }

    const mfa = await query<{ enabled_at: string | null }>(
      'SELECT enabled_at FROM mfa_totp WHERE user_id = $1',
      [userId],
    );
    if (mfa.rows[0]?.enabled_at) {
      await issueMfaChallenge(request, reply, userId, safeReturnTo(input.returnTo));
      await audit('login.mfa_required', {}, userId, request.ip);
      return { mfaRequired: true };
    }

    const session = await createSession(request, userId, ['pwd']);
    setCookie(reply, SESSION_COOKIE, session.token);
    await audit('login.success', { method: 'password', mid: lookupKey }, userId, request.ip);
    return { ok: true, userId, mid: lookupKey, returnTo: safeReturnTo(input.returnTo) };
  });

  // Automatic recovery location check-ins. Opt-in, coarse cells only.
  app.get('/api/security/location-history', async (request) => {
    const { userId } = await requireUser(request);
    const [settings, rows] = await Promise.all([
      query<{ auto_location: boolean }>(
        'SELECT auto_location FROM user_recovery_settings WHERE user_id = $1',
        [userId],
      ),
      recentLocationsFor(userId),
    ]);
    return {
      autoLocationEnabled: settings.rows[0]?.auto_location ?? false,
      locations: rows.map((row) => ({
        id: row.id,
        label: row.label,
        cell: row.cell,
        capturedAt: row.captured_at,
        source: row.source,
      })),
    };
  });

  app.patch('/api/security/location-history', async (request) => {
    const { userId } = await requireUser(request);
    const { enabled } = locationSettingsSchema.parse(request.body);
    await query(
      `INSERT INTO user_recovery_settings (user_id, auto_location, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET auto_location = EXCLUDED.auto_location,
         updated_at = now()`,
      [userId, enabled],
    );
    await audit(enabled ? 'location.auto.enabled' : 'location.auto.disabled', {}, userId, request.ip);
    return { ok: true, enabled };
  });

  app.post('/api/security/location-history', async (request) => {
    const { userId } = await requireUser(request);
    const input = locationCaptureSchema.parse(request.body);
    const limit = rateLimit(`location:${userId}`, 30, 60 * 60 * 1000);
    if (!limit.allowed) throw badRequest('rate_limited', 'Too many location updates');

    const settings = await query<{ auto_location: boolean }>(
      'SELECT auto_location FROM user_recovery_settings WHERE user_id = $1',
      [userId],
    );
    if (!settings.rows[0]?.auto_location) {
      throw badRequest('location_opt_in_required', 'Enable automatic recovery check-ins first');
    }

    const cell = input.cell.trim();
    const label = (input.label ?? cell).trim().slice(0, 120);
    await query(
      `INSERT INTO user_location_history (user_id, label, cell, source, captured_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (user_id, cell) DO UPDATE SET
         label = EXCLUDED.label, source = EXCLUDED.source, captured_at = now()`,
      [userId, label, cell, input.source ?? 'sdk'],
    );
    await query(
      `DELETE FROM user_location_history
        WHERE user_id = $1 AND id NOT IN (
          SELECT id FROM user_location_history WHERE user_id = $1 ORDER BY captured_at DESC LIMIT 10
        )`,
      [userId],
    );
    await audit('location.captured', { source: input.source ?? 'sdk', cellType: cell.split(':')[0] }, userId, request.ip);
    return { ok: true, locations: (await recentLocationsFor(userId)).map((row) => ({
      id: row.id,
      label: row.label,
      cell: row.cell,
      capturedAt: row.captured_at,
      source: row.source,
    })) };
  });

  app.delete('/api/security/location-history/:id', async (request) => {
    const { userId } = await requireUser(request);
    const { id } = request.params as { id: string };
    await query('DELETE FROM user_location_history WHERE id = $1 AND user_id = $2', [id, userId]);
    await audit('location.removed', { locationId: id }, userId, request.ip);
    return { ok: true };
  });

  // Project PHOENIX / MIRP 1.0 — cryptographic identity reconstruction.
  // Enrollment stores a public key and a wrapped private key. The restoration
  // phrase never leaves the browser, and the server never holds plaintext key
  // material.
  app.get('/api/mirp/status', async (request) => {
    const session = await requireSession(request);
    const result = await mirpPolicyFor(session.userId);
    const row = result.rows[0];
    const locations = row ? await effectiveMirpLocations(session.userId, row) : [];
    return publicMirpPolicy(row, locations);
  });

  app.post('/api/mirp/enroll', async (request) => {
    const session = await requireSession(request);
    const input = mirpEnrollSchema.parse(request.body);
    const existing = await mirpPolicyFor(session.userId);
    const version = (existing.rows[0]?.version ?? 0) + 1;
    await query(
      `INSERT INTO mirp_policies
         (user_id, version, public_jwk, wrapped_private, hint,
          factor_salt, secret_hash, locations, face_hash, created_at, rotated_at)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8::jsonb, $9,
               now(), CASE WHEN $2 > 1 THEN now() ELSE NULL END)
       ON CONFLICT (user_id) DO UPDATE SET
         version = EXCLUDED.version,
         public_jwk = EXCLUDED.public_jwk,
         wrapped_private = EXCLUDED.wrapped_private,
         hint = EXCLUDED.hint,
         factor_salt = EXCLUDED.factor_salt,
         secret_hash = EXCLUDED.secret_hash,
         locations = EXCLUDED.locations,
         face_hash = EXCLUDED.face_hash,
         rotated_at = now()`,
      [
        session.userId,
        version,
        JSON.stringify(input.publicJwk),
        JSON.stringify(input.wrappedPrivate),
        input.hint ?? null,
        input.factorSalt ?? null,
        input.secretHash ?? null,
        JSON.stringify(input.locations ?? []),
        input.faceHash ?? null,
      ],
    );
    const transparency = await appendKeyTransparency({
      userId: session.userId,
      publicJwk: input.publicJwk,
    });
    await audit('mirp.enrolled', { version }, session.userId, request.ip);
    return {
      ok: true,
      version,
      transparency: {
        leafId: transparency.leafId,
        index: transparency.index,
        treeSize: transparency.treeSize,
        leafHash: transparency.leafHash.toString('base64'),
        rootHash: transparency.rootHash.toString('base64'),
        keyFingerprint: transparency.fingerprint,
      },
    };
  });

  // Key transparency: the published tree head and per-leaf inclusion proofs.
  app.get('/api/kt/head', async () => {
    const result = await query<{ tree_size: number; root_hash: Buffer; created_at: Date }>(
      `SELECT tree_size, root_hash, created_at FROM kt_heads ORDER BY tree_size DESC LIMIT 1`,
    );
    const row = result.rows[0];
    if (!row) return { treeSize: 0, rootHash: null, updatedAt: null };
    return {
      treeSize: row.tree_size,
      rootHash: Buffer.from(row.root_hash).toString('base64'),
      updatedAt: row.created_at,
    };
  });

  app.get('/api/kt/proof/:leafId', async (request) => {
    const { leafId } = request.params as { leafId: string };
    if (!/^\d+$/.test(leafId)) throw badRequest('invalid_leaf', 'Leaf id must be numeric');
    const all = await query<{ id: string; leaf_hash: Buffer; key_fingerprint: string }>(
      'SELECT id, leaf_hash, key_fingerprint FROM kt_leaves ORDER BY id',
    );
    const index = all.rows.findIndex((row) => String(row.id) === leafId);
    if (index < 0) throw notFound('leaf_not_found', 'No key is logged under that leaf id');
    const leaves = all.rows.map((row) => Buffer.from(row.leaf_hash));
    return {
      leafId,
      index,
      treeSize: leaves.length,
      leafHash: leaves[index]!.toString('base64'),
      auditPath: merkleAuditPath(leaves, index).map((node) => node.toString('base64')),
      rootHash: merkleRoot(leaves).toString('base64'),
      keyFingerprint: all.rows[index]!.key_fingerprint,
    };
  });

  app.delete('/api/mirp/policy', async (request) => {
    const session = await requireSession(request);
    await query('DELETE FROM mirp_policies WHERE user_id = $1', [session.userId]);
    await query('DELETE FROM mirp_restore_sessions WHERE user_id = $1', [session.userId]);
    await audit('mirp.removed', {}, session.userId, request.ip);
    return { ok: true };
  });

  app.post('/api/mirp/challenge', async (request) => {
    const input = mirpChallengeSchema.parse(request.body);
    const purpose = input.purpose ?? 'restore';
    const limit = rateLimit(`mirp-challenge:${clientIp(request)}`, 10, 15 * 60 * 1000);
    if (!limit.allowed) throw badRequest('rate_limited', 'Too many attempts');

    const auth = purpose === 'rotate' ? await requireSession(request) : null;
    const userId = auth?.userId ?? (await findUserForIdentifier(input.identifier));
    if (!userId) throw badRequest('identity_unknown', 'No reconstruction policy for that identity');

    const policyResult = await mirpPolicyFor(userId);
    const policy = policyResult.rows[0];
    if (!policy) throw badRequest('policy_missing', 'Identity reconstruction is not enrolled');
    if (purpose === 'rotate' && auth?.userId !== userId) {
      throw unauthorized('unauthorized', 'Sign in required');
    }

    const effectiveLocations = await effectiveMirpLocations(userId, policy);
    const nonce = randomToken(24);
    const challenge = await query<{ id: string; expires_at: string }>(
      `INSERT INTO mirp_restore_sessions
         (user_id, purpose, nonce, policy_version, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '5 minutes')
       RETURNING id, expires_at`,
      [userId, purpose, hashToken(nonce), policy.version],
    );
    const row = challenge.rows[0]!;
    return {
      sessionId: row.id,
      nonce,
      purpose,
      policyVersion: policy.version,
      hint: policy.hint,
      wrappedPrivate: policy.wrapped_private,
      publicJwk: policy.public_jwk,
      expiresAt: row.expires_at,
      factors: {
        salt: policy.factor_salt,
        secretConfigured: Boolean(policy.secret_hash),
        faceConfigured: Boolean(policy.face_hash),
        locations: effectiveLocations.map(({ id, label, signature }) => ({
          id,
          label,
          signature,
        })),
      },
    };
  });

  app.post('/api/mirp/proof', async (request, reply) => {
    const input = mirpProofSchema.parse(request.body);
    const challengeResult = await query<MirpSessionRow>(
      `SELECT * FROM mirp_restore_sessions
        WHERE id = $1 AND consumed_at IS NULL AND expires_at > now() AND attempts < 5`,
      [input.sessionId],
    );
    const challenge = challengeResult.rows[0];
    if (!challenge) throw badRequest('challenge_invalid', 'Reconstruction session expired');
    if (challenge.purpose !== 'restore') {
      throw badRequest('challenge_purpose', 'Invalid reconstruction purpose');
    }

    await query('UPDATE mirp_restore_sessions SET attempts = attempts + 1 WHERE id = $1', [
      challenge.id,
    ]);

    const policyResult = await mirpPolicyFor(challenge.user_id);
    const policy = policyResult.rows[0];
    if (!policy || policy.version !== challenge.policy_version) {
      throw badRequest('policy_mismatch', 'Reconstruction policy changed');
    }

    const factors = input.factors ?? {};
    const locations = await effectiveMirpLocations(challenge.user_id, policy);
    const factorsValid =
      factorMatches(policy.secret_hash, factors.secretHash) &&
      factorMatches(policy.face_hash, factors.faceHash) &&
      (locations.length === 0 ||
        locations.some((location) => factorMatches(location.hash, factors.locationHash)));
    if (!factorsValid) throw unauthorized('factor_invalid', 'Recovery factor was not accepted');

    const valid = verifyMirpProof(
      policy.public_jwk,
      mirpProofPayload(challenge.id, challenge.nonce, 'restore'),
      input.signature,
    );
    if (!valid) throw unauthorized('proof_invalid', 'Ownership proof was not accepted');

    await transaction(async (connection) => {
      await connection.query('UPDATE mirp_restore_sessions SET consumed_at = now() WHERE id = $1', [
        challenge.id,
      ]);
      await connection.query('UPDATE mirp_policies SET last_used_at = now() WHERE user_id = $1', [
        challenge.user_id,
      ]);
      await connection.query('DELETE FROM sessions WHERE user_id = $1', [challenge.user_id]);
      await connection.query(
        'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [challenge.user_id],
      );
      await connection.query(
        'UPDATE access_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [challenge.user_id],
      );
      // The old password is a compromised credential once restoration succeeds.
      await connection.query('DELETE FROM credentials WHERE user_id = $1', [challenge.user_id]);
    });

    const session = await createSession(request, challenge.user_id, ['mirp']);
    setCookie(reply, SESSION_COOKIE, session.token);
    await audit('mirp.restored', {}, challenge.user_id, request.ip);
    return {
      ok: true,
      userId: challenge.user_id,
      returnTo: '/account?restored=1',
      mustSetPassword: true,
    };
  });

  app.post('/api/mirp/rotate', async (request) => {
    const session = await requireSession(request);
    const input = mirpRotateSchema.parse(request.body);
    const challengeResult = await query<MirpSessionRow>(
      `SELECT * FROM mirp_restore_sessions
        WHERE id = $1 AND user_id = $2 AND purpose = 'rotate'
          AND consumed_at IS NULL AND expires_at > now() AND attempts < 5`,
      [input.sessionId, session.userId],
    );
    const challenge = challengeResult.rows[0];
    if (!challenge) throw badRequest('challenge_invalid', 'Rotation session expired');

    await query('UPDATE mirp_restore_sessions SET attempts = attempts + 1 WHERE id = $1', [
      challenge.id,
    ]);

    const policyResult = await mirpPolicyFor(session.userId);
    const policy = policyResult.rows[0];
    if (!policy || policy.version !== challenge.policy_version) {
      throw badRequest('policy_mismatch', 'Reconstruction policy changed');
    }

    const factors = input.factors ?? {};
    const locations = await effectiveMirpLocations(session.userId, policy);
    const factorsValid =
      factorMatches(policy.secret_hash, factors.secretHash) &&
      factorMatches(policy.face_hash, factors.faceHash) &&
      (locations.length === 0 ||
        locations.some((location) => factorMatches(location.hash, factors.locationHash)));
    if (!factorsValid) throw unauthorized('factor_invalid', 'Current recovery factor was not accepted');

    const valid = verifyMirpProof(
      policy.public_jwk,
      mirpProofPayload(challenge.id, challenge.nonce, 'rotate'),
      input.signature,
    );
    if (!valid) throw unauthorized('proof_invalid', 'Current restoration key was not accepted');

    const nextVersion = policy.version + 1;
    await transaction(async (connection) => {
      await connection.query('UPDATE mirp_restore_sessions SET consumed_at = now() WHERE id = $1', [
        challenge.id,
      ]);
      await connection.query(
        `UPDATE mirp_policies
            SET version = $2, public_jwk = $3::jsonb, wrapped_private = $4::jsonb,
                hint = $5,
                factor_salt = COALESCE($6, factor_salt),
                secret_hash = COALESCE($7, secret_hash),
                locations = CASE WHEN $8::jsonb IS NULL THEN locations ELSE $8::jsonb END,
                face_hash = COALESCE($9, face_hash),
                rotated_at = now(), last_used_at = NULL
          WHERE user_id = $1`,
        [
          session.userId,
          nextVersion,
          JSON.stringify(input.publicJwk),
          JSON.stringify(input.wrappedPrivate),
          input.hint ?? null,
          input.factorSalt ?? null,
          input.secretHash ?? null,
          input.locations ? JSON.stringify(input.locations) : null,
          input.faceHash ?? null,
        ],
      );
    });
    await audit('mirp.rotated', { version: nextVersion }, session.userId, request.ip);
    return { ok: true, version: nextVersion };
  });

  app.post('/api/account/password', async (request) => {
    const session = await requireSession(request);
    const input = newPasswordSchema.parse(request.body);
    const passwordHash = await argon2.hash(input.password, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
    await query(
      `INSERT INTO credentials (user_id, password_hash, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, updated_at = now()`,
      [session.userId, passwordHash],
    );
    await audit('password.rotated', {}, session.userId, request.ip);
    return { ok: true };
  });

  app.post('/api/mfa/verify', async (request, reply) => {
    const input = totpSchema.parse(request.body);
    const challenge = readCookie(request.headers.cookie, MFA_COOKIE);
    if (!challenge) throw unauthorized('mfa_challenge_missing', 'Start sign-in again');

    const { publicKey } = await getSigningKeys();
    const verified = await jwtVerify(challenge, publicKey, {
      issuer: config.issuer,
      audience: 'maskid-mfa',
    }).catch(() => null);
    if (!verified || !verified.payload.sub || verified.payload.purpose !== 'mfa') {
      throw unauthorized('mfa_challenge_invalid', 'Invalid MFA challenge');
    }
    const userId = verified.payload.sub;
    const returnTo = safeReturnTo(
      typeof verified.payload.return_to === 'string' ? verified.payload.return_to : undefined,
    );
    const challengeAmr = Array.isArray(verified.payload.amr)
      ? verified.payload.amr.filter((item): item is string => typeof item === 'string')
      : ['pwd'];

    const secret = await query<{ secret: string }>(
      'SELECT secret FROM mfa_totp WHERE user_id = $1 AND enabled_at IS NOT NULL',
      [userId],
    );
    const isValid = secret.rows[0] ? authenticator.check(input.code, secret.rows[0].secret) : false;

    let method = 'totp';
    if (!isValid) {
      const recovery = await query<{ id: string }>(
        `SELECT id FROM recovery_codes
          WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
        [userId, hashToken(input.code)],
      );
      if (!recovery.rows[0]) throw unauthorized('invalid_code', 'Invalid second factor');
      await query('UPDATE recovery_codes SET used_at = now() WHERE id = $1', [
        recovery.rows[0].id,
      ]);
      method = 'recovery_code';
    }

    const session = await createSession(request, userId, [...challengeAmr, 'mfa']);
    setCookie(reply, SESSION_COOKIE, session.token);
    clearCookie(reply, MFA_COOKIE);
    await audit('mfa.verified', { method }, userId, request.ip);
    return { ok: true, returnTo };
  });

  app.post('/api/mfa/totp/enroll', async (request) => {
    const session = await requireSession(request);
    const email = await findEmail(session.userId);
    const secret = authenticator.generateSecret();
    await query(
      `INSERT INTO mfa_totp (user_id, secret) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET secret = EXCLUDED.secret, enabled_at = NULL`,
      [session.userId, secret],
    );
    return {
      secret,
      otpauthUrl: authenticator.keyuri(email ?? session.userId, 'M-ID', secret),
    };
  });

  app.post('/api/mfa/totp/enable', async (request) => {
    const session = await requireSession(request);
    const input = totpSchema.parse(request.body);
    const stored = await query<{ secret: string }>(
      'SELECT secret FROM mfa_totp WHERE user_id = $1',
      [session.userId],
    );
    if (!stored.rows[0] || !authenticator.check(input.code, stored.rows[0].secret)) {
      throw badRequest('invalid_code', 'Invalid authenticator code');
    }

    const recoveryCodes = Array.from({ length: 8 }, () => randomToken(6));
    await transaction(async (connection) => {
      await connection.query('UPDATE mfa_totp SET enabled_at = now() WHERE user_id = $1', [
        session.userId,
      ]);
      for (const code of recoveryCodes) {
        await connection.query(
          'INSERT INTO recovery_codes (user_id, code_hash) VALUES ($1, $2)',
          [session.userId, hashToken(code)],
        );
      }
    });
    await audit('mfa.enabled', { method: 'totp' }, session.userId, request.ip);
    // Shown once; store only hashes.
    return { ok: true, recoveryCodes };
  });

  /** Lightweight session check for navigation, with no 401 for signed-out users. */
  app.get('/api/session', async (request) => {
    const session = await getSession(request);
    if (!session) return { authenticated: false, user: null };
    return {
      authenticated: true,
      user: {
        display_name: session.user.display_name,
        first_name: session.user.first_name,
        second_name: session.user.second_name,
        picture_url: session.user.picture_url,
      },
    };
  });

  const getAccount = async (request: FastifyRequest) => {
    const session = await requireSession(request);
    const identities = await query<{
      type: string;
      value: string;
      verified_at: string | null;
      created_at: string;
    }>(
      `SELECT type, value, verified_at, created_at FROM identities
        WHERE user_id = $1 ORDER BY created_at ASC`,
      [session.userId],
    );
    const mfa = await query<{ enabled_at: string | null }>(
      'SELECT enabled_at FROM mfa_totp WHERE user_id = $1',
      [session.userId],
    );
    return {
      user: session.user,
      identities: identities.rows,
      mfa: { totpEnabled: Boolean(mfa.rows[0]?.enabled_at) },
    };
  };
  app.get('/api/me', getAccount);
  app.get('/api/account', getAccount);

  const profileUpdateSchema = z.object({
    displayName: z.string().trim().min(1).max(100).optional(),
    firstName: z.string().trim().min(1).max(100).nullable().optional(),
    secondName: z.string().trim().min(1).max(100).nullable().optional(),
    birthName: z.string().trim().min(1).max(100).nullable().optional(),
    birthDate: z
      .string()
      .refine(isAcceptableBirthDate, 'Enter a real date of birth that is at least one day old.')
      .nullable()
      .optional(),
    gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']).nullable().optional(),
    pictureUrl: z
      .string()
      .max(200_000, 'Choose a smaller image.')
      .refine(isValidPictureUrl, 'Use a valid PNG, JPEG or WebP image.')
      .nullable()
      .optional(),
    preferences: z
      .object({
        language: z.enum(['auto', 'en', 'fr', 'es', 'de', 'pt']).optional(),
        timeZone: z
          .string()
          .trim()
          .max(64)
          .refine(isValidTimeZone, 'Choose a valid time zone.')
          .optional(),
        dateFormat: z.enum(['device', 'ISO', 'long']).optional(),
        signInAlerts: z.boolean().optional(),
        theme: z.enum(['light', 'dark', 'system']).optional(),
        compactDashboard: z.boolean().optional(),
        contentInterests: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
        emailNotifications: z.boolean().optional(),
      })
      .optional(),
  });

  const patchAccount = async (request: FastifyRequest) => {
    const session = await requireSession(request);
    const input = profileUpdateSchema.parse(request.body);
    const updateNames =
      input.firstName !== undefined ||
      input.secondName !== undefined ||
      input.birthName !== undefined;
    const derivedDisplayName = [input.firstName, input.secondName]
      .filter((value): value is string => Boolean(value))
      .join(' ');

    await query(
      `UPDATE users
          SET display_name = CASE
                WHEN $2::boolean THEN $3
                WHEN $4::boolean AND $5 <> '' THEN $5
                ELSE display_name
              END,
              first_name = CASE WHEN $6::boolean THEN $7 ELSE first_name END,
              second_name = CASE WHEN $8::boolean THEN $9 ELSE second_name END,
              birth_name = CASE WHEN $10::boolean THEN $11 ELSE birth_name END,
              birth_date = CASE WHEN $12::boolean THEN $13::date ELSE birth_date END,
              picture_url = CASE WHEN $14::boolean THEN $15 ELSE picture_url END,
              preferred_language = CASE WHEN $16::boolean THEN $17::text ELSE preferred_language END,
              preferred_time_zone = CASE WHEN $18::boolean THEN $19::text ELSE preferred_time_zone END,
              date_format = CASE WHEN $20::boolean THEN $21::text ELSE date_format END,
              sign_in_alerts = CASE WHEN $22::boolean THEN $23::boolean ELSE sign_in_alerts END,
              theme = CASE WHEN $24::boolean THEN $25::text ELSE theme END,
              compact_dashboard = CASE WHEN $26::boolean THEN $27::boolean ELSE compact_dashboard END,
              content_interests = CASE WHEN $28::boolean THEN $29::jsonb ELSE content_interests END,
              email_notifications = CASE WHEN $30::boolean THEN $31::boolean ELSE email_notifications END,
              gender = CASE WHEN $32::boolean THEN $33 ELSE gender END,
              updated_at = now()
        WHERE id = $1`,
      [
        session.userId,
        input.displayName !== undefined,
        input.displayName ?? null,
        updateNames,
        derivedDisplayName,
        input.firstName !== undefined,
        input.firstName ?? null,
        input.secondName !== undefined,
        input.secondName ?? null,
        input.birthName !== undefined,
        input.birthName ?? null,
        input.birthDate !== undefined,
        input.birthDate ?? null,
        input.pictureUrl !== undefined,
        input.pictureUrl ?? null,
        input.preferences?.language !== undefined,
        input.preferences?.language ?? null,
        input.preferences?.timeZone !== undefined,
        input.preferences?.timeZone ?? null,
        input.preferences?.dateFormat !== undefined,
        input.preferences?.dateFormat ?? null,
        input.preferences?.signInAlerts !== undefined,
        input.preferences?.signInAlerts ?? null,
        input.preferences?.theme !== undefined,
        input.preferences?.theme ?? null,
        input.preferences?.compactDashboard !== undefined,
        input.preferences?.compactDashboard ?? null,
        input.preferences?.contentInterests !== undefined,
        input.preferences?.contentInterests
          ? JSON.stringify(input.preferences.contentInterests)
          : null,
        input.preferences?.emailNotifications !== undefined,
        input.preferences?.emailNotifications ?? null,
        input.gender !== undefined,
        input.gender ?? null,
      ],
    );
    await audit(
      input.preferences ? 'preferences.updated' : 'profile.updated',
      {},
      session.userId,
      request.ip,
    );
    return { ok: true };
  };
  app.patch('/api/account', patchAccount);
  app.patch('/api/me', patchAccount);

  const getSessions = async (request: FastifyRequest) => {
    const session = await requireSession(request);
    const result = await query<{
      id: string;
      user_agent: string | null;
      ip: string | null;
      last_seen_at: string;
      created_at: string;
    }>(
      `SELECT id, user_agent, ip::text, last_seen_at, created_at
         FROM sessions WHERE user_id = $1 AND expires_at > now()
        ORDER BY last_seen_at DESC`,
      [session.userId],
    );
    return {
      currentSessionId: session.sessionId,
      sessions: result.rows,
    };
  };
  app.get('/api/sessions', getSessions);
  app.get('/api/security/sessions', getSessions);

  app.delete('/api/sessions/:id', async (request) => {
    const session = await requireSession(request);
    const { id } = request.params as { id: string };
    await query('DELETE FROM sessions WHERE id = $1 AND user_id = $2', [id, session.userId]);
    await audit('session.revoked', { sessionId: id }, session.userId, request.ip);
    return { ok: true };
  });

  // Account security dashboard: factors, sessions, connected apps count,
  // and recent security-relevant events.
  app.get('/api/security', async (request) => {
    const session = await requireSession(request);
    const [mfa, sessions, passkeys, recovery, mirpPolicy, events, connections] = await Promise.all([
      query<{ enabled_at: string | null }>(
        'SELECT enabled_at FROM mfa_totp WHERE user_id = $1',
        [session.userId],
      ),
      query<{
        id: string;
        user_agent: string | null;
        ip: string | null;
        last_seen_at: string;
        created_at: string;
      }>(
        `SELECT id, user_agent, ip::text, last_seen_at, created_at
           FROM sessions WHERE user_id = $1 AND expires_at > now()
          ORDER BY last_seen_at DESC LIMIT 20`,
        [session.userId],
      ),
      query<{ count: string }>(
        'SELECT count(*)::text AS count FROM webauthn_credentials WHERE user_id = $1',
        [session.userId],
      ),
      query<{ count: string }>(
        'SELECT count(*)::text AS count FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL',
        [session.userId],
      ),
      mirpPolicyFor(session.userId),
      query<{ event: string; metadata: unknown; created_at: string }>(
        `SELECT event, metadata, created_at FROM audit_logs
          WHERE user_id = $1 AND event IN
            ('login.success','login.failed','login.mfa_required','mfa.enabled',
             'mfa.verified','session.revoked','consent.granted','consent.revoked',
             'oauth.token_revoked','email.verified','mirp.enrolled',
             'mirp.rotated','mirp.removed','mirp.restored','password.rotated',
              'preferences.updated')
          ORDER BY created_at DESC LIMIT 20`,
        [session.userId],
      ),
      query<{ count: string }>(
        'SELECT count(*)::text AS count FROM consents WHERE user_id = $1',
        [session.userId],
      ),
    ]);

    return {
      mfa: {
        totpEnabled: Boolean(mfa.rows[0]?.enabled_at),
        recoveryCodesRemaining: Number(recovery.rows[0]?.count ?? 0),
        passkeys: Number(passkeys.rows[0]?.count ?? 0),
      },
      recoveryAccount: publicMirpPolicy(mirpPolicy.rows[0]),
      currentSessionId: session.sessionId,
      sessions: sessions.rows,
      connectedApps: Number(connections.rows[0]?.count ?? 0),
      events: events.rows,
    };
  });

  const getConnections = async (request: FastifyRequest) => {
    const session = await requireSession(request);
    const result = await query<{
      client_id: string;
      name: string;
      scope: string;
      granted_at: string;
    }>(
      `SELECT c.client_id, cl.name, c.scope, c.granted_at
         FROM consents c JOIN oauth_clients cl ON cl.id = c.client_id
        WHERE c.user_id = $1 ORDER BY c.granted_at DESC`,
      [session.userId],
    );
    return { connections: result.rows };
  };
  app.get('/api/connections', getConnections);
  app.get('/api/connected-apps', getConnections);

  const revokeConnection = async (request: FastifyRequest) => {
    const session = await requireSession(request);
    const { clientId } = request.params as { clientId: string };
    await query('DELETE FROM consents WHERE user_id = $1 AND client_id = $2', [
      session.userId,
      clientId,
    ]);
    await query(
      `UPDATE refresh_tokens SET revoked_at = now()
        WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL`,
      [session.userId, clientId],
    );
    await audit('consent.revoked', { clientId }, session.userId, request.ip);
    return { ok: true };
  };
  app.delete('/api/connections/:clientId', revokeConnection);
  app.delete('/api/connected-apps/:clientId', revokeConnection);

  app.get('/api/consent-info', async (request) => {
    const { request: token } = request.query as { request?: string };
    if (!token) throw badRequest('invalid_request', 'Missing consent request');
    const consentRequest = await verifyConsentRequest(token).catch(() => null);
    if (!consentRequest) throw badRequest('invalid_request', 'Invalid or expired request');
    const client = await query<{ name: string }>(
      'SELECT name FROM oauth_clients WHERE id = $1',
      [consentRequest.clientId],
    );
    return {
      clientName: client.rows[0]?.name ?? consentRequest.clientId,
      scopes: consentRequest.scope.split(' ').filter(Boolean),
    };
  });

  app.post('/api/consent', async (request) => {
    const session = await requireSession(request);
    const input = consentSchema.parse(request.body);
    const consentRequest = await verifyConsentRequest(input.request).catch(() => null);
    if (!consentRequest || consentRequest.userId !== session.userId) {
      throw badRequest('invalid_request', 'Consent request is invalid or expired');
    }

    if (input.approved) {
      await query(
        `INSERT INTO consents (user_id, client_id, scope) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, client_id) DO UPDATE SET
           scope = EXCLUDED.scope, granted_at = now()`,
        [session.userId, consentRequest.clientId, consentRequest.scope],
      );
      await audit(
        'consent.granted',
        { clientId: consentRequest.clientId, scope: consentRequest.scope },
        session.userId,
        request.ip,
      );
      return { redirectTo: authorizeUrl(consentRequest) };
    }

    const params = new URLSearchParams({
      error: 'access_denied',
      error_description: 'The user denied the request',
    });
    if (consentRequest.state) params.set('state', consentRequest.state);
    return {
      redirectTo: `${consentRequest.redirectUri}?${params.toString()}`,
    };
  });

  app.post('/api/logout', async (request, reply) => {
    const session = await getSession(request);
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    if (session) await audit('logout', {}, session.userId, request.ip);
    clearCookie(reply, SESSION_COOKIE);
    clearCookie(reply, MFA_COOKIE);
    return { ok: true };
  });
}
