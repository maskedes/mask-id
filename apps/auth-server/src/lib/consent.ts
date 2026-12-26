import { SignJWT, jwtVerify } from 'jose';
import { config } from '../config.js';
import { getSigningKeys } from './keys.js';

export interface ConsentRequest {
  userId: string;
  sessionId: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  state?: string;
  nonce?: string;
  codeChallenge: string;
}

const TTL_SECONDS = 300;
const AUDIENCE = 'maskid-consent';

export async function signConsentRequest(request: ConsentRequest): Promise<string> {
  const { privateKey, publicJwk } = await getSigningKeys();
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ ...request, purpose: 'consent' })
    .setProtectedHeader({ alg: 'ES256', kid: publicJwk.kid, typ: 'JWT' })
    .setIssuer(config.issuer)
    .setAudience(AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + TTL_SECONDS)
    .sign(privateKey);
}

export async function verifyConsentRequest(token: string): Promise<ConsentRequest> {
  const { publicKey } = await getSigningKeys();
  const { payload } = await jwtVerify(token, publicKey, {
    issuer: config.issuer,
    audience: AUDIENCE,
  });
  if (payload.purpose !== 'consent') throw new Error('Invalid consent request');
  return payload as unknown as ConsentRequest;
}

export function authorizeUrl(request: ConsentRequest): string {
  const params = new URLSearchParams({
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    response_type: 'code',
    scope: request.scope,
    code_challenge: request.codeChallenge,
    code_challenge_method: 'S256',
  });
  if (request.state) params.set('state', request.state);
  if (request.nonce) params.set('nonce', request.nonce);
  return `/oauth/authorize?${params.toString()}`;
}
