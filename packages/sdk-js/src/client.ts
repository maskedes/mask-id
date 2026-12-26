import { discover } from './discovery.js';
import { generatePkcePair, randomString } from './pkce.js';
import { MemoryTokenStorage } from './storage.js';
import {
  MaskIdError,
  type AuthorizeOptions,
  type MaskIdConfig,
  type OIDCConfiguration,
  type RecoveryLocationSample,
  type SignOutOptions,
  type TokenSet,
  type UserInfo,
} from './types.js';

const PKCE_KEY = 'maskid.pkce';
const STATE_KEY = 'maskid.state';
const NONCE_KEY = 'maskid.nonce';
const RECOVERY_LOCATION_KEY = 'maskid.recovery-location.last';

/** Framework-agnostic OIDC client for M-ID (Authorization Code + PKCE). */
export class MaskIdClient {
  private readonly fetchImpl: typeof fetch;
  private readonly scopes: string[];
  private config: OIDCConfiguration | null = null;
  private tokens: TokenSet | null = null;
  private refreshPromise: Promise<TokenSet> | null = null;
  private readonly storage: NonNullable<MaskIdConfig['tokenStorage']>;
  private readonly listeners = new Set<(tokens: TokenSet | null) => void>();
  private readonly recoveryLocation: NonNullable<MaskIdConfig['recoveryLocation']>;
  private recoveryCapturePromise: Promise<void> | null = null;

  constructor(private readonly options: MaskIdConfig) {
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.scopes = options.scopes ?? ['openid', 'profile', 'email'];
    this.storage = options.tokenStorage ?? new MemoryTokenStorage();
    this.recoveryLocation = options.recoveryLocation ?? {};
  }

  /** Load OIDC discovery metadata and stored tokens. Call before other methods. */
  async init(): Promise<void> {
    this.config = await discover(this.options.issuer, this.fetchImpl);
    this.tokens = await this.storage.get();
    if (this.tokens && this.recoveryLocation.enabled) {
      void this.captureRecoveryLocation().catch(() => undefined);
    }
  }

  /** Get the discovery document, initializing if needed. */
  async getConfig(): Promise<OIDCConfiguration> {
    if (!this.config) await this.init();
    return this.config!;
  }

  /** Register a callback for token changes. */
  onTokensChanged(listener: (tokens: TokenSet | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async setTokens(tokens: TokenSet | null): Promise<void> {
    this.tokens = tokens;
    await this.storage.set(tokens);
    for (const listener of this.listeners) listener(tokens);
    if (tokens && this.recoveryLocation.enabled) {
      void this.captureRecoveryLocation().catch(() => undefined);
    }
  }

  /** Build the authorization URL and persist PKCE/state/nonce for the callback. */
  async getAuthorizationUrl(options: AuthorizeOptions = {}): Promise<string> {
    const config = await this.getConfig();
    const { verifier, challenge } = await generatePkcePair();
    const state = options.state ?? randomString();
    const nonce = options.nonce ?? randomString();

    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(PKCE_KEY, verifier);
      window.sessionStorage.setItem(STATE_KEY, state);
      window.sessionStorage.setItem(NONCE_KEY, nonce);
    }

    const params = new URLSearchParams({
      client_id: this.options.clientId,
      redirect_uri: this.options.redirectUri,
      response_type: 'code',
      scope: (options.scopes ?? this.scopes).join(' '),
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    for (const [key, value] of Object.entries(options.extraParams ?? {})) {
      params.set(key, value);
    }
    return `${config.authorization_endpoint}?${params.toString()}`;
  }

  /** Redirect the browser to the M-ID sign-in page. */
  async signIn(options: AuthorizeOptions = {}): Promise<void> {
    const url = await this.getAuthorizationUrl({ ...options, redirect: false });
    if (typeof window === 'undefined') {
      throw new MaskIdError('signIn requires a browser environment', 'no_browser');
    }
    window.location.assign(url);
  }

  /** Exchange an authorization code for tokens. Call on your callback page. */
  async handleCallback(url?: string): Promise<TokenSet> {
    const target = new URL(url ?? (typeof window !== 'undefined' ? window.location.href : ''));
    const code = target.searchParams.get('code');
    const error = target.searchParams.get('error');
    if (error) {
      throw new MaskIdError(
        target.searchParams.get('error_description') ?? error,
        'authorization_failed',
      );
    }
    if (!code) throw new MaskIdError('Missing authorization code', 'missing_code');

    let storedState: string | null = null;
    let verifier: string | null = null;
    let nonce: string | null = null;
    if (typeof window !== 'undefined') {
      storedState = window.sessionStorage.getItem(STATE_KEY);
      verifier = window.sessionStorage.getItem(PKCE_KEY);
      nonce = window.sessionStorage.getItem(NONCE_KEY);
      window.sessionStorage.removeItem(STATE_KEY);
      window.sessionStorage.removeItem(PKCE_KEY);
      window.sessionStorage.removeItem(NONCE_KEY);
    }
    const state = target.searchParams.get('state');
    if (storedState && state !== storedState) {
      throw new MaskIdError('State mismatch — possible CSRF', 'state_mismatch');
    }
    if (!verifier) throw new MaskIdError('PKCE verifier missing — restart sign-in', 'missing_verifier');

    return this.exchangeCode(code, verifier, nonce ?? undefined);
  }

  /**
   * Exchange a code with explicitly supplied PKCE values. Useful for React
   * Native or custom storage where sessionStorage is unavailable.
   */
  async exchangeCode(code: string, verifier: string, nonce?: string): Promise<TokenSet> {
    const config = await this.getConfig();
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.options.redirectUri,
      code_verifier: verifier,
      client_id: this.options.clientId,
    });
    const response = await this.fetchImpl(config.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!response.ok) {
      throw new MaskIdError(
        `Token exchange failed (${response.status}): ${await response.text()}`,
        'token_exchange_failed',
        response.status,
      );
    }
    const raw = (await response.json()) as Omit<TokenSet, 'expires_at'>;
    const tokens = this.normalize(raw);
    await this.setTokens(tokens);

    if (tokens.id_token && nonce) {
      try {
        const payload = JSON.parse(atob(tokens.id_token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')));
        if (payload.nonce && payload.nonce !== nonce) {
          await this.setTokens(null);
          throw new MaskIdError('ID token nonce mismatch', 'nonce_mismatch');
        }
      } catch (err) {
        if (err instanceof MaskIdError) throw err;
      }
    }
    return tokens;
  }

  private normalize(raw: Omit<TokenSet, 'expires_at'>): TokenSet {
    return { ...raw, expires_at: Date.now() + raw.expires_in * 1000 };
  }

  /** Return a valid access token, refreshing proactively if near expiry. */
  async getAccessToken(): Promise<string | null> {
    if (!this.tokens) return null;
    if (this.tokens.expires_at - Date.now() < 30_000 && this.tokens.refresh_token) {
      return (await this.refresh()).access_token;
    }
    return this.tokens.access_token;
  }

  /** Rotate the refresh token. Concurrent calls share one request. */
  async refresh(): Promise<TokenSet> {
    if (this.refreshPromise) return this.refreshPromise;
    if (!this.tokens?.refresh_token) {
      throw new MaskIdError('No refresh token available', 'no_refresh_token');
    }
    this.refreshPromise = (async () => {
      const config = await this.getConfig();
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.tokens!.refresh_token!,
        client_id: this.options.clientId,
      });
      const response = await this.fetchImpl(config.token_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!response.ok) {
        await this.setTokens(null);
        throw new MaskIdError(
          `Refresh failed (${response.status}): ${await response.text()}`,
          'refresh_failed',
          response.status,
        );
      }
      const tokens = this.normalize((await response.json()) as Omit<TokenSet, 'expires_at'>);
      await this.setTokens(tokens);
      return tokens;
    })();
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  /** Fetch profile claims from the UserInfo endpoint. */
  async getUserInfo(): Promise<UserInfo> {
    const accessToken = await this.getAccessToken();
    if (!accessToken) throw new MaskIdError('Not authenticated', 'not_authenticated');
    const config = await this.getConfig();
    const response = await this.fetchImpl(config.userinfo_endpoint, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      throw new MaskIdError(
        `UserInfo failed (${response.status})`,
        'userinfo_failed',
        response.status,
      );
    }
    return (await response.json()) as UserInfo;
  }

  /**
   * Send one coarse recovery check-in to M-ID. The server opt-in is checked
   * before any location permission is requested. Coordinates are rounded to
   * two decimals in the browser; precise positions are never transmitted.
   */
  async captureRecoveryLocation(force = false): Promise<void> {
    if (!this.recoveryLocation.enabled) return;
    if (this.recoveryCapturePromise) return this.recoveryCapturePromise;
    this.recoveryCapturePromise = this.performRecoveryLocationCapture(force);
    try {
      return await this.recoveryCapturePromise;
    } finally {
      this.recoveryCapturePromise = null;
    }
  }

  private async performRecoveryLocationCapture(force: boolean): Promise<void> {
    const now = Date.now();
    const interval = this.recoveryLocation.intervalMs ?? 5 * 60 * 1000;
    if (!force && typeof localStorage !== 'undefined') {
      const last = Number(localStorage.getItem(RECOVERY_LOCATION_KEY) ?? 0);
      if (last && now - last < interval) return;
    }

    const accessToken = await this.getAccessToken();
    if (!accessToken) return;
    const endpoint = `${this.options.issuer.replace(/\/$/, '')}/api/security/location-history`;
    const authHeaders = { Authorization: `Bearer ${accessToken}` };

    const settingsResponse = await this.fetchImpl(endpoint, {
      headers: authHeaders,
      credentials: 'include',
    });
    if (!settingsResponse.ok) {
      throw new MaskIdError(
        `Recovery location settings unavailable (${settingsResponse.status})`,
        'location_settings_failed',
        settingsResponse.status,
      );
    }
    const settings = (await settingsResponse.json()) as { autoLocationEnabled?: boolean };
    if (settings.autoLocationEnabled !== true) return;

    const sample = this.recoveryLocation.provider
      ? await this.recoveryLocation.provider()
      : await this.readBrowserLocation(this.recoveryLocation.maxAgeMs ?? 5 * 60 * 1000);
    const cell = `geo:${sample.latitude.toFixed(2)}:${sample.longitude.toFixed(2)}`;

    const response = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        cell,
        label: sample.label ?? this.recoveryLocation.label ?? 'Recent location',
        source: this.recoveryLocation.source ?? 'sdk',
      }),
    });
    if (!response.ok) {
      throw new MaskIdError(
        `Recovery location update failed (${response.status})`,
        'location_update_failed',
        response.status,
      );
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RECOVERY_LOCATION_KEY, String(now));
    }
  }

  private async readBrowserLocation(maxAgeMs: number): Promise<RecoveryLocationSample> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      throw new MaskIdError('Geolocation is unavailable', 'location_unavailable');
    }
    const position = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 10_000,
        maximumAge: maxAgeMs,
      });
    });
    return {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    };
  }

  /** Revoke a token (access or refresh). */
  async revoke(token?: string): Promise<void> {
    const config = await this.getConfig();
    const target = token ?? this.tokens?.refresh_token ?? this.tokens?.access_token;
    if (!target) return;
    const body = new URLSearchParams({
      token: target,
      client_id: this.options.clientId,
    });
    await this.fetchImpl(config.revocation_endpoint ?? `${config.issuer}/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
  }

  /** Clear local tokens and redirect to end-session. */
  async signOut(options: SignOutOptions = {}): Promise<void> {
    const idTokenHint = this.tokens?.id_token;
    await this.revoke();
    await this.setTokens(null);
    const config = await this.getConfig();
    const postLogout = options.postLogoutRedirectUri ?? this.options.postLogoutRedirectUri;
    if (options.redirect === false || !config.end_session_endpoint || typeof window === 'undefined') {
      return;
    }
    const url = new URL(config.end_session_endpoint);
    if (postLogout) url.searchParams.set('post_logout_redirect_uri', postLogout);
    if (idTokenHint) url.searchParams.set('id_token_hint', idTokenHint);
    window.location.assign(url.toString());
  }

  /** Current token set (may be null). */
  getTokens(): TokenSet | null {
    return this.tokens;
  }

  /** Whether the user appears to be authenticated. */
  isAuthenticated(): boolean {
    return Boolean(this.tokens && this.tokens.expires_at > Date.now());
  }

  /** Clear local tokens without contacting the server. */
  async clearTokens(): Promise<void> {
    await this.setTokens(null);
  }
}
