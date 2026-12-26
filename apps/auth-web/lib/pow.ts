/** Client side of the proof-of-work anti-bot check (see auth-server lib/pow.ts). */

export interface PowChallenge {
  challenge: string;
  difficulty: number;
  algorithm: string;
  expiresIn: number;
}

const encoder = new TextEncoder();

function leadingZeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (const byte of bytes) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(byte) - 24;
    return bits;
  }
  return bits;
}

/** Find a nonce whose SHA-256(`${challenge}:${nonce}`) has `difficulty` leading zero bits. */
export async function solvePow(
  challenge: PowChallenge,
  onProgress?: (attempts: number) => void,
): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('This browser cannot complete the security check.');
  }
  const prefix = `${challenge.challenge}:`;
  const target = challenge.difficulty;
  const batchSize = 128;
  let nonce = 0;

  for (;;) {
    const digests = await Promise.all(
      Array.from({ length: batchSize }, (_, offset) =>
        crypto.subtle.digest('SHA-256', encoder.encode(prefix + (nonce + offset))),
      ),
    );
    for (let offset = 0; offset < digests.length; offset += 1) {
      if (leadingZeroBits(new Uint8Array(digests[offset]!)) >= target) {
        return `${prefix}${nonce + offset}`;
      }
    }
    nonce += batchSize;
    if (nonce % 8192 === 0) onProgress?.(nonce);
  }
}

export async function fetchPowChallenge(): Promise<PowChallenge> {
  const response = await fetch('/api/pow/challenge', {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Could not start the security check.');
  return (await response.json()) as PowChallenge;
}

/** Fetch a challenge and solve it; returns the `challenge:nonce` solution. */
export async function solvePowFromServer(onProgress?: (attempts: number) => void): Promise<string> {
  return solvePow(await fetchPowChallenge(), onProgress);
}
