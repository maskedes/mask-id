import { createHash } from 'node:crypto';
import {
  calculateJwkThumbprint,
  decodeProtectedHeader,
  importJWK,
  jwtVerify,
  type JWK,
} from 'jose';
import { config } from '../config.js';
import { badRequest } from './http.js';

/**
 * DPoP (RFC 9449): proof-of-possession for OAuth tokens.
 *
 * The client generates a key pair and sends a short-lived signed proof with
 * each request. Access tokens issued with a proof are bound to that key
 * ("cnf.jkt"), so a stolen bearer token is useless without the private key.
 *
 * The replay cache is in-memory (like the rate limiter); use Redis when running
 * more than one Node process.
 */

const MAX_PROOF_AGE_SECONDS = 300;
const ALLOWED_ALGS = new Set(['ES256', 'ES384', 'EdDSA', 'RS256', 'PS256']);

const seen = new Map<string, number>();

function prune(now: number): void {
  for (const [key, expiresAt] of seen) {
    if (expiresAt <= now) seen.delete(key);
  }
}

function base64urlSha256(value: string): string {
  return createHash('sha256').update(value, 'ascii').digest('base64url');
}

function normalizeUrl(value: string): string {
  const url = new URL(value);
  const defaultPort =
    (url.protocol === 'http:' && url.port === '80') ||
    (url.protocol === 'https:' && url.port === '443');
  const port = url.port && !defaultPort ? `:${url.port}` : '';
  return `${url.protocol}//${url.hostname.toLowerCase()}${port}${url.pathname}`;
}

export interface DpopResult {
  /** JWK SHA-256 thumbprint: the value stored in `cnf.jkt`. */
  jkt: string;
  alg: string;
}

export async function verifyDpopProof(
  request: {
    method: string;
    url: string;
    protocol: string;
    headers: Record<string, unknown>;
  },
  proof: string | undefined,
  options: { accessToken?: string } = {},
): Promise<DpopResult> {
  if (!proof) throw badRequest('invalid_dpop_proof', 'A DPoP proof is required');
  if (proof.length > 4096) throw badRequest('invalid_dpop_proof', 'DPoP proof is too large');

  const header = decodeProtectedHeader(proof);
  if (header.typ !== 'dpop+jwt') {
    throw badRequest('invalid_dpop_proof', 'DPoP proof must have typ "dpop+jwt"');
  }
  if (!header.alg || header.alg === 'none' || !ALLOWED_ALGS.has(header.alg)) {
    throw badRequest('invalid_dpop_proof', 'Unsupported DPoP proof algorithm');
  }
  const jwk = header.jwk as JWK | undefined;
  if (!jwk || jwk.kty === 'oct' || jwk.d || jwk.k) {
    throw badRequest('invalid_dpop_proof', 'DPoP proof must carry a public JWK');
  }

  const key = await importJWK(jwk, header.alg);
  const { payload } = await jwtVerify(proof, key, {
    typ: 'dpop+jwt',
    maxTokenAge: `${MAX_PROOF_AGE_SECONDS}s`,
    requiredClaims: ['jti', 'htm', 'htu', 'iat'],
  }).catch(() => {
    throw badRequest('invalid_dpop_proof', 'DPoP proof signature or age is invalid');
  });

  if (payload.htm !== request.method) {
    throw badRequest('invalid_dpop_proof', 'DPoP proof is for a different HTTP method');
  }

  const host = typeof request.headers.host === 'string' ? request.headers.host : new URL(config.issuer).host;
  const actualUrl = normalizeUrl(`${request.protocol}://${host}${request.url.split('?')[0]}`);
  let proofUrl: string;
  try {
    proofUrl = normalizeUrl(String(payload.htu));
  } catch {
    throw badRequest('invalid_dpop_proof', 'DPoP proof has an invalid htu');
  }
  if (proofUrl !== actualUrl) {
    throw badRequest('invalid_dpop_proof', 'DPoP proof is for a different URL');
  }

  if (options.accessToken) {
    if (typeof payload.ath !== 'string' || payload.ath !== base64urlSha256(options.accessToken)) {
      throw badRequest('invalid_dpop_proof', 'DPoP proof does not cover this access token');
    }
  }

  const jkt = await calculateJwkThumbprint(jwk, 'sha256');
  const now = Date.now();
  prune(now);
  const replayKey = `${jkt}:${String(payload.jti)}`;
  if (seen.has(replayKey)) {
    throw badRequest('invalid_dpop_proof', 'DPoP proof was already used');
  }
  seen.set(replayKey, now + MAX_PROOF_AGE_SECONDS * 1000);

  return { jkt, alg: header.alg };
}
