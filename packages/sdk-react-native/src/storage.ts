import type { TokenSet, TokenStorage } from '@mask-id/sdk-js';

/**
 * Secure token storage for React Native. Provide any keychain-backed adapter
 * (e.g. expo-secure-store or react-native-keychain) via the `secureSet` /
 * `secureGet` functions. Never use AsyncStorage for tokens — it is unencrypted.
 */
export interface SecureStoreAdapter {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  deleteItem(key: string): void | Promise<void>;
}

export class SecureTokenStorage implements TokenStorage {
  constructor(
    private readonly adapter: SecureStoreAdapter,
    private readonly key = 'maskid.tokens',
  ) {}

  async get(): Promise<TokenSet | null> {
    const raw = await this.adapter.getItem(this.key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as TokenSet;
    } catch {
      return null;
    }
  }

  async set(tokens: TokenSet | null): Promise<void> {
    if (tokens) {
      await this.adapter.setItem(this.key, JSON.stringify(tokens));
    } else {
      await this.adapter.deleteItem(this.key);
    }
  }
}
