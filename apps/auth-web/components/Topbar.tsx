'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { liveApi } from '@/lib/api';

interface SessionResponse {
  authenticated: boolean;
  user: {
    display_name: string | null;
    first_name: string | null;
    second_name: string | null;
    picture_url: string | null;
  } | null;
}

type AuthState = 'loading' | 'signed-in' | 'signed-out';

/** Top navigation that shows Sign in only while there is no active M-ID session. */
export default function Topbar() {
  const [auth, setAuth] = useState<AuthState>('loading');
  const [user, setUser] = useState<SessionResponse['user']>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const session = await liveApi<SessionResponse>('/api/session');
      setUser(session.user ?? null);
      setAuth(session.authenticated ? 'signed-in' : 'signed-out');
    } catch {
      setUser(null);
      setAuth('signed-out');
    }
  }, []);

  useEffect(() => {
    void load();
    function onAccountUpdated() {
      void load();
    }
    function onFocus() {
      void load();
    }
    window.addEventListener('m-id:account-updated', onAccountUpdated);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('m-id:account-updated', onAccountUpdated);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  useEffect(() => {
    setImageFailed(false);
  }, [user?.picture_url]);

  const name =
    [user?.first_name, user?.second_name].filter(Boolean).join(' ') ||
    user?.display_name ||
    'Your M-ID';
  const initial = name.trim().charAt(0).toUpperCase() || 'M';
  const picture = user?.picture_url && !imageFailed ? user.picture_url : '';
  const signedIn = auth === 'signed-in';

  return (
    <header className="topbar">
      <Link href="/" className="brand" aria-label="M-ID home">
        <svg
          className="brand-logo"
          viewBox="0 0 1814 762"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <image href="/m-id-logo-transparent.png" x="-34" y="-546" width="2000" height="2000" />
        </svg>
      </Link>
      <div className="topbar-nav">
        <nav>
          <Link href="/admin">Admin</Link>
          <Link href="/developer">Developer</Link>
          <Link href="/restore">Restore</Link>
        </nav>
        {signedIn ? (
          <Link
            href="/account"
            className="profile-avatar"
            aria-label="Open M-ID Management"
            title={name}
          >
            {picture ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={picture} alt="" onError={() => setImageFailed(true)} />
            ) : (
              <span>{initial}</span>
            )}
          </Link>
        ) : (
          <Link href="/login" className="nav-signin">Sign in</Link>
        )}
      </div>
    </header>
  );
}
