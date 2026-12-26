import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config, SESSION_COOKIE } from '../config.js';
import { query } from '../db.js';
import { clearCookie, readCookie, setCookie } from '../lib/cookies.js';
import { badRequest } from '../lib/http.js';
import { createSession, requireSession } from '../lib/session.js';
import { consumeChallenge, rememberChallenge } from '../lib/webauthn.js';

/**
 * Passkeys (WebAuthn) with @simplewebauthn/server.
 *
 * Registration requires a signed-in session; authentication is usernameless
 * (discoverable credentials). Challenges are stored server-side, single-use,
 * and echoed through a short-lived HttpOnly cookie.
 *
 * The RP ID is the UI host (`localhost` in development). For apps on other
 * domains, register related origins or keep passkeys on this auth origin.
 */

const WEBAUTHN_COOKIE = 'maskid_webauthn';

type RegistrationResponseJSON = Parameters<typeof verifyRegistrationResponse>[0]['response'];
type AuthenticationResponseJSON = Parameters<typeof verifyAuthenticationResponse>[0]['response'];

const responseSchema = z.object({ response: z.unknown() });

function rpID(): string {
  return new URL(config.uiOrigin).hostname;
}

async function primaryEmail(userId: string): Promise<string | null> {
  const result = await query<{ value: string }>(
    `SELECT value FROM identities
      WHERE user_id = $1 AND type = 'email'
      ORDER BY verified_at DESC NULLS LAST, created_at LIMIT 1`,
    [userId],
  );
  return result.rows[0]?.value ?? null;
}

export async function registerPasskeyRoutes(app: FastifyInstance) {
  // --- Registration (add a passkey to the signed-in account) ---
  app.post('/api/passkeys/register/options', async (request, reply) => {
    const session = await requireSession(request);
    const existing = await query<{ id: string; transports: string[] | null }>(
      'SELECT id, transports FROM webauthn_credentials WHERE user_id = $1',
      [session.userId],
    );
    const email = (await primaryEmail(session.userId)) ?? session.user.display_name ?? 'M-ID user';

    const options = await generateRegistrationOptions({
      rpName: 'M-ID',
      rpID: rpID(),
      userID: new TextEncoder().encode(session.userId),
      userName: email,
      userDisplayName: session.user.display_name ?? email,
      attestationType: 'none',
      excludeCredentials: existing.rows.map((row) => ({
        id: row.id,
        transports: row.transports ?? undefined,
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    rememberChallenge(options.challenge);
    setCookie(reply, WEBAUTHN_COOKIE, options.challenge, { maxAge: 300 });
    return options;
  });

  app.post('/api/passkeys/register/verify', async (request, reply) => {
    const session = await requireSession(request);
    const input = responseSchema.parse(request.body);
    const expectedChallenge = readCookie(request.headers.cookie, WEBAUTHN_COOKIE);
    clearCookie(reply, WEBAUTHN_COOKIE);
    if (!consumeChallenge(expectedChallenge)) {
      throw badRequest('invalid_challenge', 'The passkey challenge expired. Try again.');
    }

    const verification = await verifyRegistrationResponse({
      response: input.response as RegistrationResponseJSON,
      expectedChallenge: expectedChallenge!,
      expectedOrigin: config.uiOrigin,
      expectedRPID: rpID(),
      requireUserVerification: false,
    }).catch(() => {
      throw badRequest('registration_failed', 'Could not verify this passkey.');
    });

    if (!verification.verified || !verification.registrationInfo) {
      throw badRequest('registration_failed', 'Could not verify this passkey.');
    }
    const { credential, credentialDeviceType, credentialBackedUp } =
      verification.registrationInfo;

    await query(
      `INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        credential.id,
        session.userId,
        Buffer.from(credential.publicKey),
        credential.counter,
        JSON.stringify(credential.transports ?? []),
      ],
    );

    return { ok: true, verified: true, deviceType: credentialDeviceType, backedUp: credentialBackedUp };
  });

  // --- Authentication (usernameless, discoverable credentials) ---
  app.post('/api/passkeys/authenticate/options', async (_request, reply) => {
    const options = await generateAuthenticationOptions({
      rpID: rpID(),
      userVerification: 'preferred',
    });
    rememberChallenge(options.challenge);
    setCookie(reply, WEBAUTHN_COOKIE, options.challenge, { maxAge: 300 });
    return options;
  });

  app.post('/api/passkeys/authenticate/verify', async (request, reply) => {
    const input = responseSchema.parse(request.body);
    const expectedChallenge = readCookie(request.headers.cookie, WEBAUTHN_COOKIE);
    if (!consumeChallenge(expectedChallenge)) {
      throw badRequest('invalid_challenge', 'The passkey challenge expired. Try again.');
    }

    const response = input.response as AuthenticationResponseJSON;
    const found = await query<{
      id: string;
      user_id: string;
      public_key: Buffer;
      counter: string;
      transports: string[] | null;
    }>(
      `SELECT w.id, w.user_id, w.public_key, w.counter, w.transports
         FROM webauthn_credentials w
         JOIN users u ON u.id = w.user_id
        WHERE w.id = $1 AND u.status = 'active'`,
      [response.id],
    );
    const row = found.rows[0];
    if (!row) throw badRequest('unknown_credential', 'That passkey is not registered.');

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: expectedChallenge!,
      expectedOrigin: config.uiOrigin,
      expectedRPID: rpID(),
      credential: {
        id: row.id,
        publicKey: Uint8Array.from(row.public_key),
        counter: Number(row.counter),
        transports: (row.transports ?? undefined) as never,
      },
      requireUserVerification: false,
    }).catch(() => {
      throw badRequest('authentication_failed', 'Could not verify this passkey.');
    });

    if (!verification.verified) {
      throw badRequest('authentication_failed', 'Could not verify this passkey.');
    }

    await query('UPDATE webauthn_credentials SET counter = $1 WHERE id = $2', [
      verification.authenticationInfo.newCounter,
      row.id,
    ]);
    const session = await createSession(request, row.user_id, ['webauthn']);
    setCookie(reply, SESSION_COOKIE, session.token);
    return { ok: true, userId: row.user_id, returnTo: '/account' };
  });
}
