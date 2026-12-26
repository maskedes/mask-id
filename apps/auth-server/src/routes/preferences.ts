import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { mergeLwwMap, valuesOf, type LwwMap } from '../lib/crdt.js';
import { requireSession } from '../lib/session.js';

/**
 * CRDT preference sync. Devices push their local map and receive the merged
 * map, so offline edits from several devices converge without clobbering.
 */

const entrySchema = z.object({
  value: z.unknown(),
  ts: z.number().int().nonnegative(),
  device: z.string().min(1).max(100),
});
const syncSchema = z.object({
  updates: z.record(z.string().min(1).max(60), entrySchema).default({}),
});

/** Which CRDT fields map onto real preference columns, and how to coerce them. */
const knownFields: Array<{
  field: string;
  column: string;
  coerce: (value: unknown) => unknown;
}> = [
  { field: 'theme', column: 'theme', coerce: (v) => (v === 'dark' ? 'dark' : 'light') },
  { field: 'language', column: 'preferred_language', coerce: (v) => String(v).slice(0, 20) },
  { field: 'timeZone', column: 'preferred_time_zone', coerce: (v) => String(v).slice(0, 60) },
  { field: 'dateFormat', column: 'date_format', coerce: (v) => String(v).slice(0, 20) },
  { field: 'signInAlerts', column: 'sign_in_alerts', coerce: (v) => v === true },
  { field: 'compactDashboard', column: 'compact_dashboard', coerce: (v) => v === true },
];

export async function registerPreferenceSyncRoutes(app: FastifyInstance) {
  app.get('/api/account/preferences/sync', async (request) => {
    const session = await requireSession(request);
    const result = await query<{ preference_crdt: LwwMap }>(
      'SELECT preference_crdt FROM users WHERE id = $1',
      [session.userId],
    );
    const map = result.rows[0]?.preference_crdt ?? {};
    return { map, values: valuesOf(map) };
  });

  app.post('/api/account/preferences/sync', async (request) => {
    const session = await requireSession(request);
    const input = syncSchema.parse(request.body ?? {});

    return transaction(async (client) => {
      const current = await client.query<{ preference_crdt: LwwMap }>(
        'SELECT preference_crdt FROM users WHERE id = $1 FOR UPDATE',
        [session.userId],
      );
      const local = current.rows[0]?.preference_crdt ?? {};
      const { merged, changed } = mergeLwwMap(local, input.updates as LwwMap);

      await client.query('UPDATE users SET preference_crdt = $1::jsonb WHERE id = $2', [
        JSON.stringify(merged),
        session.userId,
      ]);

      const values = valuesOf(merged);
      for (const { field, column, coerce } of knownFields) {
        if (!changed.includes(field)) continue;
        await client.query(`UPDATE users SET ${column} = $1 WHERE id = $2`, [
          coerce(values[field]),
          session.userId,
        ]);
      }

      return { map: merged, values, changed };
    });
  });
}
