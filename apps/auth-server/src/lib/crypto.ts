import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Hash a high-entropy token before persistence. */
export function hashToken(token: string): string {
  return sha256(token);
}

/** URL-safe, 256-bit random token for sessions/codes/refresh tokens. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Constant-time comparison for two equal-length hex/base64url strings. */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function numericCode(): string {
  return String(randomBytes(1).readUInt8(0) % 1_000_000).padStart(6, '0');
}
