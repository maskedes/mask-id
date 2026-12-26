import type { OIDCConfiguration } from './types.js';

const cache = new Map<string, { config: OIDCConfiguration; fetchedAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

/** Fetch and cache the OIDC discovery document for an issuer. */
export async function discover(
  issuer: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<OIDCConfiguration> {
  const key = issuer.replace(/\/+$/, '');
  const cached = cache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached.config;

  const response = await fetchImpl(`${key}/.well-known/openid-configuration`);
  if (!response.ok) {
    throw new Error(`OIDC discovery failed (${response.status}) for ${key}`);
  }
  const config = (await response.json()) as OIDCConfiguration;
  if (config.issuer !== key) {
    throw new Error(`OIDC issuer mismatch: expected ${key}, got ${config.issuer}`);
  }
  cache.set(key, { config, fetchedAt: Date.now() });
  return config;
}

/** Clear the discovery cache (useful in tests or after key rotation). */
export function clearDiscoveryCache(): void {
  cache.clear();
}
