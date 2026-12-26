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
import { ApiError, liveApi } from './api';

export type PreferredLanguage = 'auto' | 'en' | 'fr' | 'es' | 'de' | 'pt';
export type PreferredDateFormat = 'device' | 'ISO' | 'long';
export type PreferredTheme = 'light' | 'dark' | 'system';

export interface UserPreferences {
  language: PreferredLanguage;
  timeZone: string;
  dateFormat: PreferredDateFormat;
  signInAlerts: boolean;
  theme: PreferredTheme;
  compactDashboard: boolean;
  contentInterests: string[];
  emailNotifications: boolean;
}

const STORAGE_KEY = 'm-id:preferences';

const DEFAULTS: UserPreferences = {
  language: 'auto',
  timeZone: 'auto',
  dateFormat: 'device',
  signInAlerts: true,
  theme: 'light',
  compactDashboard: false,
  contentInterests: [],
  emailNotifications: true,
};

interface AccountResponse {
  user: Partial<UserPreferences> & {
    preferred_language?: string;
    preferred_time_zone?: string;
    date_format?: string;
    sign_in_alerts?: boolean;
    theme?: string;
    compact_dashboard?: boolean;
    content_interests?: unknown;
    email_notifications?: boolean;
  };
}

interface PreferencesContextValue {
  preferences: UserPreferences;
  ready: boolean;
  saving: boolean;
  error: string;
  setPreference: <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => void;
  setPreferences: (patch: Partial<UserPreferences>) => void;
  formatDate: (value: string | Date | null | undefined, options?: { dateOnly?: boolean }) => string;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function readLocal(): UserPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<UserPreferences>) };
  } catch {
    return DEFAULTS;
  }
}

function writeLocal(preferences: UserPreferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Storage can be unavailable in private browsing; account persistence still works.
  }
}

function fromAccount(user: AccountResponse['user']): UserPreferences {
  const interests = Array.isArray(user.contentInterests ?? user.content_interests)
    ? (user.contentInterests ?? user.content_interests) as string[]
    : [];
  return {
    language: (user.language ?? user.preferred_language ?? DEFAULTS.language) as PreferredLanguage,
    timeZone: user.timeZone ?? user.preferred_time_zone ?? DEFAULTS.timeZone,
    dateFormat: (user.dateFormat ?? user.date_format ?? DEFAULTS.dateFormat) as PreferredDateFormat,
    signInAlerts: user.signInAlerts ?? user.sign_in_alerts ?? DEFAULTS.signInAlerts,
    theme: (user.theme ?? DEFAULTS.theme) as PreferredTheme,
    compactDashboard: user.compactDashboard ?? user.compact_dashboard ?? DEFAULTS.compactDashboard,
    contentInterests: interests,
    emailNotifications:
      user.emailNotifications ?? user.email_notifications ?? DEFAULTS.emailNotifications,
  };
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferencesState] = useState<UserPreferences>(DEFAULTS);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const loaded = useRef(false);
  const preferencesRef = useRef(preferences);

  useEffect(() => {
    const local = readLocal();
    preferencesRef.current = local;
    setPreferencesState(local);
  }, []);

  useEffect(() => {
    let active = true;
    liveApi<AccountResponse>('/api/account')
      .then((account) => {
        if (!active || loaded.current) return;
        const serverPreferences = fromAccount(account.user ?? {});
        preferencesRef.current = serverPreferences;
        setPreferencesState(serverPreferences);
        writeLocal(serverPreferences);
      })
      .catch(() => {
        if (!active || loaded.current) return;
        const local = readLocal();
        preferencesRef.current = local;
        setPreferencesState(local);
      })
      .finally(() => {
        if (!active) return;
        loaded.current = true;
        setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      try {
        const next = { ...DEFAULTS, ...(JSON.parse(event.newValue) as Partial<UserPreferences>) };
        preferencesRef.current = next;
        setPreferencesState(next);
      } catch {
        // Ignore malformed values from other tabs.
      }
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.lang =
      preferences.language === 'auto' ? navigator.language || 'en' : preferences.language;
  }, [preferences.language]);

  useEffect(() => {
    const root = document.documentElement;
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = preferences.theme === 'system' ? (systemDark ? 'dark' : 'light') : preferences.theme;
    root.dataset.compact = preferences.compactDashboard ? 'true' : 'false';
  }, [preferences.theme, preferences.compactDashboard]);

  const persist = useCallback(async (next: UserPreferences) => {
    setSaving(true);
    setError('');
    try {
      await liveApi('/api/account', {
        method: 'PATCH',
        body: JSON.stringify({
          preferences: {
            language: next.language,
            timeZone: next.timeZone,
            dateFormat: next.dateFormat,
            signInAlerts: next.signInAlerts,
            theme: next.theme,
            compactDashboard: next.compactDashboard,
            contentInterests: next.contentInterests,
            emailNotifications: next.emailNotifications,
          },
        }),
      });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not save your preferences. Please try again.',
      );
    } finally {
      setSaving(false);
    }
  }, []);

  const setPreferences = useCallback(
    (patch: Partial<UserPreferences>) => {
      const next = { ...preferencesRef.current, ...patch };
      preferencesRef.current = next;
      setPreferencesState(next);
      writeLocal(next);
      window.dispatchEvent(new CustomEvent('m-id:preferences', { detail: next }));
      if (loaded.current) void persist(next);
    },
    [persist],
  );

  const setPreference = useCallback(
    <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
      setPreferences({ [key]: value } as Partial<UserPreferences>);
    },
    [setPreferences],
  );

  const formatDate = useCallback(
    (value: string | Date | null | undefined, options: { dateOnly?: boolean } = {}) => {
      if (!value) return '';
      const date = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(date.valueOf())) return '';

      const timeZone = preferences.timeZone === 'auto' ? undefined : preferences.timeZone;

      if (preferences.dateFormat === 'ISO') {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(date);
        const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
        const iso = `${part('year')}-${part('month')}-${part('day')}`;
        if (options.dateOnly) return iso;
        const time = new Intl.DateTimeFormat('en-GB', {
          timeZone,
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(date);
        return `${iso} ${time}`;
      }

      const locale = preferences.language === 'auto' ? undefined : preferences.language;
      return new Intl.DateTimeFormat(locale, {
        timeZone,
        year: 'numeric',
        month: preferences.dateFormat === 'long' ? 'long' : 'short',
        day: 'numeric',
        ...(options.dateOnly
          ? {}
          : { hour: '2-digit' as const, minute: '2-digit' as const }),
      }).format(date);
    },
    [preferences.dateFormat, preferences.language, preferences.timeZone],
  );

  const value = useMemo<PreferencesContextValue>(
    () => ({
      preferences,
      ready,
      saving,
      error,
      setPreference,
      setPreferences,
      formatDate,
    }),
    [error, formatDate, preferences, ready, saving, setPreference, setPreferences],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const context = useContext(PreferencesContext);
  if (!context) {
    throw new Error('usePreferences must be used inside PreferencesProvider');
  }
  return context;
}
