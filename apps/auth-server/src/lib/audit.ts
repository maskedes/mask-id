import { query } from '../db.js';

export async function audit(
  event: string,
  metadata: Record<string, unknown> = {},
  userId?: string,
  ip?: string,
): Promise<void> {
  await query(
    `INSERT INTO audit_logs (user_id, event, metadata, ip)
     VALUES ($1, $2, $3, $4::inet)`,
    [userId ?? null, event, JSON.stringify(metadata), ip ?? null],
  ).catch((error) => console.error('[audit] failed to write log', error));
}
