import type { FastifyRequest } from 'fastify';
import { config, SESSION_COOKIE } from '../config.js';
import { query } from '../db.js';
import { hashToken, randomToken } from './crypto.js';
import { readCookie } from './cookies.js';
import { unauthorized } from './http.js';

export interface SessionContext {
  sessionId: string;
  userId: string;
  amr: string[];
  user: {
    id: string;
    display_name: string | null;
    first_name: string | null;
    second_name: string | null;
    birth_name: string | null;
    birth_date: string | null;
    gender: string | null;
    picture_url: string | null;
    preferred_language: string;
    preferred_time_zone: string;
    date_format: string;
    sign_in_alerts: boolean;
    theme: string;
    compact_dashboard: boolean;
    content_interests: unknown;
    email_notifications: boolean;
    email_verified_at: string | null;
    phone_verified_at: string | null;
    created_at: string;
    last_seen_at: string;
    status: string;
  };
}

export async function getSession(
  request: FastifyRequest,
): Promise<SessionContext | null> {
  const token = readCookie(request.headers.cookie, SESSION_COOKIE);
  if (!token) return null;

  const result = await query<{
    session_id: string;
    user_id: string;
    amr: string[];
    display_name: string | null;
    first_name: string | null;
    second_name: string | null;
    birth_name: string | null;
    birth_date: string | null;
    gender: string | null;
    picture_url: string | null;
    preferred_language: string;
    preferred_time_zone: string;
    date_format: string;
    sign_in_alerts: boolean;
    theme: string;
    compact_dashboard: boolean;
    content_interests: unknown;
    email_notifications: boolean;
    email_verified_at: string | null;
    phone_verified_at: string | null;
    created_at: string;
    last_seen_at: string;
    status: string;
  }>(
    `SELECT s.id AS session_id, s.user_id, s.amr,
            u.display_name, u.first_name, u.second_name, u.birth_name,
             to_char(u.birth_date, 'YYYY-MM-DD') AS birth_date,
            u.gender,
            u.picture_url, u.preferred_language, u.preferred_time_zone, u.date_format, u.sign_in_alerts,
            u.theme, u.compact_dashboard, u.content_interests, u.email_notifications,
            u.email_verified_at, u.phone_verified_at,
             to_char(u.created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
             to_char(s.last_seen_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at,
             u.status
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.expires_at > now()
        AND u.status = 'active'`,
    [hashToken(token)],
  );

  const row = result.rows[0];
  if (!row) return null;

  await query(
    'UPDATE sessions SET last_seen_at = now() WHERE id = $1',
    [row.session_id],
  ).catch(() => undefined);

  return {
    sessionId: row.session_id,
    userId: row.user_id,
    amr: row.amr ?? [],
    user: {
      id: row.user_id,
      display_name: row.display_name,
      first_name: row.first_name,
      second_name: row.second_name,
      birth_name: row.birth_name,
      birth_date: row.birth_date,
      gender: row.gender,
      picture_url: row.picture_url,
      preferred_language: row.preferred_language,
      preferred_time_zone: row.preferred_time_zone,
      date_format: row.date_format,
      sign_in_alerts: row.sign_in_alerts,
      theme: row.theme,
      compact_dashboard: row.compact_dashboard,
      content_interests: row.content_interests,
      email_notifications: row.email_notifications,
      email_verified_at: row.email_verified_at,
      phone_verified_at: row.phone_verified_at,
      created_at: row.created_at,
      last_seen_at: row.last_seen_at,
      status: row.status,
    },
  };
}

export async function requireSession(request: FastifyRequest): Promise<SessionContext> {
  const session = await getSession(request);
  if (!session) throw unauthorized('unauthorized', 'Sign in required');
  return session;
}

export async function createSession(
  request: FastifyRequest,
  userId: string,
  amr: string[],
): Promise<{ token: string; sessionId: string }> {
  const token = randomToken();
  const userAgent =
    typeof request.headers['user-agent'] === 'string'
      ? request.headers['user-agent']
      : null;

  const result = await query<{ id: string }>(
    `INSERT INTO sessions (user_id, token_hash, amr, user_agent, ip, expires_at)
     VALUES ($1, $2, $3::jsonb, $4, $5::inet, now() + ($6 * interval '1 second'))
     RETURNING id`,
    [
      userId,
      hashToken(token),
      JSON.stringify(amr),
      userAgent,
      request.ip || null,
      config.sessionTtlSeconds,
    ],
  );

  return { token, sessionId: result.rows[0]!.id };
}

export async function revokeSession(sessionId: string, userId: string) {
  await query('DELETE FROM sessions WHERE id = $1 AND user_id = $2', [
    sessionId,
    userId,
  ]);
}
