import type { Entitlements, EntitlementSource } from '@brilliance/monetization-config-schema';
import { DEFAULT_ENTITLEMENTS, type PersistedState } from './persisted.js';
import { withTimeout } from './util.js';

export interface EntitlementStoreOptions {
  source?: EntitlementSource;
  persisted: PersistedState;
  timeoutMs: number;
  onChange: () => void;
}

/** Last known entitlements, cached locally so a premium user stays premium offline. */
export class EntitlementStore {
  private current: Entitlements = { ...DEFAULT_ENTITLEMENTS };

  constructor(private readonly o: EntitlementStoreOptions) {}

  get value(): Entitlements {
    return this.current;
  }

  get(): Entitlements {
    return { ...this.current, products: [...this.current.products] };
  }

  async loadCached(): Promise<void> {
    const e = await this.o.persisted.loadEntitlements();
    if (e) this.current = e;
  }

  async refresh(online: boolean): Promise<void> {
    const src = this.o.source;
    if (!src || !online) return;
    try {
      await this.store(await withTimeout(src.getEntitlements(), this.o.timeoutMs, 'entitlements'));
    } catch { /* keep cached entitlements */ }
  }

  async set(patch: Partial<Entitlements>): Promise<Entitlements> {
    await this.store({ ...this.current, ...patch, source: patch.source ?? 'local' });
    return this.get();
  }

  async restore(): Promise<{ status: 'restored' | 'unsupported' | 'failed'; entitlements: Entitlements }> {
    const src = this.o.source;
    if (!src?.restore) return { status: 'unsupported', entitlements: this.get() };
    try {
      await this.store(await withTimeout(src.restore(), this.o.timeoutMs * 6, 'entitlements.restore'));
      return { status: 'restored', entitlements: this.get() };
    } catch {
      return { status: 'failed', entitlements: this.get() };
    }
  }

  private async store(e: Entitlements): Promise<void> {
    this.current = { ...e, products: [...e.products] };
    this.o.onChange();
    await this.o.persisted.saveEntitlements(this.current);
  }
}
