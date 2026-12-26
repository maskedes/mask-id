'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { liveApi } from '@/lib/api';
import {
  usePreferences,
  type PreferredTheme,
} from '@/lib/preferences';
import ManagementNav from '../ManagementNav';

const INTEREST_OPTIONS = [
  'Technology',
  'Design',
  'Fashion',
  'Music',
  'Gaming',
  'Travel',
  'Sports',
  'Health',
  'Business',
  'Education',
];

interface AccountInfo {
  user: {
    display_name: string | null;
    birth_date: string | null;
    picture_url: string | null;
    email_verified_at: string | null;
    phone_verified_at: string | null;
    created_at?: string;
    last_seen_at?: string;
  };
  identities: Array<{ type: string; value: string; verified_at: string | null }>;
  mfa: { totpEnabled: boolean };
}

interface SessionsInfo {
  sessions?: Array<{ id: string }>;
}

const SHORTCUTS = [
  { keys: 'Ctrl / ⌘ + K', action: 'Open command menu' },
  { keys: 'Ctrl / ⌘ + N', action: 'New sign-in request' },
  { keys: 'Ctrl / ⌘ + ,', action: 'Open settings' },
  { keys: 'Esc', action: 'Close dialogs' },
];

export default function PreferencesPage() {
  const { preferences, ready, saving, error, setPreference, formatDate } = usePreferences();
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [deviceCount, setDeviceCount] = useState<number | null>(null);
  const [now, setNow] = useState('');

  useEffect(() => {
    setNow(new Date().toISOString());
    const timer = window.setInterval(() => setNow(new Date().toISOString()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    liveApi<AccountInfo>('/api/account')
      .then((data) => {
        if (active) setAccount(data);
      })
      .catch(() => undefined);
    liveApi<SessionsInfo>('/api/sessions')
      .then((data) => {
        if (active) setDeviceCount(data.sessions?.length ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const email = account?.identities.find((item) => item.type === 'email');
  const phone = account?.identities.find((item) => item.type === 'phone');
  const membership =
    email?.verified_at || account?.user.email_verified_at ? 'Verified' : 'Unverified';

  function toggleInterest(interest: string) {
    const next = preferences.contentInterests.includes(interest)
      ? preferences.contentInterests.filter((item) => item !== interest)
      : [...preferences.contentInterests, interest];
    setPreference('contentInterests', next);
  }

  return (
    <div className="card">
      <ManagementNav current="preferences" />
      <h1>Settings</h1>
      <p>
        These settings follow your M-ID account across devices. Changes apply as soon as
        you make them and are saved automatically.
      </p>

      {!ready && <p className="muted">Loading your settings…</p>}
      {error && <p className="error">{error}</p>}

      <div className="settings-layout">
        <aside className="settings-sidebar" aria-label="Settings sections">
          <a href="#settings-account" className="active">My Account</a>
          <a href="#settings-notifications">Notifications</a>
          <a href="#settings-security">Security &amp; Access</a>
          <Link href="/developer">API Keys</Link>
          <a href="#settings-shortcuts">Keyboard Shortcuts</a>
        </aside>

        <div className="settings-content">
          <section id="settings-account" className="settings-section">
            <h2>My Account</h2>
            <div className="settings-summary">
              <div><span>Display name</span><strong>{account?.user.display_name || '—'}</strong></div>
              <div><span>M-ID</span><strong>{email?.value || '—'}{email?.verified_at ? ' · Verified' : ''}</strong></div>
              <div><span>Phone</span><strong>{phone?.value || '—'}{phone?.verified_at ? ' · Verified' : ''}</strong></div>
              <div><span>Birth date</span><strong>{account?.user.birth_date ? formatDate(account.user.birth_date, { dateOnly: true }) : '—'}</strong></div>
              <div><span>Account created</span><strong>{account?.user.created_at ? formatDate(account.user.created_at, { dateOnly: true }) : '—'}</strong></div>
              <div><span>Last sign-in</span><strong>{account?.user.last_seen_at ? formatDate(account.user.last_seen_at) : '—'}</strong></div>
              <div><span>Membership status</span><strong>{membership}</strong></div>
              <div><span>Connected devices</span><strong>{deviceCount ?? '—'}</strong></div>
              <div><span>Time zone</span><strong>{preferences.timeZone === 'auto' ? 'Follow my device' : preferences.timeZone}</strong></div>
              <div><span>Language</span><strong>{preferences.language === 'auto' ? 'Follow my device' : preferences.language}</strong></div>
            </div>
          </section>

          <section id="settings-notifications" className="settings-section">
            <h2>Notifications</h2>
            <label className="check-row" htmlFor="prefEmailNotifications">
              <input
                id="prefEmailNotifications"
                type="checkbox"
                checked={preferences.emailNotifications}
                onChange={(event) => setPreference('emailNotifications', event.target.checked)}
              />
              <span>Receive account and security messages at your M-ID</span>
            </label>
            <label className="check-row" htmlFor="prefSignInAlerts">
              <input
                id="prefSignInAlerts"
                type="checkbox"
                checked={preferences.signInAlerts}
                onChange={(event) => setPreference('signInAlerts', event.target.checked)}
              />
              <span>Show an alert when a new device signs in</span>
            </label>
          </section>

          <section className="settings-section">
            <h2>Appearance</h2>
            <label htmlFor="prefTheme">Theme</label>
            <select
              id="prefTheme"
              value={preferences.theme}
              onChange={(event) => setPreference('theme', event.target.value as PreferredTheme)}
            >
              <option value="light">Light</option>
              <option value="dark">Dark</option>
              <option value="system">Follow my device</option>
            </select>
            <label className="check-row" htmlFor="prefCompact">
              <input
                id="prefCompact"
                type="checkbox"
                checked={preferences.compactDashboard}
                onChange={(event) => setPreference('compactDashboard', event.target.checked)}
              />
              <span>Compact dashboard</span>
            </label>
            <p className="field-note">Compact mode reduces spacing across your dashboards.</p>
          </section>

          <section className="settings-section">
            <h2>Content preferences</h2>
            <p className="muted">Choose the topics you care about. These shape your dashboard.</p>
            <div className="interest-grid">
              {INTEREST_OPTIONS.map((interest) => {
                const selected = preferences.contentInterests.includes(interest);
                return (
                  <button
                    type="button"
                    key={interest}
                    className={`interest-chip ${selected ? 'selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() => toggleInterest(interest)}
                  >
                    {interest}
                  </button>
                );
              })}
            </div>
          </section>

          <section id="settings-security" className="settings-section">
            <h2>Security &amp; Access</h2>
            <div className="settings-summary">
              <div><span>Two-factor authentication</span><strong>{account?.mfa.totpEnabled ? 'Enabled' : 'Not enabled'}</strong></div>
              <div><span>Security questions</span><strong>Managed by MIRP recovery</strong></div>
              <div><span>Recent account activity</span><strong>{formatDate(now)}</strong></div>
            </div>
            <Link href="/account/security" className="button secondary">Open Security &amp; safety</Link>
          </section>

          <section id="settings-shortcuts" className="settings-section">
            <h2>Keyboard Shortcuts</h2>
            <div className="settings-summary">
              {SHORTCUTS.map((shortcut) => (
                <div key={shortcut.action}>
                  <span>{shortcut.action}</span>
                  <strong>{shortcut.keys}</strong>
                </div>
              ))}
            </div>
          </section>

          <h2>Live preview</h2>
          <div className="grid-stats">
            <div className="stat">
              <div className="stat-label">Current date and time</div>
              <div className="stat-value" style={{ fontSize: 18 }}>{formatDate(now)}</div>
            </div>
          </div>
          <p className="hash-status safe" aria-live="polite">
            {saving ? 'Saving your settings…' : 'Settings are saved to your M-ID account.'}
          </p>
        </div>
      </div>
    </div>
  );
}
