'use client';

import { useEffect } from 'react';

export interface SignInSheetProps {
  open: boolean;
  appName?: string;
  name?: string;
  email?: string;
  scopes?: string[];
  onClose: () => void;
  onAllow: () => void;
}

/** A Google-style account/permission sheet for Continue-with-MASK-ID flows. */
export default function SignInSheet({
  open,
  appName = 'this app',
  name = 'Your M-ID',
  email = 'one account for every app',
  scopes = ['Your name and profile picture', 'Your M-ID'],
  onClose,
  onAllow,
}: SignInSheetProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="sheet-backdrop" onMouseDown={onClose} role="presentation">
      <div
        className="android-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Continue to ${appName}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="sheet-handle" />
        <div className="sheet-body">
          <div className="sheet-kicker">Choose an account</div>
          <h2 style={{ margin: '6px 0 0' }}>Continue to {appName}</h2>
          <p style={{ margin: '4px 0 0', fontSize: 14 }}>
            {appName} will be able to:
          </p>

          <div className="sheet-account">
            <span className="sheet-avatar">{name.slice(0, 1).toUpperCase()}</span>
            <span>
              <strong style={{ display: 'block' }}>{name}</strong>
              <span className="muted">{email}</span>
            </span>
          </div>

          <ul className="sheet-scopes">
            {scopes.map((scope) => <li key={scope}>{scope}</li>)}
          </ul>
          <p className="muted" style={{ fontSize: 12 }}>
            You can review or revoke access any time in your account dashboard.
          </p>

          <div className="sheet-actions">
            <button className="secondary" onClick={onClose}>Cancel</button>
            <button onClick={onAllow}>Allow</button>
          </div>
        </div>
      </div>
    </div>
  );
}
