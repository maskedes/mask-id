# Backend ↔ Dashboard UI connectivity test

Date: 2026-12-25
Tested by: automated HTTP checks against local and Altare-hosted instances.

## Verdict

| Instance | Backend API | Dashboard UI → backend | DB-backed routes |
| --- | --- | --- | --- |
| Local (this machine) | ✅ PASS | ✅ PASS (login + session work) | ✅ PASS |
| Altare hosted (`m-id-backend`) | ⚠️ PARTIAL | N/A — no UI hosted there | ❌ FAIL (503, Postgres down) |

Locally everything connects. On Altare the server process is up and serves
non-DB endpoints, but PostgreSQL never starts, so login/register/account
data routes fail.

## How the connection works

- UI: Next.js on `:3000` (`apps/auth-web`). It does **not** call the backend
  directly — `next.config.ts` rewrites proxy `/api/*`, `/oauth/*`,
  `/fedcm/*` and `/.well-known/*` to the backend (`AUTH_API_ORIGIN`,
  default `http://127.0.0.1:4000`).
- Backend: Fastify on `:4000` (`apps/auth-server`), Postgres via
  `DATABASE_URL`. Locally there is no Docker, so Postgres runs via
  `apps/auth-server/start-pg.mjs` (embedded-postgres) on port **5433**.

## Local test (PASS)

Setup used for this test:

```powershell
node apps/auth-server/start-pg.mjs        # embedded PG on 5433
$env:DATABASE_URL='postgres://postgres:maskid@127.0.0.1:5433/maskid'
npm run migrate; npm run seed             # migrations 001-016 applied, seeded
$env:AUTH_ISSUER='http://localhost:3000'; npm run dev   # server + web
```

Results:

| Check | Result |
| --- | --- |
| `GET http://127.0.0.1:4000/health` (direct backend) | ✅ 200 `{"ok":true}` |
| `GET http://localhost:3000/` (UI) | ✅ 200 |
| `GET http://localhost:3000/.well-known/openid-configuration` (via UI proxy) | ✅ 200, issuer `http://localhost:3000` |
| `GET http://localhost:3000/.well-known/jwks.json` (via UI proxy) | ✅ 200, EC P-256 ES256 key |
| `GET http://localhost:3000/api/account` (no session) | ✅ 401 (correctly rejected) |
| `POST http://localhost:3000/api/login` seeded admin `admin@m-id` (via UI proxy) | ✅ 200 `{"ok":true,...}` + session cookie |
| `GET http://localhost:3000/api/account` with that session | ✅ 200 profile JSON |

Conclusion: dashboard UI ↔ backend connection is fully working locally,
including authentication and session cookies through the Next.js proxy.

Seeded local admin: `admin@m-id` / `AdminPassword123!`
(also client `demo-confidential`, secret printed by `npm run seed`).

## Altare hosted test (PARTIAL FAIL)

Server: `m-id-backend` (Dallas, us-dal02), Running, Generic - TypeScript.
Public address: `http://us-dal02.altare.global:29390`
Console: https://console.altare.gg/server/d4f14207-0fe8-4ef4-8d35-85db24dcd96a

Startup command (from console → Startup):

```bash
export PORT=29390 AUTH_ISSUER=http://us-dal02.altare.global:29390 \
  UI_ORIGIN=http://us-dal02.altare.global:29390 \
  CORS_ORIGINS=http://us-dal02.altare.global:29390 \
  DATABASE_URL=postgres://postgres:maskid@127.0.0.1:5433/maskid
node start-pg.mjs; npx tsx src/migrations/run.ts; exec npx --yes tsx src/index.ts
```

Results:

| Check | Result |
| --- | --- |
| `GET /health` | ✅ 200 `{"ok":true}` |
| `GET /.well-known/openid-configuration` | ✅ 200, issuer is the Altare URL |
| `GET /.well-known/jwks.json` | ✅ 200, ES256 key present |
| `GET /api/pow/challenge` | ✅ 200 |
| `GET /api/account` (no session) | ✅ 401 (expected) |
| `POST /api/login` | ❌ **503** — `connect ECONNREFUSED 127.0.0.1:5433` |

### Root cause (from Altare console logs)

```
npm warn install-scripts ... @embedded-postgres/linux-x64@19.0.0-beta.20
  (postinstall: node scripts/hydrate-symlinks.js)   <- blocked
[pg] start reported: Missing symlink "native/lib/libecpg.so.6".
  The install script for @embedded-postgres/linux-x64 may not have run.
Error: connect ECONNREFUSED 127.0.0.1:5433        <- migrations also fail
```

Altare's `npm install` blocked install scripts, so the embedded Postgres
binaries were never hydrated. `start-pg.mjs` fails, migrations fail, and
every DB-backed route returns 503. Non-DB routes still work, which is why
the server looks "up".

Note: the half-initialized `pgdata/` cluster created by the failed start
should be deleted before retrying, or the fixed start may reuse a broken
cluster.

### Fix on Altare (pick one)

1. **Approve the install script** — in the startup command replace
   `npm install --no-audit --no-fund` with an install that allows scripts,
   e.g. build the image yourself, or add
   `"pnpm.onlyBuiltDependencies"` / npm `allow-scripts` config for
   `@embedded-postgres/linux-x64`, `argon2`, `esbuild`. Delete `pgdata/`
   and restart.
2. **Runtime rehydration (smallest code change)** — in `start-pg.mjs` pass
   `autoRehydrateSymlinks: true` to the `EmbeddedPostgres` constructor
   (the error message itself suggests this). Delete `pgdata/`, restart,
   then run migrations + seed once:
   `DATABASE_URL=postgres://postgres:maskid@127.0.0.1:5433/maskid npm run seed`
   so the admin/`demo-confidential` client exist on the hosted DB.
3. **Use a real Postgres** — point `DATABASE_URL` at Altare's managed/other
   database service instead of embedded-postgres; then `start-pg.mjs` is
   not needed in the startup command.

After the fix, re-test: `POST /api/login` on the Altare URL should return
200 with the seeded admin, and `GET /api/account` with the cookie 200.

### UI on Altare

Only the backend (`m-id-backend`) is hosted on Altare — there is no hosted
dashboard UI instance. To serve the UI from Altare too (or anywhere else),
deploy `apps/auth-web` with `AUTH_API_ORIGIN=http://us-dal02.altare.global:29390`
so its rewrites proxy to the hosted backend, and set
`NEXT_PUBLIC_AUTH_ISSUER` to that UI's own origin. Browser-side calls from
the HTTPS Altare console/hosted pages to the `http://` backend will be
blocked as mixed content, so the UI proxying through same-origin rewrites
(as it does locally) is the right pattern.

## Re-running the local test

```powershell
# 1) Postgres (embedded, port 5433) — data persists in apps/auth-server/pgdata
node apps/auth-server/start-pg.mjs
# 2) Fresh DB only:
$env:DATABASE_URL='postgres://postgres:maskid@127.0.0.1:5433/maskid'
npm run migrate; npm run seed
# 3) Run both (detached, so they survive):
$env:DATABASE_URL='postgres://postgres:maskid@127.0.0.1:5433/maskid'
$env:AUTH_ISSUER='http://localhost:3000'
Start-Process npm.cmd -ArgumentList 'run','dev','-w','@mask-id/server' -WindowStyle Hidden
Start-Process npm.cmd -ArgumentList 'run','dev','-w','@mask-id/web' -WindowStyle Hidden
# 4) Open http://localhost:3000 and sign in as admin@m-id / AdminPassword123!
```

Caveat found during testing: don't start the dev servers with the shell
tool's short timeouts — the processes get killed (SIGTERM) when the shell
call times out, making it look like the backend is down. Use detached
processes (`Start-Process`) as above.
