import { createHash, randomBytes } from 'node:crypto';

/**
 * Proof-of-work anti-bot challenges (mCaptcha/Anubis style).
 *
 * A client asks for a challenge, finds a nonce whose SHA-256 digest has enough
 * leading zero bits, and submits `challenge:nonce` with the protected request.
 * This raises the cost of scripted abuse without a CAPTCHA, tracking, or a
 * third-party service. Challenges are single-use and expire.
 */

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING = 20_000;
const DEFAULT_DIFFICULTY = 20;

interface PendingChallenge {
  difficulty: number;
  expiresAt: number;
  used: boolean;
}

const pending = new Map<string, PendingChallenge>();

function prune(now: number): void {
  for (const [key, value] of pending) {
    if (value.used || value.expiresAt <= now) pending.delete(key);
  }
}

const LEADING_ZEROS = new Uint8Array(256);
for (let byte = 0; byte < 256; byte += 1) {
  let zeros = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    if ((byte >> bit) & 1) break;
    zeros += 1;
  }
  LEADING_ZEROS[byte] = zeros;
}

export function leadingZeroBits(digest: Uint8Array): number {
  let bits = 0;
  for (const byte of digest) {
    const zeros = LEADING_ZEROS[byte]!;
    bits += zeros;
    if (zeros < 8) return bits;
  }
  return bits;
}

export interface PowChallenge {
  challenge: string;
  difficulty: number;
  algorithm: 'sha256';
  expiresIn: number;
}

export function issuePowChallenge(difficulty = DEFAULT_DIFFICULTY): PowChallenge {
  const now = Date.now();
  if (pending.size > MAX_PENDING) prune(now);
  const challenge = randomBytes(18).toString('base64url');
  pending.set(challenge, {
    difficulty,
    expiresAt: now + CHALLENGE_TTL_MS,
    used: false,
  });
  return {
    challenge,
    difficulty,
    algorithm: 'sha256',
    expiresIn: Math.round(CHALLENGE_TTL_MS / 1000),
  };
}

/**
 * Verify a `challenge:nonce` solution. A valid solution is consumed so it can
 * never be replayed.
 */
export function verifyPow(solution: unknown): boolean {
  if (typeof solution !== 'string' || solution.length > 256) return false;
  const separator = solution.lastIndexOf(':');
  if (separator <= 0 || separator === solution.length - 1) return false;

  const challenge = solution.slice(0, separator);
  const nonce = solution.slice(separator + 1);

  const entry = pending.get(challenge);
  if (!entry || entry.used || entry.expiresAt <= Date.now()) return false;

  const digest = createHash('sha256').update(`${challenge}:${nonce}`).digest();
  if (leadingZeroBits(digest) < entry.difficulty) return false;

  entry.used = true;
  pending.delete(challenge);
  return true;
}
