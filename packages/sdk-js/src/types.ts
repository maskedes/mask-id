/** Configuration for the M-ID client. */
export interface MaskIdConfig {
  /** Base URL of the M-ID issuer, e.g. https://auth.example.com */
  issuer: string;
  /** Client ID registered with M-ID. */
  clientId: string;
  /** Redirect URI registered for this client. */
  redirectUri: string;
  /** Where to send the user after logout. */
  postLogoutRedirectUri?: string;
  /** Default scopes. Defaults to ['openid', 'profile', 'email']. */
  scopes?: string[];
  /** Token storage adapter. Defaults to memory storage. */
  tokenStorage?: TokenStorage;
  /** Custom fetch implementation (useful for Node or testing). */
  fetch?: typeof fetch;
  /** Audience for the access token (resource server). */
  audience?: string;
  /** Opt-in automatic recovery check-ins. Off by default. */
  recoveryLocation?: RecoveryLocationConfig;
}

/** Coarse location sample used as an M-ID recovery factor. */
export interface RecoveryLocationSample {
  latitude: number;
  longitude: number;
  label?: string;
}

/** Configuration for opt-in recovery location check-ins. */
export interface RecoveryLocationConfig {
  enabled?: boolean;
  /** Label applied to captured cells, e.g. "Home" or "Work". */
  label?: string;
  /** Minimum delay between automatic captures. Defaults to 5 minutes. */
  intervalMs?: number;
  /** Maximum age of a cached browser position. Defaults to 5 minutes. */
  maxAgeMs?: number;
  /** Source reported to M-ID. Defaults to 'sdk'. */
  source?: 'sdk' | 'native';
  /** Custom provider, e.g. a React Native background-location module. */
  provider?: () => Promise<RecoveryLocationSample>;
}

/** Tokens returned by the token endpoint. */
export interface TokenSet {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
  /** Absolute epoch-ms expiry computed from expires_in. */
  expires_at: number;
}

/** Standard OIDC UserInfo claims (plus custom M-ID claims). */
export interface UserInfo {
  sub: string;
  name?: string;
  preferred_username?: string;
  email?: string;
  email_verified?: boolean;
  picture?: string;
  phone_number?: string;
  phone_number_verified?: boolean;
  [claim: string]: unknown;
}

/** Storage adapter for tokens. Implement this for secure platform storage. */
export interface TokenStorage {
  get(): TokenSet | null | Promise<TokenSet | null>;
  set(tokens: TokenSet | null): void | Promise<void>;
}

/** OIDC discovery document (subset used by this SDK). */
export interface OIDCConfiguration {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  end_session_endpoint?: string;
  revocation_endpoint?: string;
  jwks_uri: string;
  scopes_supported?: string[];
  response_types_supported?: string[];
  subject_types_supported?: string[];
  id_token_signing_alg_values_supported?: string[];
}

/** Options for an authorization request. */
export interface AuthorizeOptions {
  scopes?: string[];
  state?: string;
  nonce?: string;
  /** Extra query parameters (e.g. prompt, login_hint, ui_locales). */
  extraParams?: Record<string, string>;
  /** Skip the redirect and return the URL. */
  redirect?: boolean;
}

/** Options for sign-out. */
export interface SignOutOptions {
  postLogoutRedirectUri?: string;
  redirect?: boolean;
}

/** Error thrown by the SDK. */
export class MaskIdError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'MaskIdError';
  }
}
