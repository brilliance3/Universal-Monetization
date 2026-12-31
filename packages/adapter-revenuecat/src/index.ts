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
  /** When the entitlement ends: an ISO string (Capacitor) or a `Date` (purchases-js on the web); `null` for lifetime purchases. */
  readonly expirationDate?: string | Date | null;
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

/** An ISO string or a valid `Date` → ISO string; anything else (including an invalid date) → `null` (no end date known). */
function isoDate(v: unknown): string | null {
  if (typeof v === 'string') return Number.isFinite(Date.parse(v)) ? v : null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString() : null;
  return null;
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
    const date = isoDate(e.expirationDate);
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

/** The parts of the RevenueCat Web SDK's `Purchases` instance (`@revenuecat/purchases-js`) this adapter calls. */
export interface RevenueCatWebPurchasesLike {
  getCustomerInfo(): Promise<RevenueCatCustomerInfoLike>;
}

export interface RevenueCatWebEntitlementSourceOptions extends RevenueCatMappingOptions {
  /** `Purchases.getSharedInstance()` (or the value `Purchases.configure(...)` returned), already configured by the app. */
  purchases: RevenueCatWebPurchasesLike;
  /** Source id reported in telemetry. Default `"revenuecat-web"`. */
  id?: string;
}

/**
 * An `EntitlementSource` for the web, backed by the RevenueCat Web SDK (`@revenuecat/purchases-js`, Web Billing).
 *
 * The same entitlement ids map the same way as on iOS and Android, so one app user id sees one `adsRemoved`
 * on every platform. On the web purchases belong to the app user id, not to a device or store account:
 * there is nothing to restore from the browser, so `restore()` reads the customer info again from RevenueCat.
 * The Web SDK has no update listener, so there is no `subscribe`; the core reads again on start and on restore.
 * On sign-in or sign-out call `purchases.changeUser(id)` first, then `monetization.setAccount(...)`.
 * This adapter never starts a purchase and never configures the SDK: the app owns its paywall and API key.
 */
export function createRevenueCatWebEntitlementSource(options: RevenueCatWebEntitlementSourceOptions): EntitlementSource {
  const { purchases } = options;
  if (!purchases || typeof purchases.getCustomerInfo !== 'function') {
    throw new Error('revenuecat: purchases must provide getCustomerInfo()');
  }
  const mapping: RevenueCatMappingOptions = { removeAdsEntitlements: normalizeIds(options.removeAdsEntitlements), now: options.now };
  const read = async () => entitlementsFromCustomerInfo(await purchases.getCustomerInfo(), mapping);
  return { id: options.id ?? 'revenuecat-web', getEntitlements: read, restore: read };
}

/** The parts of RevenueCat's `PurchasesPackage` that {@link checkRemoveAdsOffer} reads. */
export interface RevenueCatPackageLike {
  readonly identifier: string;
  readonly product: { readonly identifier: string; readonly priceString: string };
}

/** The parts of RevenueCat's `PurchasesOffering` that {@link checkRemoveAdsOffer} reads. */
export interface RevenueCatOfferingLike {
  readonly identifier: string;
  readonly availablePackages: readonly RevenueCatPackageLike[];
}

/** The parts of RevenueCat's `PurchasesOfferings` that {@link checkRemoveAdsOffer} reads. */
export interface RevenueCatOfferingsLike {
  readonly all: { readonly [key: string]: RevenueCatOfferingLike };
  readonly current: RevenueCatOfferingLike | null;
}

export interface RemoveAdsOfferCheckOptions {
  /** The `Purchases` plugin (or anything with `getOfferings()`), already configured by the app. */
  plugin: { getOfferings(): Promise<RevenueCatOfferingsLike> };
  /**
   * Store product id(s) of the remove-ads purchase (App Store / Google Play), e.g. `"remove_ads"`.
   * A Google Play subscription's `"product:base-plan"` identifier matches its product id.
   */
  productIds: string | readonly string[];
  /** Offering to look in. Default: the current offering. */
  offeringId?: string;
  /** Default 8000 ms. */
  timeoutMs?: number;
}

export type RemoveAdsOfferCheck =
  | { status: 'available'; offeringId: string; packageId: string; productId: string; priceString: string }
  | {
      status: 'missing';
      reason: 'no_current_offering' | 'offering_not_found' | 'product_not_in_offering';
      offeringId?: string;
      message: string;
      /** Store-side causes seen in real submissions, to check one by one. */
      hints: string[];
    }
  | { status: 'unavailable'; reason: 'error' | 'timeout' | 'unsupported' | 'invalid_options'; message: string };

const OFFER_MISSING_MESSAGE =
  'The remove-ads purchase is not offered by the store right now. If the app shows the "remove ads" button only when the product loads, '
  + 'App Review cannot find it (App Review 2.1, incomplete information) or treats the feature as hidden (5.6). '
  + 'Keep the entry point visible and show a "not available right now" state instead of hiding it.';

/** Source: docs/release-lessons.md #J (App Store Connect) and #N (RevenueCat Android). */
const OFFER_MISSING_HINTS: readonly string[] = [
  'App Store Connect: the in-app purchase needs a review screenshot before it is "Ready to Submit"; sandbox then takes about 30 minutes to return it.',
  'App Store Connect: save the sales regions in the availability dialog, or the product stays unavailable (AVAILABILITY_NEVER_SET).',
  'App Store Connect: the first non-consumable purchase must be submitted together with an app version; a rejected submission cannot take new items (409), so cancel it and submit again.',
  'RevenueCat: attach the product to a package of the offering you read (the current offering unless offeringId is set).',
  'RevenueCat Android: Google service-account permissions can take up to about 36 hours to reach RevenueCat.',
];

function productMatches(productId: string, wanted: ReadonlySet<string>): boolean {
  return wanted.has(productId) || wanted.has(productId.split(':')[0]!);
}

/**
 * Development check: does the store currently offer the remove-ads purchase through RevenueCat?
 *
 * Call it in development or internal-test builds (e.g. on the settings screen) and log a `missing`
 * result. It only reads offerings: it never starts a purchase. Never rejects.
 * Source: docs/release-lessons.md #I, #J, #O (marblemaze #46, slide_puzzle_upgrade #24).
 */
export async function checkRemoveAdsOffer(options: RemoveAdsOfferCheckOptions): Promise<RemoveAdsOfferCheck> {
  const ids = typeof options.productIds === 'string' ? [options.productIds] : [...(options.productIds ?? [])];
  if (ids.length === 0 || ids.some((id) => typeof id !== 'string' || !ENTITLEMENT_ID_RE.test(id))) {
    return { status: 'unavailable', reason: 'invalid_options', message: 'revenuecat: productIds must name at least one valid store product id' };
  }
  const { plugin } = options;
  if (!plugin || typeof plugin.getOfferings !== 'function') {
    return { status: 'unavailable', reason: 'unsupported', message: 'revenuecat: the plugin has no getOfferings()' };
  }
  const timeoutMs = options.timeoutMs ?? 8000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let offerings: RevenueCatOfferingsLike;
  try {
    const timeout = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), timeoutMs); });
    const answer = await Promise.race([plugin.getOfferings(), timeout]);
    if (answer === 'timeout') return { status: 'unavailable', reason: 'timeout', message: `revenuecat: getOfferings() did not answer within ${timeoutMs} ms` };
    if (typeof answer !== 'object' || answer === null) throw new Error('getOfferings() returned no offerings');
    offerings = answer;
  } catch (e) {
    return { status: 'unavailable', reason: 'error', message: `revenuecat: ${e instanceof Error ? e.message : String(e)}` };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  const missing = (reason: 'no_current_offering' | 'offering_not_found' | 'product_not_in_offering', offeringId?: string): RemoveAdsOfferCheck => ({
    status: 'missing', reason, ...(offeringId !== undefined ? { offeringId } : {}), message: OFFER_MISSING_MESSAGE, hints: [...OFFER_MISSING_HINTS],
  });
  const offering = options.offeringId !== undefined ? offerings.all?.[options.offeringId] : offerings.current;
  if (!offering) return missing(options.offeringId !== undefined ? 'offering_not_found' : 'no_current_offering', options.offeringId);
  const wanted = new Set(ids);
  const packages = Array.isArray(offering.availablePackages) ? offering.availablePackages : [];
  for (const p of packages) {
    const productId = p?.product?.identifier;
    if (typeof productId === 'string' && productMatches(productId, wanted)) {
      return { status: 'available', offeringId: offering.identifier, packageId: p.identifier, productId, priceString: String(p.product.priceString ?? '') };
    }
  }
  return missing('product_not_in_offering', offering.identifier);
}
