import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JWK } from 'jose';
import { z } from 'zod';
import { config } from '../config.js';
import { query } from '../db.js';
import { hashToken, randomToken } from '../lib/crypto.js';
import { badRequest, notFound, unauthorized } from '../lib/http.js';
import { verifyRequestSignature } from '../lib/http-message-signatures.js';
import { requireSession } from '../lib/session.js';

/**
 * GNAP (RFC 9635) grant negotiation, mounted under /api/gnap so it rides the
 * existing same-origin proxy in development.
 *
 * Flow:
 *   1. POST /api/gnap            client requests a grant
 *   2. POST /api/gnap/interact/:id  signed-in user approves in the browser
 *   3. POST /api/gnap/continue/:id  client exchanges the continue token for a token
 *   4. GET|DELETE /api/gnap/token/:id  token management
 */

const accessItemSchema = z.object({
  type: z.string().min(1).max(100),
  actions: z.array(z.string().max(60)).max(20).optional(),
  locations: z.array(z.string().url().max(500)).max(20).optional(),
  label: z.string().max(60).optional(),
  identifier: z.string().max(100).optional(),
});

const grantRequestSchema = z.object({
  access_token: z
    .object({
      access: z.array(accessItemSchema).min(1).max(10),
      label: z.string().max(60).optional(),
    })
    .optional(),
  client: z
    .object({
      key: z
        .object({
          proof: z.string().min(1).max(20),
          jwk: z.record(z.string(), z.unknown()).optional(),
        })
        .optional(),
      name: z.string().max(100).optional(),
      uri: z.string().url().max(500).optional(),
    })
    .optional(),
  interact: z
    .object({
      redirect: z.union([z.boolean(), z.object({ uri: z.string().url().optional() })]).optional(),
      finish: z.union([z.string().url(), z.object({ uri: z.string().url() })]).optional(),
    })
    .optional(),
});

const continueSchema = z.object({
  interact_ref: z.string().max(200).optional(),
});

const GRANT_TTL_SECONDS = 10 * 60;
const TOKEN_TTL_SECONDS = 60 * 60;

function targetUri(request: FastifyRequest): string {
  const host = request.headers.host ?? new URL(config.issuer).host;
  return `${request.protocol}://${host}${request.url}`;
}

function rawBody(request: FastifyRequest): Buffer {
  const stored = (request as FastifyRequest & { rawBody?: Buffer }).rawBody;
  return stored ?? Buffer.from(JSON.stringify(request.body ?? {}));
}

async function verifyClientProof(request: FastifyRequest, clientJwk: unknown): Promise<void> {
  await verifyRequestSignature({
    request: {
      method: request.method,
      url: targetUri(request),
      body: rawBody(request),
      headers: request.headers as Record<string, string | undefined>,
    },
    publicJwk: clientJwk as JWK,
  }).catch(() => {
    throw badRequest('invalid_client', 'Client request signature is invalid');
  });
}

function continueUri(id: string): string {
  return `${config.issuer}/api/gnap/continue/${id}`;
}

export async function registerGnapRoutes(app: FastifyInstance) {
  app.post('/api/gnap', async (request, reply) => {
    const input = grantRequestSchema.parse(request.body ?? {});
    const clientJwk = input.client?.key?.jwk;
    if (clientJwk) await verifyClientProof(request, clientJwk);

    const continueToken = randomToken();
    const access = input.access_token?.access ?? [{ type: 'identity', actions: ['read'] }];
    const created = await query<{ id: string }>(
      `INSERT INTO gnap_grants
         (continue_hash, client_name, client_jwk, requested_access, finish_uri, expires_at)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, now() + ($6 * interval '1 second'))
       RETURNING id`,
      [
        hashToken(continueToken),
        input.client?.name ?? null,
        clientJwk ? JSON.stringify(clientJwk) : null,
        JSON.stringify(access),
        `${config.uiOrigin}/gnap/finish`,
        GRANT_TTL_SECONDS,
      ],
    );
    const id = created.rows[0]!.id;

    reply.code(202);
    return {
      continue: {
        access_token: { value: continueToken },
        uri: continueUri(id),
        wait: 30,
      },
      interact: {
        redirect: `${config.uiOrigin}/login?return_to=${encodeURIComponent(`/gnap/finish?grant=${id}`)}`,
        finish: `${config.uiOrigin}/gnap/finish?grant=${id}`,
      },
    };
  });

  // The signed-in user approves the grant in the browser.
  app.post('/api/gnap/interact/:id', async (request) => {
    const session = await requireSession(request);
    const { id } = request.params as { id: string };
    const grant = await query<{ state: string; finish_uri: string | null }>(
      `SELECT state, finish_uri FROM gnap_grants
        WHERE id = $1 AND expires_at > now()`,
      [id],
    );
    const row = grant.rows[0];
    if (!row) throw notFound('grant_not_found', 'That request expired or does not exist');
    if (row.state !== 'pending') throw badRequest('already_handled', 'That request was already handled');

    const interactRef = randomToken();
    await query(
      `UPDATE gnap_grants SET state = 'approved', user_id = $1, interact_ref = $2 WHERE id = $3`,
      [session.userId, interactRef, id],
    );
    return { interact_ref: interactRef, finish: row.finish_uri };
  });

  // The client exchanges the continue token for an access token.
  app.post('/api/gnap/continue/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('GNAP ')) {
      throw unauthorized('invalid_continuation', 'A GNAP continue token is required');
    }
    const input = continueSchema.parse(request.body ?? {});

    const grant = await query<{
      id: string;
      user_id: string | null;
      state: string;
      interact_ref: string | null;
      requested_access: unknown[];
      client_jwk: unknown | null;
    }>(
      `SELECT id, user_id, state, interact_ref, requested_access, client_jwk
         FROM gnap_grants
        WHERE id = $1 AND continue_hash = $2 AND expires_at > now()`,
      [id, hashToken(authorization.slice(5))],
    );
    const row = grant.rows[0];
    if (!row) throw unauthorized('invalid_continuation', 'Unknown or expired continue token');

    if (row.client_jwk) await verifyClientProof(request, row.client_jwk);

    if (row.state !== 'approved' || !row.user_id) {
      reply.code(202);
      return { continue: { uri: continueUri(id), wait: 5 } };
    }
    if (input.interact_ref && input.interact_ref !== row.interact_ref) {
      throw badRequest('invalid_interact_ref', 'The interaction reference does not match');
    }

    const token = randomToken();
    const manage = randomToken();
    const inserted = await query<{ id: string }>(
      `INSERT INTO gnap_tokens (grant_id, token_hash, manage_hash, access, expires_at)
       VALUES ($1, $2, $3, $4::jsonb, now() + ($5 * interval '1 second'))
       RETURNING id`,
      [
        id,
        hashToken(token),
        hashToken(manage),
        JSON.stringify(row.requested_access),
        TOKEN_TTL_SECONDS,
      ],
    );
    await query(`UPDATE gnap_grants SET state = 'completed' WHERE id = $1`, [id]);

    reply.code(200);
    return {
      access_token: {
        value: token,
        manage: { uri: `${config.issuer}/api/gnap/token/${inserted.rows[0]!.id}` },
        access: row.requested_access,
        expires_in: TOKEN_TTL_SECONDS,
        label: 'gnap',
      },
    };
  });

  // Token management: inspect or revoke an issued token.
  app.get('/api/gnap/token/:id', async (request) => {
    const { id } = request.params as { id: string };
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('GNAP ')) {
      throw unauthorized('invalid_token', 'A GNAP manage token is required');
    }
    const result = await query<{
      access: unknown[];
      label: string | null;
      created_at: Date;
      expires_at: Date;
      revoked_at: Date | null;
    }>(
      `SELECT access, label, created_at, expires_at, revoked_at
         FROM gnap_tokens WHERE id = $1 AND manage_hash = $2`,
      [id, hashToken(authorization.slice(5))],
    );
    const row = result.rows[0];
    if (!row) throw notFound('token_not_found', 'Unknown token');
    return {
      access: row.access,
      label: row.label,
      created_at: row.created_at,
      expires_at: row.expires_at,
      revoked_at: row.revoked_at,
    };
  });

  app.delete('/api/gnap/token/:id', async (request) => {
    const { id } = request.params as { id: string };
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('GNAP ')) {
      throw unauthorized('invalid_token', 'A GNAP manage token is required');
    }
    const result = await query(
      `UPDATE gnap_tokens SET revoked_at = now()
        WHERE id = $1 AND manage_hash = $2 AND revoked_at IS NULL`,
      [id, hashToken(authorization.slice(5))],
    );
    if (!result.rowCount) throw notFound('token_not_found', 'Unknown token');
    return { ok: true, revoked: true };
  });
}
