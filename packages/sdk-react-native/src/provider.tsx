'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Linking } from 'react-native';
import {
  MaskIdClient,
  generatePkcePair,
  randomString,
  type AuthorizeOptions,
  type MaskIdConfig,
  type SignOutOptions,
  type TokenSet,
  type TokenStorage,
  type UserInfo,
} from '@mask-id/sdk-js';
import { SecureTokenStorage, type SecureStoreAdapter } from './storage.js';

const PKCE_KEY = 'maskid.pkce';
const STATE_KEY = 'maskid.state';
const NONCE_KEY = 'maskid.nonce';

export interface MaskIdNativeContextValue {
  ready: boolean;
  isAuthenticated: boolean;
  tokens: TokenSet | null;
  user: UserInfo | null;
  error: Error | null;
  signIn: (options?: AuthorizeOptions) => Promise<string>;
  handleCallbackUrl: (url: string) => Promise<boolean>;
  signOut: (options?: SignOutOptions) => Promise<void>;
  refresh: () => Promise<void>;
  getUserInfo: () => Promise<UserInfo>;
  getAccessToken: () => Promise<string | null>;
  captureRecoveryLocation: (force?: boolean) => Promise<void>;
}

const MaskIdNativeContext = createContext<MaskIdNativeContextValue | null>(null);

export interface MaskIdNativeProviderProps {
  config: MaskIdConfig & { redirectUri: string };
  children: ReactNode;
  /** Keychain-backed adapter. Never use AsyncStorage for tokens. */
  secureStore: SecureStoreAdapter;
  /** Persist PKCE state across app restarts. Uses secureStore if omitted. */
  transactionStore?: SecureStoreAdapter;
  autoFetchUser?: boolean;
  onError?: (error: Error) => void;
}

export function MaskIdNativeProvider({
  config,
  children,
  secureStore,
  transactionStore,
  autoFetchUser = true,
  onError,
}: MaskIdNativeProviderProps) {
  const txStore = transactionStore ?? secureStore;
  const client = useMemo(() => {
    const tokenStorage: TokenStorage = new SecureTokenStorage(secureStore);
    return new MaskIdClient({ ...config, tokenStorage });
  }, [config, secureStore]);
  const [ready, setReady] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [tokens, setTokens] = useState<TokenSet | null>(null);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const reportError = useCallback(
    (err: unknown) => {
      const normalized = err instanceof Error ? err : new Error(String(err));
      setError(normalized);
      onError?.(normalized);
    },
    [onError],
  );

  const readTransaction = useCallback(async () => {
    const [verifier, state, nonce] = await Promise.all([
      txStore.getItem(PKCE_KEY),
      txStore.getItem(STATE_KEY),
      txStore.getItem(NONCE_KEY),
    ]);
    if (!verifier || !state || !nonce) return null;
    return { verifier, state, nonce };
  }, [txStore]);

  const clearTransaction = useCallback(async () => {
    await Promise.all([
      txStore.deleteItem(PKCE_KEY),
      txStore.deleteItem(STATE_KEY),
      txStore.deleteItem(NONCE_KEY),
    ]);
  }, [txStore]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await client.init();
        const saved = await client.getTokens();
        if (!active) return;
        setTokens(saved);
        setIsAuthenticated(client.isAuthenticated());
        if (autoFetchUser && client.isAuthenticated()) {
          const info = await client.getUserInfo();
          if (active) setUser(info);
        }
      } catch (err) {
        if (active) reportError(err);
      } finally {
        if (active) setReady(true);
      }
    })();
    const unsubscribe = client.onTokensChanged((next) => {
      if (!active) return;
      setTokens(next);
      setIsAuthenticated(Boolean(next && next.expires_at > Date.now()));
    });
    return () => { active = false; unsubscribe(); };
  }, [client, autoFetchUser, reportError]);

  const signIn = useCallback(async (options: AuthorizeOptions = {}) => {
    try {
      const configDoc = await client.getConfig();
      const { verifier, challenge } = await generatePkcePair();
      const state = options.state ?? randomString();
      const nonce = options.nonce ?? randomString();
      await Promise.all([
        txStore.setItem(PKCE_KEY, verifier),
        txStore.setItem(STATE_KEY, state),
        txStore.setItem(NONCE_KEY, nonce),
      ]);

      const url = new URL(configDoc.authorization_endpoint);
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', config.redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', (options.scopes ?? config.scopes ?? ['openid', 'profile', 'email']).join(' '));
      url.searchParams.set('state', state);
      url.searchParams.set('nonce', nonce);
      url.searchParams.set('code_challenge', challenge);
      url.searchParams.set('code_challenge_method', 'S256');
      for (const [key, value] of Object.entries(options.extraParams ?? {})) url.searchParams.set(key, value);

      const authUrl = url.toString();
      if (!(await Linking.canOpenURL(authUrl))) throw new Error('Cannot open authorization URL');
      await Linking.openURL(authUrl);
      return authUrl;
    } catch (err) {
      reportError(err);
      throw err;
    }
  }, [client, config, txStore, reportError]);

  const handleCallbackUrl = useCallback(async (url: string): Promise<boolean> => {
    try {
      const parsed = new URL(url);
      if (!parsed.searchParams.has('code') && !parsed.searchParams.has('error')) return false;
      const error = parsed.searchParams.get('error');
      if (error) throw new Error(parsed.searchParams.get('error_description') ?? error);

      const transaction = await readTransaction();
      if (!transaction) throw new Error('No pending sign-in transaction');
      const returnedState = parsed.searchParams.get('state');
      if (returnedState !== transaction.state) throw new Error('State mismatch — possible CSRF');
      const code = parsed.searchParams.get('code');
      if (!code) throw new Error('Missing authorization code');

      await client.exchangeCode(code, transaction.verifier, transaction.nonce);
      await clearTransaction();
      setTokens(client.getTokens());
      setIsAuthenticated(client.isAuthenticated());
      if (autoFetchUser) setUser(await client.getUserInfo());
      return true;
    } catch (err) {
      reportError(err);
      return false;
    }
  }, [client, readTransaction, clearTransaction, autoFetchUser, reportError]);

  const signOut = useCallback(async (options?: SignOutOptions) => {
    await client.signOut({ ...options, redirect: false });
    setUser(null);
    await clearTransaction();
  }, [client, clearTransaction]);

  const refresh = useCallback(async () => {
    try { await client.refresh(); } catch (err) { reportError(err); }
  }, [client, reportError]);

  const getUserInfo = useCallback(async () => {
    const info = await client.getUserInfo();
    setUser(info);
    return info;
  }, [client]);

  const getAccessToken = useCallback(() => client.getAccessToken(), [client]);
  const captureRecoveryLocation = useCallback(
    (force = false) => client.captureRecoveryLocation(force),
    [client],
  );

  const value = useMemo<MaskIdNativeContextValue>(
    () => ({ ready, isAuthenticated, tokens, user, error, signIn, handleCallbackUrl, signOut, refresh, getUserInfo, getAccessToken, captureRecoveryLocation }),
    [ready, isAuthenticated, tokens, user, error, signIn, handleCallbackUrl, signOut, refresh, getUserInfo, getAccessToken, captureRecoveryLocation],
  );

  return <MaskIdNativeContext.Provider value={value}>{children}</MaskIdNativeContext.Provider>;
}

export function useMaskIdNative(): MaskIdNativeContextValue {
  const context = useContext(MaskIdNativeContext);
  if (!context) throw new Error('useMaskIdNative must be used within <MaskIdNativeProvider>');
  return context;
}
