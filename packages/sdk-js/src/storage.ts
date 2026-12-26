import type { TokenSet, TokenStorage } from './types.js';

/** In-memory token storage. Safe for SSR; tokens are lost on reload. */
export class MemoryTokenStorage implements TokenStorage {
  private tokens: TokenSet | null = null;

  get(): TokenSet | null {
    return this.tokens;
  }

  set(tokens: TokenSet | null): void {
    this.tokens = tokens;
  }
}

/** Browser localStorage storage. Prefer a httpOnly cookie for sensitive SPAs. */
export class LocalStorageTokenStorage implements TokenStorage {
  constructor(private readonly key = 'maskid.tokens') {}

  get(): TokenSet | null {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(this.key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as TokenSet;
    } catch {
      return null;
    }
  }

  set(tokens: TokenSet | null): void {
    if (typeof window === 'undefined') return;
    if (tokens) {
      window.localStorage.setItem(this.key, JSON.stringify(tokens));
    } else {
      window.localStorage.removeItem(this.key);
    }
  }
}

/** sessionStorage storage; cleared when the tab closes. */
export class SessionStorageTokenStorage implements TokenStorage {
  constructor(private readonly key = 'maskid.tokens') {}

  get(): TokenSet | null {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(this.key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as TokenSet;
    } catch {
      return null;
    }
  }

  set(tokens: TokenSet | null): void {
    if (typeof window === 'undefined') return;
    if (tokens) {
      window.sessionStorage.setItem(this.key, JSON.stringify(tokens));
    } else {
      window.sessionStorage.removeItem(this.key);
    }
  }
}
