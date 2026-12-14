import type { StorageAdapter } from '@brilliance/monetization-config-schema';

/** In-memory storage. Useful for tests, SSR and runtimes without persistence. */
export function createMemoryStorage(initial: Record<string, string> = {}): StorageAdapter & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    async get(key) { return map.has(key) ? map.get(key)! : null; },
    async set(key, value) { map.set(key, value); },
    async remove(key) { map.delete(key); },
    dump() { return Object.fromEntries(map); },
  };
}

/** Minimal subset of the DOM `Storage` interface. */
export interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Web Storage (localStorage) adapter. Falls back to memory when storage is unavailable
 * (private mode, quota exceeded, SSR) so the app never fails because of ad bookkeeping.
 */
export function createWebStorage(storage?: WebStorageLike | null, prefix = ''): StorageAdapter {
  const resolved = storage === undefined ? safeLocalStorage() : storage;
  const fallback = createMemoryStorage();
  if (!resolved) return fallback;
  return {
    async get(key) {
      try { return resolved.getItem(prefix + key); } catch { return fallback.get(key); }
    },
    async set(key, value) {
      try { resolved.setItem(prefix + key, value); } catch { await fallback.set(key, value); }
    },
    async remove(key) {
      try { resolved.removeItem(prefix + key); } catch { await fallback.remove(key); }
    },
  };
}

function safeLocalStorage(): WebStorageLike | null {
  try {
    const ls = (globalThis as { localStorage?: WebStorageLike }).localStorage;
    if (!ls) return null;
    const probe = '__um_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    return null;
  }
}

/** Async key-value backend, e.g. Capacitor Preferences or React Native AsyncStorage. */
export interface AsyncKeyValue {
  get(key: string): Promise<string | null | undefined>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Wrap any async key-value store; errors are swallowed and `get` resolves `null`. */
export function createKeyValueStorage(kv: AsyncKeyValue, prefix = ''): StorageAdapter {
  return {
    async get(key) {
      try { return (await kv.get(prefix + key)) ?? null; } catch { return null; }
    },
    async set(key, value) {
      try { await kv.set(prefix + key, value); } catch { /* ignore */ }
    },
    async remove(key) {
      try { await kv.remove(prefix + key); } catch { /* ignore */ }
    },
  };
}
