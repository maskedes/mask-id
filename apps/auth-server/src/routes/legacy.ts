import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db.js';
import { audit } from '../lib/audit.js';
import { badRequest } from '../lib/http.js';
import { requireSession } from '../lib/session.js';

/**
 * Legacy contact settings. The contact is only notified after the delay; no
 * account access is transferred automatically.
 */

const legacySchema = z.object({
  contactEmail: z.string().trim().email().max(254),
  contactName: z.string().trim().max(120).optional(),
  message: z.string().trim().max(2000).optional(),
  delayDays: z.number().int().min(30).max(365).default(90),
});

interface LegacyRow {
  contact_email: string;
  contact_name: string | null;
  message: string | null;
  delay_days: number;
  status: string;
  last_check_in: Date;
  notified_at: Date | null;
}

function present(row: LegacyRow | undefined, contactEmail: string | null) {
  if (!row) {
    return { configured: false, contactEmail, legacy: null };
  }
  const dueAt = row.last_check_in.getTime() + row.delay_days * 86_400_000;
  return {
    configured: true,
    contactEmail,
    legacy: {
      contactEmail: row.contact_email,
      contactName: row.contact_name,
      message: row.message,
      delayDays: row.delay_days,
      status: row.status,
      lastCheckIn: row.last_check_in,
      notifiedAt: row.notified_at,
      daysUntilNotification: Math.max(0, Math.ceil((dueAt - Date.now()) / 86_400_000)),
    },
  };
}

export async function registerLegacyRoutes(app: FastifyInstance) {
  app.get('/api/account/legacy', async (request) => {
    const session = await requireSession(request);
    const result = await query<LegacyRow>(
      `SELECT contact_email, contact_name, message, delay_days, status, last_check_in, notified_at
         FROM legacy_contacts WHERE user_id = $1`,
      [session.userId],
    );
    const email = await query<{ value: string }>(
      `SELECT value FROM identities WHERE user_id = $1 AND type = 'email'
        ORDER BY created_at LIMIT 1`,
      [session.userId],
    );
    return present(result.rows[0], email.rows[0]?.value ?? null);
  });

  app.put('/api/account/legacy', async (request) => {
    const session = await requireSession(request);
    const input = legacySchema.parse(request.body);
    if (input.contactEmail.toLowerCase() === (session.user.display_name ?? '').toLowerCase()) {
      throw badRequest('invalid_contact', 'Choose a different contact');
    }
    await query(
      `INSERT INTO legacy_contacts
         (user_id, contact_email, contact_name, message, delay_days, status, last_check_in)
       VALUES ($1, $2, $3, $4, $5, 'active', now())
       ON CONFLICT (user_id) DO UPDATE SET
         contact_email = EXCLUDED.contact_email,
         contact_name = EXCLUDED.contact_name,
         message = EXCLUDED.message,
         delay_days = EXCLUDED.delay_days,
         status = 'active',
         last_check_in = now(),
         notified_at = NULL,
         updated_at = now()`,
      [
        session.userId,
        input.contactEmail,
        input.contactName ?? null,
        input.message ?? null,
        input.delayDays,
      ],
    );
    await audit('legacy.updated', { delayDays: input.delayDays }, session.userId, request.ip);
    return { ok: true };
  });

  app.delete('/api/account/legacy', async (request) => {
    const session = await requireSession(request);
    await query('DELETE FROM legacy_contacts WHERE user_id = $1', [session.userId]);
    await audit('legacy.removed', {}, session.userId, request.ip);
    return { ok: true };
  });

  // "I'm still here": resets the countdown.
  app.post('/api/account/legacy/check-in', async (request) => {
    const session = await requireSession(request);
    const result = await query(
      `UPDATE legacy_contacts
          SET last_check_in = now(), status = 'active', notified_at = NULL, updated_at = now()
        WHERE user_id = $1`,
      [session.userId],
    );
    if (!result.rowCount) throw badRequest('not_configured', 'Set a legacy contact first');
    await audit('legacy.check_in', {}, session.userId, request.ip);
    return { ok: true, checkedInAt: new Date().toISOString() };
  });
}
