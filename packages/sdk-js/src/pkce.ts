/** PKCE and random-string helpers using the Web Crypto API. */

function getCrypto(): Crypto {
  const webCrypto = globalThis.crypto;
  if (!webCrypto?.subtle) {
    throw new Error(
      'Web Crypto API is unavailable. Use Node 20+ or provide a global crypto polyfill.',
    );
  }
  return webCrypto;
}

function base64UrlEncode(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Generate a cryptographically random string suitable for state/nonce. */
export function randomString(length = 32): string {
  const bytes = new Uint8Array(length);
  getCrypto().getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/** Generate a PKCE code verifier (43-128 chars, unreserved characters). */
export function generateCodeVerifier(): string {
  return randomString(32);
}

/** Derive the S256 PKCE code challenge from a verifier. */
export async function generateCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const hash = await getCrypto().subtle.digest('SHA-256', data);
  return base64UrlEncode(hash);
}

/** Generate a new PKCE verifier/challenge pair. */
export async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = generateCodeVerifier();
  const challenge = await generateCodeChallenge(verifier);
  return { verifier, challenge };
}
