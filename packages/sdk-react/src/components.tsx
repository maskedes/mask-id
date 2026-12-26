'use client';

import { useEffect, type ReactNode } from 'react';
import { useMaskId } from './hooks.js';

export interface RequireAuthProps {
  children: ReactNode;
  fallback?: ReactNode;
  /** Custom redirect when unauthenticated. Defaults to signIn(). */
  redirectTo?: string;
}

/** Render children only when authenticated. */
export function RequireAuth({ children, fallback, redirectTo }: RequireAuthProps) {
  const { ready, isAuthenticated, signIn } = useMaskId();

  useEffect(() => {
    if (ready && !isAuthenticated && redirectTo) {
      void signIn();
    }
  }, [ready, isAuthenticated, redirectTo, signIn]);

  if (!ready) return <>{fallback ?? null}</>;
  if (!isAuthenticated) return <>{fallback ?? null}</>;
  return <>{children}</>;
}

export interface SignInButtonProps {
  children?: ReactNode;
  className?: string;
  scopes?: string[];
  prompt?: string;
}

/** Button that starts the M-ID sign-in flow. */
export function SignInButton({ children = 'Sign in with M-ID', className, scopes, prompt }: SignInButtonProps) {
  const { signIn } = useMaskId();
  return (
    <button type="button" className={className} onClick={() => void signIn({ scopes, extraParams: prompt ? { prompt } : undefined })}>
      {children}
    </button>
  );
}

/** Button that signs the user out. */
export function SignOutButton({ children = 'Sign out', className }: { children?: ReactNode; className?: string }) {
  const { signOut } = useMaskId();
  return (
    <button type="button" className={className} onClick={() => void signOut()}>
      {children}
    </button>
  );
}
