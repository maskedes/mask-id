import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  calculateJwkThumbprint,
  exportJWK,
  exportPKCS8,
  generateKeyPair,
  importJWK,
  importPKCS8,
  type JWK,
  type KeyLike,
} from 'jose';
import { config } from '../config.js';

export interface SigningKeys {
  privateKey: KeyLike;
  publicKey: KeyLike;
  publicJwk: JWK & { kid: string; alg: string; use: string };
}

let cached: SigningKeys | undefined;

async function loadPem(): Promise<string> {
  if (config.signingPrivateKeyPem) {
    return config.signingPrivateKeyPem.replace(/\\n/g, '\n').trim();
  }

  if (config.isProduction) {
    throw new Error(
      'SIGNING_PRIVATE_KEY_PEM must be set in production (use a KMS-backed secret)',
    );
  }

  const dir = resolve(process.cwd(), 'keys');
  const path = resolve(dir, 'private.pem');
  try {
    return (await readFile(path, 'utf8')).trim();
  } catch {
    const { privateKey } = await generateKeyPair('ES256', { extractable: true });
    const pem = await exportPKCS8(privateKey);
    await mkdir(dir, { recursive: true });
    await writeFile(path, pem, { mode: 0o600 });
    console.warn(`[keys] generated development key at ${path}`);
    return pem;
  }
}

export async function getSigningKeys(): Promise<SigningKeys> {
  if (cached) return cached;

  const pem = await loadPem();
  const privateKey = await importPKCS8(pem, 'ES256');
  const privateJwk = await exportJWK(privateKey);
  const kid = await calculateJwkThumbprint(privateJwk, 'sha256');
  // Never publish private key material in JWKS.
  const { d, p, q, dp, dq, qi, ...publicMaterial } = privateJwk;

  const keys: SigningKeys = {
    privateKey,
    publicKey: (await importJWK(publicMaterial, 'ES256')) as KeyLike,
    publicJwk: { ...publicMaterial, kid, alg: 'ES256', use: 'sig' },
  };
  cached = keys;
  return keys;
}
