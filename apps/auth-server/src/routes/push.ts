import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db.js';
import { requireSession } from '../lib/session.js';
import { sendPushToUser, vapidPublicKey } from '../lib/web-push.js';

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
});

const endpointSchema = z.object({ endpoint: z.string().url().max(2000) });

export async function registerPushRoutes(app: FastifyInstance) {
  app.get('/api/push/public-key', async (request) => {
    await requireSession(request);
    return { publicKey: await vapidPublicKey() };
  });

  app.post('/api/push/subscribe', async (request) => {
    const session = await requireSession(request);
    const input = subscribeSchema.parse(request.body);
    const userAgent =
      typeof request.headers['user-agent'] === 'string'
        ? request.headers['user-agent'].slice(0, 300)
        : null;
    await query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         user_agent = EXCLUDED.user_agent`,
      [session.userId, input.endpoint, input.keys.p256dh, input.keys.auth, userAgent],
    );
    return { ok: true };
  });

  app.delete('/api/push/subscribe', async (request) => {
    const session = await requireSession(request);
    const input = endpointSchema.parse(request.body ?? {});
    await query(
      'DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2',
      [session.userId, input.endpoint],
    );
    return { ok: true };
  });

  // Sends one notification to this account's devices so the setup can be tested.
  app.post('/api/push/test', async (request) => {
    const session = await requireSession(request);
    return sendPushToUser(session.userId, {
      title: 'M-ID',
      body: 'Push notifications are working.',
      url: '/account',
    });
  });
}
