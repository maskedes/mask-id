// Starts an embedded PostgreSQL server for single-container deployments
// (e.g. Altare) where no external database is available.
//
// Data lives in ./pgdata inside the container volume, so it survives restarts
// as long as the volume exists. The postgres process daemonizes; this script
// exits once the database accepts connections.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(root, 'pgdata');
const user = process.env.PGUSER ?? 'postgres';
const password = process.env.PGPASSWORD ?? 'maskid';
const port = Number.parseInt(process.env.PGPORT ?? '5433', 10);
const database = process.env.PGDATABASE ?? 'maskid';

function canConnect(attempts = 30) {
  return new Promise((resolvePromise, reject) => {
    let left = attempts;
    const tryOnce = () => {
      const socket = createConnection({ host: '127.0.0.1', port });
      socket.once('connect', () => {
        socket.end();
        resolvePromise(true);
      });
      socket.once('error', () => {
        socket.destroy();
        left -= 1;
        if (left <= 0) reject(new Error('embedded postgres did not start in time'));
        else setTimeout(tryOnce, 500);
      });
    };
    tryOnce();
  });
}

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user,
  password,
  port,
  persistent: true,
  // Altare's `npm install` blocks package install scripts, so the
  // @embedded-postgres/linux-x64 postinstall (hydrate-symlinks) never runs
  // and postgres fails to start with:
  //   Missing symlink "native/lib/libecpg.so.6"
  // Recreate the symlinks at runtime instead of relying on postinstall.
  autoRehydrateSymlinks: true,
});

try {
  if (!existsSync(dataDir)) {
    console.log('[pg] initializing new cluster in', dataDir);
    await pg.initialise();
  }
  await pg.start();
  console.log('[pg] started on port', port);
} catch (error) {
  // Already running (e.g. restart while daemon survived) is fine.
  console.warn('[pg] start reported:', error instanceof Error ? error.message : error);
}

await canConnect().catch(() => undefined);

try {
  await pg.createDatabase(database);
  console.log('[pg] database ready:', database);
} catch {
  console.log('[pg] database already exists:', database);
}

// Exit explicitly: the spawned postgres process keeps this node's event
// loop alive via its stdio pipes, so without this the startup command
// (`node start-pg.mjs; npx tsx migrations; exec ...`) hangs forever after
// a successful start and never launches migrations or the app.
// Postgres is daemonized by pg_ctl and keeps running after we exit.
process.exit(0);
