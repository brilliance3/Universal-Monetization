import type { Clock, Entitlements, EntitlementSource } from '@brilliance/monetization-config-schema';
import { DEFAULT_ENTITLEMENTS, type PersistedState } from './persisted.js';
import { withTimeout } from './util.js';

/** How long a cached subscription keeps working after its expiry while the source cannot be reached. */
export const DEFAULT_ENTITLEMENT_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

export interface EntitlementStoreOptions {
  source?: EntitlementSource;
  persisted: PersistedState;
  timeoutMs: number;
  clock: Clock;
  /** Offline grace after a cached expiry. Default {@link DEFAULT_ENTITLEMENT_GRACE_MS}. */
  graceMs?: number;
  onChange: () => void;
}

/**
 * Last known entitlements, cached locally so a premium user stays premium offline — but not for ever:
 * a subscription whose cached expiry (plus a grace period) has passed counts as ended until the source
 * confirms a renewal. Lifetime unlocks (no expiry) never lapse.
 */
export class EntitlementStore {
  private current: Entitlements = { ...DEFAULT_ENTITLEMENTS };
  private unsubscribe: (() => void) | null = null;
  /** Signed-in account; `undefined` = the app never called setAccount (entitlements are device-wide). */
  private account: string | null | undefined = undefined;
  /** Bumped on every account change: a source answer that started before it belongs to the previous account. */
  private epoch = 0;
  /** False after an account change until the source has answered for the new account. */
  private confirmed = true;
  private loading: Promise<void> | null = null;

  constructor(private readonly o: EntitlementStoreOptions) {}

  /** Entitlements in force now (expired subscriptions removed). */
  get value(): Entitlements {
    return this.effective();
  }

  get(): Entitlements {
    const e = this.effective();
    return { ...e, products: [...e.products], ...(e.expirations ? { expirations: { ...e.expirations } } : {}) };
  }

  /** Load the persisted entitlements once; later calls (initialize after setAccount) do not overwrite newer state. */
  loadCached(): Promise<void> {
    this.loading ??= this.o.persisted.loadEntitlements().then((e) => {
      if (e) this.current = e;
    });
    return this.loading;
  }

  async refresh(online: boolean): Promise<void> {
    const src = this.o.source;
    if (!src || !online) return;
    const epoch = this.epoch;
    try {
      const e = await withTimeout(src.getEntitlements(), this.o.timeoutMs, 'entitlements');
      if (epoch !== this.epoch) return; // answered for the previous account
      await this.store(e);
      this.confirmed = true;
    } catch { /* keep cached entitlements */ }
  }

  /** Follow the source's push updates (renewals, refunds, purchases on another device), if it has any. */
  subscribe(): void {
    const src = this.o.source;
    if (!src?.subscribe || this.unsubscribe) return;
    try {
      this.unsubscribe = src.subscribe((e) => {
        // Right after an account change an unattributed push may still be for the previous account.
        if (!isEntitlements(e) || (!this.confirmed && e.accountKey === undefined)) return;
        void this.store(e).catch(() => undefined);
      });
    } catch { /* push updates are optional */ }
  }

  close(): void {
    try { this.unsubscribe?.(); } catch { /* ignore */ }
    this.unsubscribe = null;
  }

  async set(patch: Partial<Entitlements>): Promise<Entitlements> {
    const base = this.account !== undefined && this.owner(this.current) !== this.account ? { ...DEFAULT_ENTITLEMENTS, products: [] } : this.current;
    const next: Entitlements = { ...base, ...patch, source: patch.source ?? 'local' };
    // New products or a new "remove ads" state without their expiry must not inherit an old expiry.
    if ('products' in patch && !('expirations' in patch)) delete next.expirations;
    if ('adsRemoved' in patch && !('adsRemovedExpiresAt' in patch)) delete next.adsRemovedExpiresAt;
    await this.store(next);
    return this.get();
  }

  /**
   * Bind entitlements to the signed-in account (`null` = signed out). A cached entitlement of another
   * account stops applying at once, online or offline. Apps that never call this keep device-wide entitlements.
   */
  async setAccount(key: string | null): Promise<void> {
    await this.loadCached().catch(() => undefined);
    if (this.account === key) return;
    this.account = key;
    this.epoch++;
    this.confirmed = false;
    if (this.owner(this.current) !== key) await this.store({ ...DEFAULT_ENTITLEMENTS, products: [] });
  }

  async restore(): Promise<{ status: 'restored' | 'unsupported' | 'failed'; entitlements: Entitlements }> {
    const src = this.o.source;
    if (!src?.restore) return { status: 'unsupported', entitlements: this.get() };
    const epoch = this.epoch;
    try {
      const e = await withTimeout(src.restore(), this.o.timeoutMs * 6, 'entitlements.restore');
      if (epoch !== this.epoch) return { status: 'failed', entitlements: this.get() }; // the account changed meanwhile
      await this.store(e);
      this.confirmed = true;
      return { status: 'restored', entitlements: this.get() };
    } catch {
      return { status: 'failed', entitlements: this.get() };
    }
  }

  private owner(e: Entitlements): string | null {
    return e.accountKey ?? null;
  }

  private effective(): Entitlements {
    const c = this.current;
    if (this.account !== undefined && this.owner(c) !== this.account) return { ...DEFAULT_ENTITLEMENTS, products: [] };
    if (!c.expirations && !c.adsRemovedExpiresAt) return c;
    const cutoff = this.o.clock.now() - (this.o.graceMs ?? DEFAULT_ENTITLEMENT_GRACE_MS);
    // An unreadable date never takes away what the user paid for.
    const ended = (iso: string | undefined) => {
      const t = iso === undefined ? Number.NaN : Date.parse(iso);
      return Number.isFinite(t) && t < cutoff;
    };
    const products = c.products.filter((p) => !ended(c.expirations?.[p]));
    const adsRemoved = c.adsRemoved && !ended(c.adsRemovedExpiresAt);
    if (products.length === c.products.length && adsRemoved === c.adsRemoved) return c;
    return { ...c, products, adsRemoved };
  }

  private async store(e: Entitlements): Promise<void> {
    // An update that names another account (a late push for the previous user) is ignored.
    if (this.account !== undefined && e.accountKey !== undefined && e.accountKey !== this.account) return;
    const next: Entitlements = { ...e, products: [...e.products], ...(e.expirations ? { expirations: { ...e.expirations } } : {}) };
    if (this.account !== undefined) {
      if (this.account === null) delete next.accountKey;
      else next.accountKey = this.account;
    }
    this.current = next;
    this.o.onChange();
    await this.o.persisted.saveEntitlements(this.current);
  }
}

function isEntitlements(e: unknown): e is Entitlements {
  const o = e as Partial<Entitlements> | null;
  return !!o && typeof o.adsRemoved === 'boolean' && Array.isArray(o.products) && o.products.every((p) => typeof p === 'string');
}
