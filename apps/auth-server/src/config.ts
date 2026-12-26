function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) throw new Error(`${name} must be an integer`);
  return parsed;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1';
}

/** The M-ID namespace used for login identifiers and real email addresses. */
function emailDomain(name: string, fallback: string): string {
  const value = (process.env[name] ?? fallback).trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(value)) {
    throw new Error(`${name} must be a valid email domain`);
  }
  return value;
}

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProduction: (process.env.NODE_ENV ?? 'development') === 'production',
  port: int('PORT', 4000),
  issuer: (process.env.AUTH_ISSUER ?? 'http://localhost:3000').replace(/\/$/, ''),
  uiOrigin: (process.env.UI_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, ''),
  midDomain: emailDomain('M_ID_EMAIL_DOMAIN', 'm-id'),
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://maskid:maskid@localhost:5432/maskid',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  cookieDomain: process.env.COOKIE_DOMAIN || undefined,
  cookieSecure: bool('COOKIE_SECURE', false),
  sessionTtlSeconds: int('SESSION_TTL_SECONDS', 60 * 60 * 24 * 14),
  authCodeTtlSeconds: int('AUTH_CODE_TTL_SECONDS', 60),
  accessTokenTtlSeconds: int('ACCESS_TOKEN_TTL_SECONDS', 600),
  refreshTokenTtlSeconds: int('REFRESH_TOKEN_TTL_SECONDS', 60 * 60 * 24 * 14),
  mfaChallengeTtlSeconds: int('MFA_CHALLENGE_TTL_SECONDS', 300),
  signingPrivateKeyPem: process.env.SIGNING_PRIVATE_KEY_PEM ?? '',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
} as const;

export const urls = {
  authorize: `${config.issuer}/oauth/authorize`,
  token: `${config.issuer}/oauth/token`,
  userinfo: `${config.issuer}/oauth/userinfo`,
  jwks: `${config.issuer}/.well-known/jwks.json`,
  discovery: `${config.issuer}/.well-known/openid-configuration`,
  endSession: `${config.issuer}/oauth/end_session`,
  revoke: `${config.issuer}/oauth/revoke`,
  introspect: `${config.issuer}/oauth/introspect`,
};

export const SESSION_COOKIE = 'maskid_session';
export const MFA_COOKIE = 'maskid_mfa';
