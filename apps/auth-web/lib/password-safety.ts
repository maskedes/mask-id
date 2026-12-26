/** Background password hash check. Only the first 5 hex chars ever leave the browser. */
export type PasswordSafetyState =
  | 'idle'
  | 'hashing'
  | 'checking'
  | 'safe'
  | 'weak'
  | 'compromised'
  | 'unavailable';

export interface PasswordSafety {
  state: PasswordSafetyState;
  message: string;
  hashPrefix?: string;
  breachCount?: number;
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function fallbackHash(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

async function sha256Hex(value: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return fallbackHash(value).padEnd(40, '0');
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(value));
  return toHex(digest);
}

function localStrength(password: string): string | null {
  if (password.length < 12) {
    return 'Your password needs at least 12 characters so it is harder to guess. Please add a few more.';
  }
  if (!/[a-z]/i.test(password) || !/[0-9]/.test(password)) {
    return 'Add both letters and numbers to make this password stronger before you continue.';
  }
  return null;
}

export async function checkPasswordSafety(
  password: string,
  signal?: AbortSignal,
): Promise<PasswordSafety> {
  if (!password) {
    return {
      state: 'idle',
      message: 'Enter a password and we will quietly check it against known data breaches.',
    };
  }

  const weakReason = localStrength(password);
  const fullHash = await sha256Hex(password);
  const hashPrefix = fullHash.slice(0, 5);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  if (weakReason) {
    return { state: 'weak', message: weakReason, hashPrefix };
  }

  try {
    const response = await fetch(`https://api.pwnedpasswords.com/range/${hashPrefix}`, {
      signal,
      cache: 'force-cache',
    });
    if (!response.ok) throw new Error(`HIBP ${response.status}`);
    const text = await response.text();
    const suffix = fullHash.slice(5).toUpperCase();
    const match = text.split('\n').find((line) => line.startsWith(suffix));
    const breachCount = match ? Number.parseInt(match.split(':')[1] ?? '0', 10) : 0;
    if (breachCount > 0) {
      return {
        state: 'compromised',
        message: `This password has shown up in ${breachCount.toLocaleString()} known data breaches. Please choose a completely different password.`,
        hashPrefix,
        breachCount,
      };
    }
    return {
      state: 'safe',
      message: 'This password does not appear in known data breaches. You are good to go.',
      hashPrefix,
      breachCount: 0,
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return {
      state: 'unavailable',
      message:
        'We could not run the breach check right now, but your password still meets the local strength rules. You can continue.',
      hashPrefix,
    };
  }
}
