/**
 * Short-lived WebAuthn challenge store.
 *
 * Challenges must be unpredictable, single-use and checked server-side. This
 * in-memory store is fine for one Node process; use Redis when scaling.
 */

const TTL_MS = 5 * 60 * 1000;
const challenges = new Map<string, number>();

function prune(now: number): void {
  for (const [challenge, expiresAt] of challenges) {
    if (expiresAt <= now) challenges.delete(challenge);
  }
}

export function rememberChallenge(challenge: string): void {
  const now = Date.now();
  if (challenges.size > 5000) prune(now);
  challenges.set(challenge, now + TTL_MS);
}

/** Returns true only once per challenge. */
export function consumeChallenge(challenge: string | undefined): boolean {
  if (!challenge) return false;
  const expiresAt = challenges.get(challenge);
  if (!expiresAt || expiresAt <= Date.now()) {
    challenges.delete(challenge);
    return false;
  }
  challenges.delete(challenge);
  return true;
}
