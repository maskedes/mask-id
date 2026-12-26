/**
 * MIRP 1.0 — MASK Identity Reconstruction Protocol (Project PHOENIX).
 *
 * The browser generates an ES256 keypair, wraps the private key with a key
 * derived from the user's restoration phrase, and sends only the public key
 * plus the wrapped blob to M-ID. During restoration the browser unwraps the
 * private key and signs a server challenge; the phrase and private key never
 * leave the browser.
 */

export interface WrappedPrivate {
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface MirpEnrollment {
  publicJwk: JsonWebKey;
  wrappedPrivate: WrappedPrivate;
  hint: string;
  factorSalt: string | null;
  secretHash: string | null;
  faceHash: string | null;
  locations: MirpLocation[];
}

/** Optional recovery factors enrolled alongside the restoration phrase. */
export interface MirpFactorsInput {
  /** Exactly 10 letters, known only to the user. */
  secret?: string;
  /** Descriptor produced by a real camera face scan; never the image itself. */
  faceDescriptor?: string;
  /** Up to 10 remembered locations selected from location history. */
  locations?: MirpLocation[];
}

export interface MirpFactorProof {
  secretHash?: string;
  faceHash?: string;
  locationHash?: string;
}

export interface MirpLocation {
  id: string;
  label: string;
  /** Stable local signature (rounded coordinates) used to derive the hash. */
  signature?: string;
  hash?: string;
}

export interface MirpFactorMeta {
  salt: string | null;
  secretConfigured: boolean;
  faceConfigured: boolean;
  /** `signature` is present for server-side automatic check-ins. */
  locations: Array<{ id: string; label: string; signature?: string }>;
}

export interface MirpStatus {
  enrolled: boolean;
  version: number | null;
  hint: string | null;
  minAgeHours: number;
  factorSalt: string | null;
  secretConfigured: boolean;
  faceConfigured: boolean;
  locations: Array<{ id: string; label: string }>;
  createdAt: string | null;
  rotatedAt: string | null;
  lastUsedAt: string | null;
}

export interface MirpChallenge {
  sessionId: string;
  nonce: string;
  purpose: 'restore' | 'rotate';
  policyVersion: number;
  hint: string | null;
  wrappedPrivate: WrappedPrivate;
  publicJwk: JsonWebKey;
  expiresAt: string;
  factors: MirpFactorMeta;
}

export interface MirpLocalRecord extends MirpEnrollment {
  userId: string;
  identifier: string;
  version: number;
  factorSalt: string | null;
  secretHash: string | null;
  faceHash: string | null;
  locations: MirpLocation[];
  createdAt: string;
}

const STORAGE_PREFIX = 'm-id:mirp:';
const ISSUER = process.env.NEXT_PUBLIC_AUTH_ISSUER ?? 'http://localhost:3000';
const encoder = new TextEncoder();

function normalize(phrase: string): string {
  return phrase.trim().toUpperCase();
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const bytes = new Uint8Array(buffer);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

function encodeBase64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A 96-bit phrase in the shape MID-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX. */
export function generateRestorationPhrase(): string {
  const bytes = randomBytes(24);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const chars = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]);
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += 4) groups.push(chars.slice(i, i + 4).join(''));
  return `MID-${groups.join('-')}`;
}

export function isValidRestorationPhrase(value: string): boolean {
  return /^MID-([A-HJ-NP-Z2-9]{4}-){5}[A-HJ-NP-Z2-9]{4}$/.test(value.trim().toUpperCase());
}

/** A separate 10-letter secret used only during recovery. */
export function isValidSecretPassword(value: string): boolean {
  return /^[A-Z]{10}$/.test(value.trim().toUpperCase());
}

export function generateFactorSalt(): string {
  return Array.from(randomBytes(16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function hashFactor(salt: string, value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`${salt}:${value.trim().toUpperCase()}`),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function deriveWrappingKey(phrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(normalize(phrase)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 210_000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Create the reconstruction material. Only the returned object should be sent. */
export async function createMirpEnrollment(
  phrase: string,
  hint: string,
  factors: MirpFactorsInput = {},
): Promise<MirpEnrollment> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const privatePkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const wrappingKey = await deriveWrappingKey(phrase, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrappingKey, privatePkcs8);
  const factorSalt = generateFactorSalt();
  const secret = factors.secret?.trim().toUpperCase();
  const locations = (factors.locations ?? []).slice(0, 10);
  return {
    publicJwk,
    wrappedPrivate: {
      salt: encodeBase64url(salt),
      iv: encodeBase64url(iv),
      ciphertext: encodeBase64url(new Uint8Array(ciphertext)),
    },
    hint: hint.trim() || 'Personal restoration phrase',
    factorSalt,
    secretHash: secret ? await hashFactor(factorSalt, `secret:${secret}`) : null,
    faceHash: factors.faceDescriptor
      ? await hashFactor(factorSalt, `face:${factors.faceDescriptor}`)
      : null,
    locations: await Promise.all(
      locations.map(async (location) => ({
        id: location.id,
        label: location.label,
        hash: await hashFactor(factorSalt, `location:${location.signature ?? location.label}`),
      })),
    ),
  };
}

/** Hash a presented factor with the salt returned by the challenge. */
export async function hashProofFactors(
  salt: string | null,
  input: { secret?: string; faceDescriptor?: string; locationSignature?: string },
): Promise<MirpFactorProof> {
  if (!salt) return {};
  const proof: MirpFactorProof = {};
  if (input.secret) proof.secretHash = await hashFactor(salt, `secret:${input.secret}`);
  if (input.faceDescriptor) proof.faceHash = await hashFactor(salt, `face:${input.faceDescriptor}`);
  if (input.locationSignature) {
    proof.locationHash = await hashFactor(salt, `location:${input.locationSignature}`);
  }
  return proof;
}

/** Demo-only factor evaluation, mirroring the server's constant-time checks. */
export function verifyFactorProofLocally(
  enrollment: Pick<MirpLocalRecord, 'secretHash' | 'faceHash' | 'locations'>,
  proof: MirpFactorProof,
): boolean {
  const matches = (stored: string | null | undefined, presented: string | undefined) =>
    !stored && !presented ? true : Boolean(stored && presented && stored === presented);
  return (
    matches(enrollment.secretHash, proof.secretHash) &&
    matches(enrollment.faceHash, proof.faceHash) &&
    (enrollment.locations.length === 0 ||
      enrollment.locations.some((location) => matches(location.hash, proof.locationHash)))
  );
}

async function unwrapPrivateKey(phrase: string, wrapped: WrappedPrivate): Promise<CryptoKey> {
  const salt = decodeBase64url(wrapped.salt);
  const iv = decodeBase64url(wrapped.iv);
  const ciphertext = decodeBase64url(wrapped.ciphertext);
  const wrappingKey = await deriveWrappingKey(phrase, salt);
  const pkcs8 = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrappingKey, ciphertext);
  return crypto.subtle.importKey(
    'pkcs8',
    pkcs8,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

export function mirpProofPayload(challenge: Pick<MirpChallenge, 'sessionId' | 'nonce' | 'purpose'>): string {
  return JSON.stringify({
    protocol: 'MIRP/1.0',
    issuer: ISSUER,
    sessionId: challenge.sessionId,
    nonce: challenge.nonce,
    purpose: challenge.purpose,
  });
}

/** Step 03: prove ownership without revealing the phrase or private key. */
export async function createMirpProof(
  challenge: MirpChallenge,
  phrase: string,
): Promise<string> {
  const privateKey = await unwrapPrivateKey(phrase, challenge.wrappedPrivate);
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    encoder.encode(mirpProofPayload(challenge)),
  );
  return encodeBase64url(new Uint8Array(signature));
}

/** Demo-only evaluation when no backend is running. */
export async function verifyMirpProofLocally(
  challenge: MirpChallenge,
  phrase: string,
  signature: string,
): Promise<boolean> {
  try {
    // A wrong phrase cannot produce a valid signature, so verifying with the
    // public key is sufficient (and avoids comparing randomised signatures).
    void phrase;
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      challenge.publicJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    return crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      decodeBase64url(signature),
      encoder.encode(mirpProofPayload(challenge)),
    );
  } catch {
    return false;
  }
}

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`;
}

export function saveLocalEnrollment(record: MirpLocalRecord): void {
  localStorage.setItem(storageKey(record.userId), JSON.stringify(record));
}

export function loadLocalEnrollment(userId: string): MirpLocalRecord | null {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    return JSON.parse(raw) as MirpLocalRecord;
  } catch {
    return null;
  }
}

export function findLocalEnrollmentByIdentifier(identifier: string): MirpLocalRecord | null {
  const value = identifier.trim().toLowerCase();
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(STORAGE_PREFIX)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const record = JSON.parse(raw) as MirpLocalRecord;
      if (record.identifier?.toLowerCase() === value) return record;
    }
  } catch {
    return null;
  }
  return null;
}

export function clearLocalEnrollment(userId: string): void {
  localStorage.removeItem(storageKey(userId));
}

/** Demo-only replacement for POST /api/mirp/challenge. */
export function createDemoChallenge(
  record: MirpLocalRecord,
  purpose: 'restore' | 'rotate' = 'restore',
): MirpChallenge {
  return {
    sessionId: crypto.randomUUID(),
    nonce: encodeBase64url(randomBytes(24)),
    purpose,
    policyVersion: record.version,
    hint: record.hint,
    wrappedPrivate: record.wrappedPrivate,
    publicJwk: record.publicJwk,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    factors: {
      salt: record.factorSalt ?? null,
      secretConfigured: Boolean(record.secretHash),
      faceConfigured: Boolean(record.faceHash),
      locations: record.locations.map(({ id, label }) => ({ id, label })),
    },
  };
}
