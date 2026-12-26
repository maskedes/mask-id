import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify, type JWTPayload, type KeyLike } from 'jose';

/**
 * SD-JWT (Selective Disclosure JWT) issuing and verification, per
 * draft-ietf-oauth-selective-disclosure-jwt.
 *
 * The issuer signs a JWT whose disclosable claims are replaced by digests.
 * The holder keeps the matching disclosures and reveals only the ones a
 * verifier needs: the signature stays valid because the disclosed values hash
 * back to digests the issuer committed to.
 *
 * Limitation: nested disclosures (inside disclosed objects/arrays) are not
 * expanded here; top-level claims only.
 */

function b64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

export interface Disclosure {
  encoded: string;
  digest: string;
}

export function createDisclosure(
  name: string,
  value: unknown,
  salt: Buffer = randomBytes(16),
): Disclosure {
  const encoded = b64url(JSON.stringify([b64url(salt), name, value]));
  const digest = b64url(createHash('sha256').update(encoded).digest());
  return { encoded, digest };
}

export async function issueSdJwt(params: {
  privateKey: KeyLike;
  protectedHeader: Record<string, unknown>;
  payload: JWTPayload;
  disclosable?: Record<string, unknown>;
}): Promise<string> {
  const disclosures: string[] = [];
  const digests: string[] = [];
  for (const [name, value] of Object.entries(params.disclosable ?? {})) {
    const disclosure = createDisclosure(name, value);
    disclosures.push(disclosure.encoded);
    digests.push(disclosure.digest);
  }

  const payload: JWTPayload = {
    ...params.payload,
    _sd_alg: 'sha256',
    ...(digests.length ? { _sd: digests } : {}),
  };

  const jwt = await new SignJWT(payload)
    .setProtectedHeader({
      alg: 'ES256',
      ...params.protectedHeader,
      typ: (params.protectedHeader.typ as string | undefined) ?? 'vc+sd-jwt',
    })
    .sign(params.privateKey);

  // Compact serialization: <issuer-jwt>~<disclosure>~…~  (trailing ~ optional KB-JWT)
  return `${[jwt, ...disclosures].join('~')}~`;
}

export interface VerifiedSdJwt {
  payload: JWTPayload;
  protectedHeader: Record<string, unknown>;
  /** Issuer claims plus every disclosed claim. */
  claims: Record<string, unknown>;
  disclosed: string[];
}

export async function verifySdJwt(
  token: string,
  publicKey: KeyLike,
  options: { issuer?: string; audience?: string } = {},
): Promise<VerifiedSdJwt> {
  const parts = token.split('~');
  const jwt = parts[0];
  if (!jwt) throw new Error('Not an SD-JWT');
  const disclosures = parts.slice(1).filter(Boolean);

  const { payload, protectedHeader } = await jwtVerify(jwt, publicKey, {
    issuer: options.issuer,
    audience: options.audience,
  });

  if ((payload._sd_alg ?? 'sha256') !== 'sha256') {
    throw new Error('Unsupported _sd_alg');
  }

  const committed = new Set((payload._sd as string[] | undefined) ?? []);
  const claims: Record<string, unknown> = { ...payload };
  delete claims._sd;
  delete claims._sd_alg;

  const disclosed: string[] = [];
  for (const encoded of disclosures) {
    const digest = b64url(createHash('sha256').update(encoded).digest());
    if (!committed.has(digest)) {
      throw new Error('A disclosure was not committed to by the issuer');
    }
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as [
      string,
      string,
      unknown,
    ];
    const [, name, value] = parsed;
    claims[name] = value;
    disclosed.push(name);
    committed.delete(digest);
  }

  return {
    payload,
    protectedHeader: protectedHeader as Record<string, unknown>,
    claims,
    disclosed,
  };
}
