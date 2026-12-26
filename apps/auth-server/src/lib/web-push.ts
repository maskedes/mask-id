import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { query } from '../db.js';

/**
 * Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm payloads (RFC 8291),
 * implemented on Node's built-in crypto so no extra package is required.
 *
 * VAPID keys are generated once and stored in keys/vapid.json (git-ignored,
 * like the signing key). Production should inject them from a secret manager.
 */

interface VapidKeys {
  /** Uncompressed P-256 public point, base64url (the applicationServerKey). */
  publicKey: string;
  privateKey: string;
  publicJwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string; d: string };
}

export interface PushSubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
}

let cached: VapidKeys | undefined;

function b64url(value: Buffer | Uint8Array): string {
  return Buffer.from(value).toString('base64url');
}

function fromB64url(value: string): Buffer {
  return Buffer.from(value, 'base64url');
}

async function loadOrCreateVapid(): Promise<VapidKeys> {
  if (cached) return cached;
  const dir = resolve(process.cwd(), 'keys');
  const path = resolve(dir, 'vapid.json');
  try {
    cached = JSON.parse(await readFile(path, 'utf8')) as VapidKeys;
    return cached;
  } catch {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const publicKey = b64url(ecdh.getPublicKey());
    const privateKey = b64url(ecdh.getPrivateKey());
    const x = b64url(ecdh.getPublicKey().subarray(1, 33));
    const y = b64url(ecdh.getPublicKey().subarray(33, 65));
    cached = {
      publicKey,
      privateKey,
      publicJwk: { kty: 'EC', crv: 'P-256', x, y, d: privateKey },
    };
    await mkdir(dir, { recursive: true });
    await writeFile(path, JSON.stringify(cached), { mode: 0o600 });
    console.warn(`[push] generated development VAPID keys at ${path}`);
    return cached;
  }
}

export async function vapidPublicKey(): Promise<string> {
  return (await loadOrCreateVapid()).publicKey;
}

const VAPID_SUBJECT = process.env.VAPID_SUBJECT ?? 'mailto:security@m-id.dev';
const VAPID_TTL_SECONDS = 12 * 60 * 60;

function vapidAuthorization(audience: string, keys: VapidKeys): string {
  const header = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64url(
    Buffer.from(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + VAPID_TTL_SECONDS,
        sub: VAPID_SUBJECT,
      }),
    ),
  );
  const signingInput = `${header}.${payload}`;
  const key = createPrivateKey({ key: keys.publicJwk, format: 'jwk' });
  const signature = sign('sha256', Buffer.from(signingInput), {
    key,
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${signingInput}.${b64url(signature)}, k=${keys.publicKey}`;
}

/** RFC 8291 aes128gcm encryption of one push message. */
export function encryptPushPayload(
  subscription: Pick<PushSubscriptionRow, 'p256dh' | 'auth'>,
  payload: Buffer,
): Buffer {
  const receiverPublic = fromB64url(subscription.p256dh);
  const authSecret = fromB64url(subscription.auth);

  const sender = createECDH('prime256v1');
  sender.generateKeys();
  const senderPublic = sender.getPublicKey();
  const sharedSecret = sender.computeSecret(receiverPublic);

  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0'),
    receiverPublic,
    senderPublic,
  ]);
  const ikm = Buffer.from(hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));

  const salt = randomBytes(16);
  const cek = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final(), cipher.getAuthTag()]);

  // aes128gcm record header: salt(16) | rs(4) | idlen(1) | keyid(sender public)
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096, 0);
  return Buffer.concat([
    salt,
    recordSize,
    Buffer.from([senderPublic.length]),
    senderPublic,
    ciphertext,
  ]);
}

export async function sendWebPush(
  subscription: PushSubscriptionRow,
  payload: PushPayload,
): Promise<void> {
  const keys = await loadOrCreateVapid();
  const endpoint = new URL(subscription.endpoint);
  const body = encryptPushPayload(subscription, Buffer.from(JSON.stringify(payload)));

  const response = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      TTL: '3600',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      Authorization: vapidAuthorization(endpoint.origin, keys),
    },
    body,
  });

  if (!response.ok) {
    const error = new Error(`Push service returned ${response.status}`) as Error & {
      status?: number;
    };
    error.status = response.status;
    throw error;
  }
  await query('UPDATE push_subscriptions SET last_used_at = now() WHERE endpoint = $1', [
    subscription.endpoint,
  ]).catch(() => undefined);
}

/** Send to every subscription of a user, pruning endpoints the push service dropped. */
export async function sendPushToUser(
  userId: string,
  payload: PushPayload,
): Promise<{ sent: number; failed: number }> {
  const result = await query<PushSubscriptionRow & { id: string }>(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1',
    [userId],
  );
  let sent = 0;
  let failed = 0;
  for (const row of result.rows) {
    try {
      await sendWebPush(row, payload);
      sent += 1;
    } catch (error) {
      failed += 1;
      const status = (error as { status?: number }).status;
      if (status === 404 || status === 410) {
        await query('DELETE FROM push_subscriptions WHERE id = $1', [row.id]).catch(
          () => undefined,
        );
      }
    }
  }
  return { sent, failed };
}
