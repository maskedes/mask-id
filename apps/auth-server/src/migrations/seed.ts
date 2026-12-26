import argon2 from 'argon2';
import { config } from '../config.js';
import { query, pool } from '../db.js';
import { hashToken } from '../lib/crypto.js';

const clients = [
  {
    id: 'homestore',
    name: 'HomeStore UG',
    redirect_uris: ['http://localhost:3001/callback'],
    scopes: ['openid', 'profile', 'email', 'offline_access'],
  },
  {
    id: 'nusicplayer',
    name: 'NusicPlayer',
    redirect_uris: ['http://localhost:3002/callback'],
    scopes: ['openid', 'profile', 'email', 'offline_access'],
  },
  {
    id: 'envoy',
    name: 'Envoy',
    redirect_uris: ['http://localhost:3003/callback'],
    scopes: ['openid', 'profile', 'email', 'offline_access'],
  },
];

async function main() {
  for (const client of clients) {
    await query(
      `INSERT INTO oauth_clients
       (id, name, redirect_uris, scopes, is_public, first_party, status, app_type)
       VALUES ($1, $2, $3, $4, true, true, 'active', 'spa')
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         redirect_uris = EXCLUDED.redirect_uris,
         scopes = EXCLUDED.scopes,
         first_party = true,
         status = 'active'`,
      [client.id, client.name, client.redirect_uris, client.scopes],
    );
    console.log(`[seed] client ${client.id}`);
  }

  // Demo confidential client: print the secret once. Store only its hash.
  const demoSecret = 'demo-client-secret-change-me';
  await query(
    `INSERT INTO oauth_clients
       (id, name, client_secret_hash, redirect_uris, scopes, is_public,
        first_party, status, app_type, token_endpoint_auth_method)
     VALUES ('demo-confidential', 'Demo Confidential Client', $1,
             ARRAY['http://localhost:3004/callback'],
             ARRAY['openid', 'profile', 'email', 'offline_access'], false,
             true, 'active', 'confidential', 'client_secret_basic')
     ON CONFLICT (id) DO UPDATE SET
       client_secret_hash = EXCLUDED.client_secret_hash,
       first_party = true,
       status = 'active'`,
    [hashToken(demoSecret)],
  );
  await query(
    `INSERT INTO client_secrets (client_id, key_id, secret_hash)
     VALUES ('demo-confidential', 'demo-key', $1)
     ON CONFLICT (key_id) DO NOTHING`,
    [hashToken(demoSecret)],
  );
  console.log(`[seed] demo-confidential secret: ${demoSecret}`);

  // Demo platform administrator. Change this password immediately.
  const adminEmail = `admin@${config.midDomain}`;
  const adminPassword = 'AdminPassword123!';
  const existingAdmin = await query<{ user_id: string }>(
    "SELECT user_id FROM identities WHERE type = 'email' AND value = $1",
    [adminEmail],
  );
  let adminId = existingAdmin.rows[0]?.user_id;
  if (!adminId) {
    const admin = await query<{ id: string }>(
      `INSERT INTO users (display_name, email_verified_at) VALUES ('M-ID Admin', now())
        RETURNING id`,
    );
    adminId = admin.rows[0]!.id;
    await query(
      `INSERT INTO identities (user_id, type, value, verified_at)
       VALUES ($1, 'email', $2, now())`,
      [adminId, adminEmail],
    );
  }
  // Keep the previous local admin address working after the domain change.
  await query(
    `INSERT INTO identities (user_id, type, value, verified_at)
     VALUES ($1, 'email', 'admin@maskid.local', now())
     ON CONFLICT (type, value) DO NOTHING`,
    [adminId],
  );
  await query(
    `INSERT INTO credentials (user_id, password_hash) VALUES ($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
    [adminId, await argon2.hash(adminPassword, { type: argon2.argon2id })],
  );
  await query(
    `INSERT INTO platform_admins (user_id, role) VALUES ($1, 'superadmin')
      ON CONFLICT (user_id) DO NOTHING`,
    [adminId],
  );
  console.log(`[seed] admin login: ${adminEmail} / ${adminPassword}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
