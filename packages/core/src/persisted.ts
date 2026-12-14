import type { Clock, Entitlements, RemoteValues, StorageAdapter } from '@brilliance/monetization-config-schema';

export const DEFAULT_ENTITLEMENTS: Entitlements = { adsRemoved: false, products: [], source: 'default' };

/**
 * Small persisted caches owned by the runtime: the last remote-config payload that
 * passed validation, and the last known entitlements (so a premium user stays
 * premium offline). Read failures are ignored; write failures never surface.
 */
export class PersistedState {
  constructor(private readonly storage: StorageAdapter, private readonly keyPrefix: string, private readonly clock: Clock) {}

  async loadRemote(): Promise<RemoteValues | undefined> {
    try {
      const raw = await this.storage.get(`${this.keyPrefix}remote:v1`);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as { values?: RemoteValues };
      return parsed && typeof parsed.values === 'object' && parsed.values ? parsed.values : undefined;
    } catch {
      return undefined;
    }
  }

  saveRemote(values: RemoteValues): void {
    void this.storage.set(`${this.keyPrefix}remote:v1`, JSON.stringify({ fetchedAt: this.clock.now(), values })).catch(() => undefined);
  }

  async loadEntitlements(): Promise<Entitlements | undefined> {
    try {
      const raw = await this.storage.get(`${this.keyPrefix}entitlements:v1`);
      if (!raw) return undefined;
      const e = JSON.parse(raw) as Entitlements;
      return typeof e?.adsRemoved === 'boolean' && Array.isArray(e.products) ? e : undefined;
    } catch {
      return undefined;
    }
  }

  async saveEntitlements(e: Entitlements): Promise<void> {
    await this.storage.set(`${this.keyPrefix}entitlements:v1`, JSON.stringify(e)).catch(() => undefined);
  }
}
