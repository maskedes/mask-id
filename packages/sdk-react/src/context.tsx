'use client';

import { createContext, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MaskIdClient, type AuthorizeOptions, type MaskIdConfig, type SignOutOptions, type TokenSet, type UserInfo } from '@mask-id/sdk-js';

export interface MaskIdContextValue {
  client: MaskIdClient;
  ready: boolean;
  isAuthenticated: boolean;
  tokens: TokenSet | null;
  user: UserInfo | null;
  error: Error | null;
  signIn: (options?: AuthorizeOptions) => Promise<void>;
  signOut: (options?: SignOutOptions) => Promise<void>;
  refresh: () => Promise<void>;
  getUserInfo: () => Promise<UserInfo>;
  getAccessToken: () => Promise<string | null>;
  captureRecoveryLocation: (force?: boolean) => Promise<void>;
}

export const MaskIdContext = createContext<MaskIdContextValue | null>(null);

export interface MaskIdProviderProps {
  config: MaskIdConfig;
  children: ReactNode;
  /** Automatically detect and handle the OAuth callback on mount. */
  autoHandleCallback?: boolean;
  /** Automatically load UserInfo when authenticated. */
  autoFetchUser?: boolean;
  /** Route to navigate to after callback (defaults to current path). */
  callbackRedirect?: string;
  onError?: (error: Error) => void;
}

export function MaskIdProvider({
  config,
  children,
  autoHandleCallback = true,
  autoFetchUser = true,
  callbackRedirect,
  onError,
}: MaskIdProviderProps) {
  const client = useMemo(() => new MaskIdClient(config), [config]);
  const [ready, setReady] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [tokens, setTokens] = useState<TokenSet | null>(null);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const handledCallback = useRef(false);

  const reportError = useCallback(
    (err: unknown) => {
      const normalized = err instanceof Error ? err : new Error(String(err));
      setError(normalized);
      onError?.(normalized);
    },
    [onError],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await client.init();
        if (!active) return;
        setTokens(client.getTokens());
        setIsAuthenticated(client.isAuthenticated());

        const isCallback =
          typeof window !== 'undefined' &&
          (new URLSearchParams(window.location.search).has('code') ||
            new URLSearchParams(window.location.search).has('error'));
        if (isCallback && autoHandleCallback && !handledCallback.current) {
          handledCallback.current = true;
          await client.handleCallback();
          if (!active) return;
          setTokens(client.getTokens());
          setIsAuthenticated(client.isAuthenticated());
          if (callbackRedirect && typeof window !== 'undefined') {
            window.history.replaceState({}, '', callbackRedirect);
          } else if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', window.location.pathname);
          }
        }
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
    return () => {
      active = false;
      unsubscribe();
    };
  }, [client, autoHandleCallback, autoFetchUser, callbackRedirect, reportError]);

  const signIn = useCallback(
    async (options?: AuthorizeOptions) => {
      try {
        await client.signIn(options);
      } catch (err) {
        reportError(err);
      }
    },
    [client, reportError],
  );

  const signOut = useCallback(
    async (options?: SignOutOptions) => {
      try {
        await client.signOut(options);
        setUser(null);
      } catch (err) {
        reportError(err);
      }
    },
    [client, reportError],
  );

  const refresh = useCallback(async () => {
    try {
      await client.refresh();
    } catch (err) {
      reportError(err);
    }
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

  const value = useMemo<MaskIdContextValue>(
    () => ({
      client,
      ready,
      isAuthenticated,
      tokens,
      user,
      error,
      signIn,
      signOut,
      refresh,
      getUserInfo,
      getAccessToken,
      captureRecoveryLocation,
    }),
    [client, ready, isAuthenticated, tokens, user, error, signIn, signOut, refresh, getUserInfo, getAccessToken, captureRecoveryLocation],
  );

  return <MaskIdContext.Provider value={value}>{children}</MaskIdContext.Provider>;
}
