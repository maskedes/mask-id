import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config, SESSION_COOKIE } from '../config.js';
import { query, transaction } from '../db.js';
import { setCookie } from '../lib/cookies.js';
import { hashToken } from '../lib/crypto.js';
import { badRequest, notFound } from '../lib/http.js';
import { clientIp, rateLimit } from '../lib/rate-limit.js';
import { createSession, requireSession } from '../lib/session.js';

/**
 * Device-link handoff (sign in on a new device from one you already trust).
 *
 * The new device calls /start and shows the short code (or a QR of the
 * verify URL). An already signed-in device opens the URL and approves. The new
 * device then claims the approved code and receives a session cookie.
 *
 * The code is never enough on its own: it must be approved by an authenticated
 * session, it is single-use, and it expires quickly.
 */

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const TTL_SECONDS = 5 * 60;

function newCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return code;
}

function normalizeCode(value: string | undefined): string {
  if (!value) return '';
  const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return clean.length === CODE_LENGTH ? clean : '';
}

interface LinkRow {
  id: string;
  user_id: string | null;
  status: string;
  expires_at: Date;
}

async function findRequest(code: string): Promise<LinkRow | null> {
  const result = await query<LinkRow>(
    `SELECT id, user_id, status, expires_at
       FROM device_link_requests
      WHERE code_hash = $1 AND expires_at > now()
      LIMIT 1`,
    [hashToken(code)],
  );
  return result.rows[0] ?? null;
}

export async function registerDeviceLinkRoutes(app: FastifyInstance) {
  // New device asks for a code.
  app.post('/api/device-link/start', async (request: FastifyRequest, reply: FastifyReply) => {
    const limit = rateLimit(`device-link:start:${clientIp(request)}`, 10, 15 * 60 * 1000);
    if (!limit.allowed) throw badRequest('rate_limited', 'Too many attempts');

    const code = newCode();
    const userAgent =
      typeof request.headers['user-agent'] === 'string'
        ? request.headers['user-agent'].slice(0, 300)
        : null;
    await query(
      `INSERT INTO device_link_requests (code_hash, requesting_user_agent, expires_at)
       VALUES ($1, $2, now() + ($3 * interval '1 second'))`,
      [hashToken(code), userAgent, TTL_SECONDS],
    );
    return {
      code,
      verifyUrl: `${config.uiOrigin}/link?code=${code}`,
      expiresIn: TTL_SECONDS,
    };
  });

  // Public status check (no user data until claimed).
  app.get('/api/device-link/:code', async (request) => {
    const { code } = request.params as { code: string };
    const normalized = normalizeCode(code);
    if (!normalized) throw badRequest('invalid_code', 'That code is not valid');
    const limit = rateLimit(`device-link:status:${clientIp(request)}`, 60, 5 * 60 * 1000);
    if (!limit.allowed) throw badRequest('rate_limited', 'Too many attempts');

    const link = await findRequest(normalized);
    if (!link) return { status: 'expired' };
    return { status: link.status };
  });

  // Signed-in device approves the code.
  app.post('/api/device-link/:code/approve', async (request) => {
    const session = await requireSession(request);
    const { code } = request.params as { code: string };
    const normalized = normalizeCode(code);
    if (!normalized) throw badRequest('invalid_code', 'That code is not valid');

    const link = await findRequest(normalized);
    if (!link) throw notFound('code_not_found', 'That code expired or never existed');
    if (link.status === 'claimed') throw badRequest('already_claimed', 'That code was already used');
    if (link.status === 'approved' && link.user_id !== session.userId) {
      throw badRequest('already_approved', 'That code was approved by another account');
    }

    await query(
      `UPDATE device_link_requests
          SET user_id = $1, status = 'approved', approved_at = now(), approving_ip = $2::inet
        WHERE id = $3`,
      [session.userId, request.ip || null, link.id],
    );
    return { ok: true, status: 'approved' };
  });

  // New device exchanges the approved code for a session.
  app.post('/api/device-link/:code/claim', async (request, reply) => {
    const { code } = request.params as { code: string };
    const normalized = normalizeCode(code);
    if (!normalized) throw badRequest('invalid_code', 'That code is not valid');
    const limit = rateLimit(`device-link:claim:${clientIp(request)}`, 30, 5 * 60 * 1000);
    if (!limit.allowed) throw badRequest('rate_limited', 'Too many attempts');

    const userId = await transaction(async (client) => {
      const result = await client.query<{ id: string; user_id: string }>(
        `SELECT id, user_id FROM device_link_requests
          WHERE code_hash = $1 AND status = 'approved' AND expires_at > now()
          FOR UPDATE`,
        [hashToken(normalized)],
      );
      const row = result.rows[0];
      if (!row) return null;
      await client.query(
        `UPDATE device_link_requests SET status = 'claimed', claimed_at = now() WHERE id = $1`,
        [row.id],
      );
      return row.user_id;
    });

    if (!userId) throw badRequest('not_approved', 'That code is not approved or has expired');

    const session = await createSession(request, userId, ['device_link']);
    setCookie(reply, SESSION_COOKIE, session.token);
    return { ok: true, userId, returnTo: '/account' };
  });
}
