'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

type LinkStatus = 'pending' | 'approved' | 'claimed' | 'expired';

export default function LinkDevice() {
  const params = useSearchParams();
  const code = (params.get('code') ?? '').toUpperCase();
  const [status, setStatus] = useState<LinkStatus>('pending');
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!code) return;
    let active = true;
    const check = async () => {
      const response = await fetch(`/api/device-link/${code}`, { cache: 'no-store' }).catch(
        () => null,
      );
      if (!active || !response?.ok) return;
      const data = (await response.json().catch(() => null)) as { status?: LinkStatus } | null;
      if (data?.status) setStatus(data.status);
    };
    void check();
    const timer = window.setInterval(check, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [code]);

  useEffect(() => {
    fetch('/api/account', { credentials: 'same-origin' })
      .then((response) => setSignedIn(response.ok))
      .catch(() => setSignedIn(false));
  }, []);

  async function approve() {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(`/api/device-link/${code}/approve`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await response.json().catch(() => null)) as { status?: LinkStatus } | null;
      if (!response.ok) throw new Error('Could not approve this code.');
      setStatus(data?.status ?? 'approved');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not approve this code.');
    } finally {
      setBusy(false);
    }
  }

  async function claim() {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(`/api/device-link/${code}/claim`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await response.json().catch(() => null)) as { returnTo?: string } | null;
      if (!response.ok) throw new Error('That code is not approved yet.');
      window.location.href = data?.returnTo ?? '/account';
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not sign in this device.');
      setBusy(false);
    }
  }

  if (!code) {
    return (
      <div className="card narrow">
        <h1>Link a device</h1>
        <p>Open the link shown on the new device, or enter its code there.</p>
        <p className="muted">
          Back to <Link href="/login">sign in</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="card narrow">
      <h1>Link a device</h1>
      <p className="muted">Code</p>
      <p className="device-link-code">{code}</p>

      {signedIn === true && status === 'pending' && (
        <>
          <p>Approve this code only if you just asked to sign in on another device.</p>
          <button type="button" onClick={approve} disabled={busy}>
            {busy ? 'Approving…' : 'Approve this device'}
          </button>
        </>
      )}

      {signedIn === false && status !== 'approved' && status !== 'claimed' && (
        <p>
          Open this page on a device where you are already signed in to approve it. You can{' '}
          <Link href={`/login?return_to=${encodeURIComponent(`/link?code=${code}`)}`}>sign in here</Link>{' '}
          instead.
        </p>
      )}

      {status === 'approved' && (
        <>
          <p>The code was approved. Continue on this device to finish signing in.</p>
          <button type="button" onClick={claim} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in on this device'}
          </button>
        </>
      )}

      {status === 'claimed' && <p>This code was already used.</p>}
      {status === 'expired' && (
        <p>
          This code expired. Go back to the new device and start again.
        </p>
      )}
      {message && <p className="error">{message}</p>}
    </div>
  );
}
