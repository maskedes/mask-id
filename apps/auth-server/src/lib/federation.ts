import { decodeJwt, decodeProtectedHeader, importJWK, SignJWT, jwtVerify, type JWK, type JWTPayload, type KeyLike } from 'jose';

/**
 * OpenID Federation 1.0 building blocks.
 *
 * Every participant publishes a self-signed Entity Configuration. A superior
 * entity issues a Subordinate Statement about an inferior one, which vouches
 * for its keys. A Trust Chain is those statements from a Trust Anchor down to
 * the leaf; verifying it proves the leaf's keys without a central registry.
 */

export interface FederationJwks {
  keys: JWK[];
}

export interface FederationMetadata {
  openid_provider?: Record<string, unknown>;
  oauth_authorization_server?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface EntityStatement extends JWTPayload {
  iss: string;
  sub: string;
  jwks?: FederationJwks;
  metadata?: FederationMetadata;
  authority_hints?: string[];
}

const TTL_SECONDS = 3600;
const CLOCK_SKEW_SECONDS = 60;

export async function createEntityConfiguration(params: {
  entityId: string;
  privateKey: KeyLike;
  kid: string;
  alg: string;
  jwks: FederationJwks;
  metadata?: FederationMetadata;
  authorityHints?: string[];
  ttlSeconds?: number;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    jwks: params.jwks,
    metadata: params.metadata ?? {},
    ...(params.authorityHints?.length ? { authority_hints: params.authorityHints } : {}),
  })
    .setProtectedHeader({ alg: params.alg, kid: params.kid, typ: 'entity-statement+jwt' })
    .setIssuer(params.entityId)
    .setSubject(params.entityId)
    .setIssuedAt(now)
    .setExpirationTime(now + (params.ttlSeconds ?? TTL_SECONDS))
    .sign(params.privateKey);
}

export async function createSubordinateStatement(params: {
  issuer: string;
  subject: string;
  subjectJwks: FederationJwks;
  privateKey: KeyLike;
  kid: string;
  alg: string;
  ttlSeconds?: number;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ jwks: params.subjectJwks })
    .setProtectedHeader({ alg: params.alg, kid: params.kid, typ: 'entity-statement+jwt' })
    .setIssuer(params.issuer)
    .setSubject(params.subject)
    .setIssuedAt(now)
    .setExpirationTime(now + (params.ttlSeconds ?? TTL_SECONDS))
    .sign(params.privateKey);
}

/** Verify one statement against the keys of the entity that should have signed it. */
async function verifySignedBy(
  jwt: string,
  keys: FederationJwks,
): Promise<EntityStatement> {
  const { alg } = decodeProtectedHeader(jwt);
  for (const jwk of keys.keys) {
    try {
      const key = await importJWK(jwk, jwk.alg ?? alg);
      const { payload } = await jwtVerify(jwt, key, { typ: 'entity-statement+jwt' });
      if (typeof payload.iat === 'number' && payload.iat > Date.now() / 1000 + CLOCK_SKEW_SECONDS) {
        throw new Error('Entity statement was issued in the future');
      }
      return payload as EntityStatement;
    } catch {
      // try the next key
    }
  }
  throw new Error('Entity statement signature is invalid or expired');
}

export interface VerifiedTrustChain {
  path: string[];
  leafMetadata: FederationMetadata;
  leafKeys: FederationJwks;
}

/**
 * Verify a trust chain offline. `chain` contains the leaf Entity
 * Configuration, any Subordinate Statements, and the Trust Anchor Entity
 * Configuration (in any order).
 */
export async function verifyTrustChain(params: {
  leafEntityId: string;
  trustAnchorId: string;
  chain: string[];
}): Promise<VerifiedTrustChain> {
  const decoded = params.chain.map((jwt) => ({ jwt, payload: decodeJwt(jwt) as EntityStatement }));

  const leaf = decoded.find(
    (entry) => entry.payload.iss === params.leafEntityId && entry.payload.sub === params.leafEntityId,
  );
  const anchor = decoded.find(
    (entry) => entry.payload.iss === params.trustAnchorId && entry.payload.sub === params.trustAnchorId,
  );
  if (!leaf || !anchor) throw new Error('Chain must include the leaf and trust anchor configurations');
  if (!anchor.payload.jwks) throw new Error('Trust anchor has no keys');

  // The trust anchor's configuration is self-signed.
  await verifySignedBy(anchor.jwt, anchor.payload.jwks);

  const statements = decoded.filter((entry) => entry.payload.iss !== entry.payload.sub);
  let keys = anchor.payload.jwks;
  let currentId = params.trustAnchorId;
  const path = [currentId];

  while (currentId !== params.leafEntityId) {
    const statement = statements.find((entry) => entry.payload.iss === currentId);
    if (!statement) throw new Error('Trust chain is incomplete');
    if (path.includes(statement.payload.sub)) throw new Error('Trust chain loops');
    await verifySignedBy(statement.jwt, keys);
    if (!statement.payload.jwks) throw new Error('Subordinate statement carries no keys');
    keys = statement.payload.jwks;
    currentId = statement.payload.sub;
    path.push(currentId);
  }

  // The leaf configuration must be signed by the keys the chain vouches for.
  const leafPayload = await verifySignedBy(leaf.jwt, keys);

  return {
    path,
    leafMetadata: leafPayload.metadata ?? {},
    leafKeys: keys,
  };
}
