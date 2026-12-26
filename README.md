# M-ID — identity platform scaffold

One account for HomeStore UG, NusicPlayer, Envoy (and anything else you add).

```text
                    M-ID
                Identity Platform
                        |
       +----------------+----------------+
       |                |                |
   User Portal     Developer Portal   Admin Portal
       |                |                |
       +----------------+----------------+
                        |
                Identity Server
                        |
           OAuth 2.0 + OpenID Connect
                        |
          +-------------+-------------+
          |             |             |
       HomeStore     NusicPlayer     External Apps
          |             |             |
          +-------------+-------------+
                        |
                  PostgreSQL
```

**Direction: a public + private identity provider.** M-ID serves both
first-party applications and external developers who register their own OAuth
clients. Trust is split:

| Client kind | Owner | Consent | Example |
| --- | --- | --- | --- |
| First-party | Internal tenant (`first_party = true`) | Skipped | HomeStore, NusicPlayer, Envoy |
| Third-party | External developer tenant | Explicit consent required | Any registered developer app |

External developers get their own tenant, invite members, register apps,
rotate secrets and activate them from `/developer`. Privileged scopes such as
`offline_access` stay locked until platform verification/review.

The authorization server is an independent Node service; the UI is Next.js on
`localhost:3000`. In development, Next proxies `/api`, `/oauth` and
`/.well-known` to the Node service so both appear to be on one origin — this
keeps cookies simple and mirrors a production setup where the browser talks to
a single auth origin.

## Feature coverage

| Sector | Features | Status |
| --- | --- | --- |
| Identity | Registration, login, profiles | Implemented (email/password, phone OTP, PATCH profile) |
| Security | MFA, passkeys, device sessions | TOTP + recovery codes + sessions done; WebAuthn stubs |
| SSO | Single sign-on across applications | Implemented (server-side sessions + first-party skip consent) |
| OAuth | Authorization and token endpoints | Implemented (code + PKCE, refresh rotation, revoke, introspect) |
| OIDC | ID tokens, userinfo, discovery | Implemented (ES256, JWKS `kid`, discovery, UserInfo) |
| Developer | App registration, client IDs, secrets | Implemented (tenants, members, clients, secret rotation) |
| Dashboard | Connected applications, permissions | Implemented (account, developer, admin portals) |
| Admin | Users, applications, audit logs | Implemented (verify, suspend, limits, audit) |
| SDKs | JavaScript, React, React Native | Implemented in `packages/` |
| API | Authentication and account management | Implemented (see endpoint list below) |

### UI experience

- Edge-to-edge desktop splits: main content takes three quarters, the colored
  M-ID panel takes one quarter, with card borders/shadows removed.
- New-user onboarding at `/onboarding`: first name, second name, and an optional
  real birth name entered exactly as printed on an ID document, passport, or
  other government-issued document, then a locale-aware calendar date of birth.
  Any real date from one day ago back to year 0001 is accepted, with readable
  errors for impossible or future dates. "Skip for now" stays at the top on wide
  screens, followed by security setup and app connection. Registration creates
  the M-ID account first and sends new users to these steps before their `return_to`.
- The `Account` nav item opens `/account`, titled "M-ID Management". Its sections
  open separate screens: `/account/profile`, `/account/preferences`,
  `/account/security`, `/account/privacy`, and `/account/space` (Account Space).
- Preferences at `/account/preferences` are stored on the M-ID account, apply in
  real time across the app, and follow the user across devices. Language, time
  zone, date format and sign-in alerts are included in `GET /api/account`, and
  changes are saved with `PATCH /api/account` using a `preferences` object.
- The top bar shows "Sign in" until an M-ID session is active. Once signed in it
  shows the account avatar, using the profile photo set under `/account/profile`
  or a name placeholder when no photo has been chosen.
- The supplied M-ID logo is used in the top bar and as the site favicon/apple
  touch icon (`app/icon.png`, `public/favicon.ico`, and `public/m-id-logo.png`).
- Google-style "Choose an account / Allow" sheet on the landing page, plus
  `MaskIdSignInSheet` for React Native apps.
- Full-screen create-account page at `/register` with email + password and a background SHA-256 hash check:
  only the first five hash characters are sent to the HIBP k-anonymity endpoint,
  and weak/breached passwords are blocked before registration.

## What is implemented

- Email + password registration with Argon2id (and email verification tokens)
- Phone identity + OTP verification endpoints (wire an SMS provider in `accounts.ts`)
- Password login with rate limiting, server-side sessions, session revocation
- OIDC discovery, JWKS with stable `kid`, RS/ES-style signed ID tokens (ES256)
- OAuth 2.0 Authorization Code + PKCE (S256), consent screen, redirect allowlist
- Refresh-token rotation with family-wide revocation on reuse detection
- Opaque access tokens (hashed at rest) + UserInfo endpoint
- Project PHOENIX / MIRP 1.0: cryptographic identity reconstruction with a from-scratch restoration phrase; the browser generates an ES256 keypair, wraps the private key with a key derived from the phrase, and the server stores only the public key plus the wrapped blob
- TOTP second factor with recovery codes, plus passkeys extension points
- Account dashboard: identities, sessions, connected apps, consent revocation, recovery-account management
- Developer tenants/members, app registration, secret rotation, per-client limits
- Audit log table and helper

## Quickstart

Requires Node 20+, Docker (for Postgres/Redis), and npm.

```bash
cp .env.example .env
docker compose up -d
npm install
npm run migrate
npm run seed
npm run dev
```

### Previewing the dashboards without PostgreSQL

If you just want to see the UI, create `apps/auth-web/.env.local` with:

```bash
NEXT_PUBLIC_DEMO_MODE=true
```

Then run `npm run dev:web` (or `npm run dev` and ignore the server). The dashboards
render with sample data when the API is unavailable. Sign-in, registration and
onboarding always call the real M-ID server so the welcome screen shows the
display name you actually saved. **Never enable demo mode in production.**

Open <http://localhost:3000>. The OIDC discovery document is at
<http://localhost:3000/.well-known/openid-configuration>.

Both development and production scripts bind to `0.0.0.0`, so the UI is reachable
on port `3000` and the API on port `4000` through every network interface on the
host (including its LAN address). Allow those ports in the host firewall if you
need access from another device.

`npm run seed` prints the `demo-confidential` client secret once and creates a
demo platform administrator (`admin@maskid.local` / `AdminPassword123!`). Store
only client secret hashes (the seed does this), and change the admin password
before exposing the service.

### Verifying an email in development

Registration writes a verification link to the **server console** because no
SMTP provider is configured. Open that link to set `email_verified`.

## Repository layout

```
apps/auth-server/          Node/Fastify authorization server
  src/migrations/          SQL schema, migration runner, demo client seed
  src/lib/                 crypto, keys, cookies, sessions, tokens, consent
  src/routes/              accounts, oauth, passkeys (stubs)
apps/auth-web/             Next.js UI (login, register, consent, account)
```

## Endpoints

OAuth / OIDC:

- `/oauth/authorize` — Authorization Code + PKCE (redirects to login/consent)
- `/oauth/token` — code exchange and refresh-token rotation
- `/oauth/userinfo` — Bearer token → profile claims
- `/oauth/revoke` — revoke an access or refresh token
- `/oauth/introspect` — RFC 7662 token introspection (authenticated client)
- `/oauth/end_session` — logout and optional post-logout redirect
- `/.well-known/openid-configuration`
- `/.well-known/jwks.json`

Account API (cookie-authenticated unless noted):

- `/api/register`, `/api/register/phone`, `/api/verify-email`, `/api/verify-phone`
- `/api/login`, `/api/logout`
- `/api/mirp/status`, `/api/mirp/enroll`, `/api/mirp/policy` (DELETE) — reconstruction policy
- `/api/mirp/challenge` (public), `/api/mirp/proof` (public), `/api/mirp/rotate` — MIRP 1.0 steps 02–04
- `/api/account/password` — set a new password after MIRP restoration
- `/api/account` (alias: `/api/me`) — GET profile/identities, PATCH display name/picture
- `/api/connected-apps` (aliases: `/api/connections`) — list/revoke consents
- `/api/security` — factors, sessions, connected-app count, recent security events
- `/api/security/location-history` — GET settings + last 10 check-ins, PATCH opt-in, POST coarse check-in, DELETE `/:id`
- `/api/sessions` — legacy session list/revoke endpoints
- `/api/mfa/*` — TOTP enrollment, enable, challenge verification
- `/api/passkeys/*` — WebAuthn extension points
- `/api/consent`, `/api/consent-info`

### Project PHOENIX / MIRP 1.0

`GET /restore` implements the five-step *MASK Identity Reconstruction Protocol*:

1. **Identity Declaration** — the user supplies an email or M-ID.
2. **Ownership Reconstruction** — the server creates a one-time, expiring challenge and returns only the wrapped key material.
3. **Proof Generation** — the browser unwraps the private key with the user's restoration phrase and signs the challenge. The phrase and private key never leave the browser.
4. **Protocol Evaluation** — the server verifies the ES256 signature, challenge validity, single-use state and policy version.
5. **Identity Restoration** — M-ID creates a fresh session and invalidates previous sessions, tokens and the old password.

Enrollment happens at `/account` while the user still has access. In addition to the restoration phrase, three optional recovery factors can be enrolled:

- **10-letter secret password** — a separate private secret used only after an account is lost.
- **Real face scan** — the browser opens the device camera, uses the Shape Detection API when available to locate the face, and derives a normalised difference hash of the face crop. No photo or video is stored or transmitted; production deployments should prefer platform biometrics/WebAuthn for stronger guarantees.
- **Remembered locations** — up to 10 recent locations from browser location history can be selected. Only salted hashes are stored; precise coordinates are never sent to M-ID.
- **Automatic recovery check-ins** — opt-in from `/account`. Apps that use the M-ID SDK send one coarse location cell (`geo:lat:lon`, rounded to two decimals) when M-ID auth starts or refreshes. M-ID stores at most 10 cells server-side and folds them into the MIRP location factor using the policy salt. Silent background tracking is not possible in web browsers; the app still needs normal location permission, and the user can disable check-ins at any time.

During step 03 the browser hashes presented factors with the salt returned by the challenge, and the server compares them in constant time before accepting the proof. If every secret, device and independent ownership proof is lost, no protocol can safely establish ownership; MIRP deliberately requires advance enrollment.

Developer platform:

- `POST /api/tenants`, `GET /api/tenants`, `GET /api/tenants/:id`
- `POST /api/tenants/:id/clients`, `GET /api/tenants/:id/clients`
- `GET|PATCH|DELETE /api/clients/:id` — management view (requires tenant membership)
- `POST /api/clients/:id/secrets/rotate` — returns the new secret once

Admin portal (requires `platform_admins` row):

- `GET /api/admin/summary`, `GET /api/admin/audit`
- `GET /api/admin/clients`, `POST /api/admin/clients/:id/verify`
- `POST /api/admin/clients/:id/status`, `PATCH /api/admin/clients/:id/limits`
- `GET /api/admin/tenants`, `POST /api/admin/tenants/:id/status`
- `GET /api/admin/users`, `POST /api/admin/users/:id/status`

## Client registration

`oauth_clients` holds relying parties. Add one with SQL or extend `seed.ts`:

```sql
INSERT INTO oauth_clients (id, name, redirect_uris, scopes, is_public)
VALUES ('my-app', 'My App', ARRAY['https://app.example.com/callback'],
        ARRAY['openid','profile','email','offline_access'], true);
```

Public clients must use Authorization Code + PKCE. Confidential clients may
authenticate with `client_secret_basic` or `client_secret_post`; secrets are
stored as SHA-256 hashes.

## Typical flow

1. App redirects the user to `/oauth/authorize?client_id=...&redirect_uri=...&
   response_type=code&scope=openid profile email offline_access&state=...&
   nonce=...&code_challenge=...&code_challenge_method=S256`.
2. Server redirects to the M-ID login page when there is no session, then
   to the consent page for a new client/scope combination.
3. Server redirects back with `?code=...&state=...`.
4. App posts to `/oauth/token` with `grant_type=authorization_code`, `code`,
   `redirect_uri`, `code_verifier` and its client authentication.
5. App validates the ID token (`iss`, `aud`, `exp`, `nonce`, signature against
   JWKS) before trusting it. `/oauth/userinfo` returns the profile claims.

## Before production

- **Keys:** inject a PKCS#8 private key via `SIGNING_PRIVATE_KEY_PEM` from a KMS;
  never commit `keys/private.pem`. Add key rotation (two JWKS keys + `kid`).
- **Cookie domain:** set `COOKIE_DOMAIN=.example.com` and `COOKIE_SECURE=true`
  if the UI and API are on different subdomains of the same registrable domain.
  If they are on unrelated domains, third-party cookie blocking breaks SSO —
  keep them on one auth origin or use top-level redirects.
- **Rate limits:** the scaffold uses an in-memory limiter. Replace it with Redis
  (`INCR` + `EXPIRE`) and add per-account lockout/backoff.
- **Email/SMS:** connect a transactional email provider and an SMS provider;
  replace the dev `console.log` calls. Add breach-password checks (HIBP
  k-anonymity) and stronger OTP attempt limits.
- **Phone OTP:** SHA-256 of a 6-digit code is brute-forceable from a DB leak —
  switch to an HMAC with a server-side secret or a provider-held verification.
- **Passkeys:** finish `src/routes/passkeys.ts` with `@simplewebauthn/server`,
  short-lived challenge storage, and RP ID/related-origin configuration.
- **Public platform trust:** external apps start as `draft`. Add domain
  ownership verification, terms/privacy URL checks, a review queue before
  activation, and manual approval for `offline_access`/privileged scopes.
  Self-service activation in this scaffold is for local development only.
- **Multi-tenant isolation:** every developer route checks `tenant_members`;
  add invitations, role changes, and member removal before launch.
- **Hardening:** add CSRF protection for cookie-authenticated POST endpoints,
  audit-log alerting, GDPR export/delete flows, and a `private_key_jwt` option
  for confidential clients.
- **Hosting:** run the Node server as a long-lived container (not serverless
  cold starts); put Postgres and Redis on managed, private networking.

## SDKs

| Package | Use |
| --- | --- |
| `@mask-id/sdk-js` | Framework-agnostic TypeScript/JavaScript (Authorization Code + PKCE, discovery, tokens, UserInfo) |
| `@mask-id/sdk-react` | `MaskIdProvider`, `useMaskId`, `useUser`, `RequireAuth`, `SignInButton` |
| `@mask-id/sdk-react-native` | Keychain-backed tokens, deep-link callbacks via `Linking`, `MaskIdSignInSheet` |

```ts
import { MaskIdClient } from '@mask-id/sdk-js';

const maskId = new MaskIdClient({
  issuer: 'http://localhost:3000',
  clientId: 'homestore',
  redirectUri: 'http://localhost:3001/callback',
  // Optional, user-controlled from /account. M-ID checks the opt-in before any
  // location permission is requested; only a rounded cell is sent.
  recoveryLocation: { enabled: true, intervalMs: 5 * 60 * 1000 },
});
await maskId.init();
await maskId.signIn();
// callback page:
await maskId.handleCallback();
const profile = await maskId.getUserInfo();
```

For Android/iOS, present the Google-style consent sheet before redirecting:

```tsx
import { MaskIdSignInSheet } from '@mask-id/sdk-react-native';

<MaskIdSignInSheet
  visible={sheetVisible}
  appName="NusicPlayer"
  onCancel={() => setSheetVisible(false)}
  onAllow={() => {
    setSheetVisible(false);
    void maskId.signIn();
  }}
/>
```

Build all SDKs with `npm run build:sdks`.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start API (`:4000`) and UI (`:3000`) together |
| `npm run migrate` | Apply SQL migrations |
| `npm run seed` | Insert the three demo apps + demo confidential client |
| `npm run build` | Type-check/compile both workspaces |
