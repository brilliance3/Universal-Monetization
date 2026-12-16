import type { Entitlements, EntitlementSource } from '@brilliance/monetization-config-schema';

/**
 * The parts of RevenueCat's `PurchasesEntitlementInfo` this adapter reads.
 * Structural, so the adapter has no runtime dependency on `@revenuecat/purchases-capacitor`;
 * `tests/contract/revenuecat.test.ts` checks the real plugin types still fit.
 */
export interface RevenueCatEntitlementInfoLike {
  readonly identifier: string;
  readonly isActive: boolean;
  readonly productIdentifier: string;
  /** ISO date the entitlement ends; `null` for lifetime purchases. */
  readonly expirationDate?: string | null;
}

/** The parts of RevenueCat's `CustomerInfo` this adapter reads. */
export interface RevenueCatCustomerInfoLike {
  readonly entitlements: {
    readonly active: { readonly [key: string]: RevenueCatEntitlementInfoLike };
  };
}

/** The methods of the `Purchases` Capacitor plugin this adapter calls. The listener pair is optional. */
export interface RevenueCatPluginLike {
  getCustomerInfo(): Promise<{ customerInfo: RevenueCatCustomerInfoLike }>;
  restorePurchases(): Promise<{ customerInfo: RevenueCatCustomerInfoLike }>;
  addCustomerInfoUpdateListener?(listener: (customerInfo: RevenueCatCustomerInfoLike) => void): Promise<string>;
  removeCustomerInfoUpdateListener?(options: { listenerToRemove: string }): Promise<{ wasRemoved: boolean }>;
}

export interface RevenueCatMappingOptions {
  /** RevenueCat entitlement id(s) that mean "remove ads" (e.g. `"no_ads"`, `"premium"`). */
  removeAdsEntitlements: string | readonly string[];
  /** Clock for `verifiedAt`; tests inject one. */
  now?: () => Date;
}

export interface RevenueCatEntitlementSourceOptions extends RevenueCatMappingOptions {
  /** The `Purchases` object from `@revenuecat/purchases-capacitor`, already configured by the app. */
  plugin: RevenueCatPluginLike;
  /** Source id reported in telemetry. Default `"revenuecat"`. */
  id?: string;
}

const ENTITLEMENT_ID_RE = /^[A-Za-z0-9_.:-]{1,100}$/;

function normalizeIds(ids: string | readonly string[]): string[] {
  const list = typeof ids === 'string' ? [ids] : [...ids];
  if (list.length === 0) throw new Error('revenuecat: removeAdsEntitlements must name at least one entitlement');
  for (const id of list) {
    if (typeof id !== 'string' || !ENTITLEMENT_ID_RE.test(id)) {
      throw new Error(`revenuecat: invalid entitlement id ${JSON.stringify(id)}`);
    }
  }
  return [...new Set(list)];
}

/**
 * Map a RevenueCat `CustomerInfo` to Universal Monetization entitlements.
 *
 * - `products` lists the ids of the **active** entitlements (sorted), not raw store product ids,
 *   so the app checks one stable name across stores and price changes.
 * - `adsRemoved` is true when any of `removeAdsEntitlements` is active.
 * - Only `entitlements.active` with `isActive === true` counts; expired or refunded entitlements never grant anything.
 *
 * Throws on a malformed object, so the core keeps its cached entitlements instead of dropping a paying user to free.
 * Use it after the app's own purchase flow: `monetization.setEntitlements(entitlementsFromCustomerInfo(customerInfo, opts))`.
 */
export function entitlementsFromCustomerInfo(info: RevenueCatCustomerInfoLike, options: RevenueCatMappingOptions): Entitlements {
  const removeAds = normalizeIds(options.removeAdsEntitlements);
  const active: unknown = (info as { entitlements?: { active?: unknown } } | null | undefined)?.entitlements?.active;
  if (typeof active !== 'object' || active === null || Array.isArray(active)) {
    throw new Error('revenuecat: customerInfo.entitlements.active is missing');
  }
  const products = new Set<string>();
  /** Expiry per active entitlement; `null` = lifetime. */
  const expiry = new Map<string, string | null>();
  for (const [key, value] of Object.entries(active as Record<string, unknown>)) {
    const e = value as Partial<RevenueCatEntitlementInfoLike> | null;
    if (!e || e.isActive !== true) continue;
    const id = typeof e.identifier === 'string' && e.identifier ? e.identifier : key;
    products.add(id);
    const date = typeof e.expirationDate === 'string' && Number.isFinite(Date.parse(e.expirationDate)) ? e.expirationDate : null;
    // Two entries for one id: the longer-lasting one wins (lifetime beats any date).
    const prev = expiry.get(id);
    if (prev === undefined) expiry.set(id, date);
    else if (prev !== null && (date === null || Date.parse(date) > Date.parse(prev))) expiry.set(id, date);
  }
  const sorted = [...products].sort();
  const expirations: Record<string, string> = {};
  for (const id of sorted) {
    const d = expiry.get(id);
    if (d) expirations[id] = d;
  }
  // "Remove ads" lasts as long as the longest-lasting active remove-ads entitlement.
  const removeActive = removeAds.filter((id) => products.has(id));
  const removeDates = removeActive.map((id) => expiry.get(id) ?? null);
  const adsRemovedExpiresAt = removeDates.length === 0 || removeDates.includes(null)
    ? undefined
    : removeDates.reduce((a, b) => (Date.parse(b!) > Date.parse(a!) ? b : a))!;
  return {
    adsRemoved: removeActive.length > 0,
    products: sorted,
    source: 'store',
    verifiedAt: (options.now ?? (() => new Date()))().toISOString(),
    ...(Object.keys(expirations).length ? { expirations } : {}),
    ...(adsRemovedExpiresAt ? { adsRemovedExpiresAt } : {}),
  };
}

/**
 * An `EntitlementSource` backed by RevenueCat. Pass it as `entitlementSource` to `createMonetization`.
 *
 * The core calls `getEntitlements()` on start (when online) and `restore()` from `restorePurchases()`,
 * each under a timeout and a try/catch, so a RevenueCat failure keeps the last cached entitlements.
 * This adapter never starts a purchase and never configures the plugin: the app owns its paywall and API key.
 */
export function createRevenueCatEntitlementSource(options: RevenueCatEntitlementSourceOptions): EntitlementSource {
  const { plugin } = options;
  if (!plugin || typeof plugin.getCustomerInfo !== 'function' || typeof plugin.restorePurchases !== 'function') {
    throw new Error('revenuecat: plugin must provide getCustomerInfo() and restorePurchases()');
  }
  const mapping: RevenueCatMappingOptions = { removeAdsEntitlements: normalizeIds(options.removeAdsEntitlements), now: options.now };
  return {
    id: options.id ?? 'revenuecat',
    async getEntitlements() {
      const { customerInfo } = await plugin.getCustomerInfo();
      return entitlementsFromCustomerInfo(customerInfo, mapping);
    },
    async restore() {
      const { customerInfo } = await plugin.restorePurchases();
      return entitlementsFromCustomerInfo(customerInfo, mapping);
    },
    // Renewals, expiries, refunds and purchases made on another device arrive without a restart.
    ...(typeof plugin.addCustomerInfoUpdateListener === 'function' ? {
      subscribe(onChange: (e: Entitlements) => void) {
        let stopped = false;
        let listenerId: string | null = null;
        const remove = (id: string) => { void plugin.removeCustomerInfoUpdateListener?.({ listenerToRemove: id }).catch(() => undefined); };
        void plugin.addCustomerInfoUpdateListener!((info) => {
          if (stopped) return;
          try { onChange(entitlementsFromCustomerInfo(info, mapping)); } catch { /* malformed update: keep the current state */ }
        }).then((id) => {
          if (stopped) remove(id);
          else listenerId = id;
        }, () => undefined);
        return () => {
          stopped = true;
          if (listenerId !== null) remove(listenerId);
        };
      },
    } : {}),
  };
}
