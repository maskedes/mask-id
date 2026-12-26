'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import SignInSheet from './SignInSheet';

export default function SignInLauncher({
  appName = 'M-ID',
  returnTo = '/onboarding',
}: {
  appName?: string;
  returnTo?: string;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  return (
    <>
      <button className="button" onClick={() => setOpen(true)}>
        Continue with M-ID
      </button>
      <SignInSheet
        open={open}
        appName={appName}
        onClose={() => setOpen(false)}
        onAllow={() => {
          setOpen(false);
          router.push(`/login?return_to=${encodeURIComponent(returnTo)}`);
        }}
      />
    </>
  );
}
