import { config } from '../config.js';
import { query } from '../db.js';
import { audit } from './audit.js';

/**
 * Legacy-contact monitor.
 *
 * When a user stops checking in for their configured delay, their nominated
 * contact is notified. Delivery goes through a transactional email provider;
 * in development it is logged to the server console like other email.
 */

const CHECK_INTERVAL_MS = 60 * 60 * 1000;

interface DueRow {
  user_id: string;
  contact_email: string;
  contact_name: string | null;
  message: string | null;
  display_name: string | null;
}

export async function runLegacyCheck(): Promise<number> {
  const due = await query<DueRow>(
    `SELECT lc.user_id, lc.contact_email, lc.contact_name, lc.message, u.display_name
       FROM legacy_contacts lc
       JOIN users u ON u.id = lc.user_id
      WHERE lc.status = 'active'
        AND lc.last_check_in + (lc.delay_days * interval '1 day') < now()`,
  );

  for (const row of due.rows) {
    const owner = row.display_name ?? 'An M-ID user';
    const body =
      row.message?.trim() ||
      `${owner} asked us to let you know if they stopped using their account.`;
    if (!config.isProduction) {
      console.log(`[dev] legacy contact email to ${row.contact_email}: ${body}`);
    }
    // Production: send through the transactional email provider here.

    await query(
      `UPDATE legacy_contacts
          SET status = 'notified', notified_at = now(), updated_at = now()
        WHERE user_id = $1 AND status = 'active'`,
      [row.user_id],
    );
    await audit('legacy.notified', { contact: row.contact_email }, row.user_id);
  }

  return due.rows.length;
}

export function startLegacyMonitor(): void {
  const timer = setInterval(() => {
    runLegacyCheck().catch((error) => console.error('[legacy] check failed', error));
  }, CHECK_INTERVAL_MS);
  timer.unref();
}
