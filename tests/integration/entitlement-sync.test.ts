import { describe, expect, it, vi } from 'vitest';
import {
  createRevenueCatEntitlementSource,
  entitlementsFromCustomerInfo,
  type RevenueCatCustomerInfoLike,
  type RevenueCatPluginLike,
} from '@brilliance/monetization-adapter-revenuecat';
import {
  createManualClock,
  createMemoryStorage,
  createMockProvider,
  createMonetization,
  type ConsentState,
  type CreateMonetizationOptions,
  type Entitlements,
  type EntitlementSource,
} from '@brilliance/monetization';

const CONSENTED: ConsentState = { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false };
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 1);
const iso = (ms: number) => new Date(ms).toISOString();

type Ent = { isActive?: boolean; expirationDate?: string | null; identifier?: string };
function info(active: Record<string, Ent>): RevenueCatCustomerInfoLike {
  const out: Record<string, { identifier: string; isActive: boolean; productIdentifier: string; expirationDate: string | null }> = {};
  for (const [k, v] of Object.entries(active)) {
    out[k] = { identifier: v.identifier ?? k, isActive: v.isActive ?? true, productIdentifier: `${k}_sku`, expirationDate: v.expirationDate ?? null };
  }
  return { entitlements: { active: out } };
}

describe('RevenueCat expiry mapping', () => {
  const opts = { removeAdsEntitlements: ['no_ads', 'premium'], now: () => new Date(T0) };

  it('records subscription expiries; lifetime entitlements have none', () => {
    const e = entitlementsFromCustomerInfo(info({ ai_plus: { expirationDate: iso(T0 + 30 * DAY) }, coins: {}, broken: { expirationDate: 'soon' } }), opts);
    expect(e.expirations).toEqual({ ai_plus: iso(T0 + 30 * DAY) });
    expect(e.adsRemoved).toBe(false);
    expect(e.adsRemovedExpiresAt).toBeUndefined();
  });

  it('"remove ads" lasts as long as the longest-lasting remove-ads entitlement; lifetime means no end', () => {
    const two = info({ no_ads: { expirationDate: iso(T0 + DAY) }, premium: { expirationDate: iso(T0 + 9 * DAY) } });
    expect(entitlementsFromCustomerInfo(two, opts).adsRemovedExpiresAt).toBe(iso(T0 + 9 * DAY));
    const reversed = info({ premium: { expirationDate: iso(T0 + 9 * DAY) }, no_ads: { expirationDate: iso(T0 + DAY) } });
    expect(entitlementsFromCustomerInfo(reversed, opts).adsRemovedExpiresAt).toBe(iso(T0 + 9 * DAY));
    const lifetime = info({ no_ads: {}, premium: { expirationDate: iso(T0 + DAY) } });
    expect(entitlementsFromCustomerInfo(lifetime, opts)).toMatchObject({ adsRemoved: true });
    expect(entitlementsFromCustomerInfo(lifetime, opts).adsRemovedExpiresAt).toBeUndefined();
  });

  it('two keys for one entitlement id: the longer-lasting expiry wins', () => {
    const dup = info({ a: { identifier: 'plus', expirationDate: iso(T0 + DAY) }, b: { identifier: 'plus', expirationDate: iso(T0 + 5 * DAY) }, c: { identifier: 'plus', expirationDate: iso(T0 + 2 * DAY) } });
    expect(entitlementsFromCustomerInfo(dup, opts).expirations).toEqual({ plus: iso(T0 + 5 * DAY) });
    const withLifetime = info({ a: { identifier: 'plus', expirationDate: iso(T0 + DAY) }, b: { identifier: 'plus' }, c: { identifier: 'plus', expirationDate: iso(T0 + 7 * DAY) } });
    expect(entitlementsFromCustomerInfo(withLifetime, opts).expirations).toBeUndefined();
  });
});

describe('RevenueCat push updates', () => {
  function plugin(listenerId: Promise<string> = Promise.resolve('L1')) {
    let listener: ((c: RevenueCatCustomerInfoLike) => void) | null = null;
    const p: RevenueCatPluginLike = {
      getCustomerInfo: () => Promise.resolve({ customerInfo: info({}) }),
      restorePurchases: () => Promise.resolve({ customerInfo: info({}) }),
      addCustomerInfoUpdateListener: vi.fn((l: (c: RevenueCatCustomerInfoLike) => void) => { listener = l; return listenerId; }),
      removeCustomerInfoUpdateListener: vi.fn(() => Promise.resolve({ wasRemoved: true })),
    };
    return { p, push: (c: RevenueCatCustomerInfoLike) => listener?.(c) };
  }

  it('maps updates, ignores malformed ones, and removes the listener', async () => {
    const { p, push } = plugin();
    const src = createRevenueCatEntitlementSource({ plugin: p, removeAdsEntitlements: 'no_ads' });
    const seen: Entitlements[] = [];
    const stop = src.subscribe!((e) => seen.push(e));
    await Promise.resolve();
    push(info({ no_ads: {} }));
    push({ entitlements: {} } as unknown as RevenueCatCustomerInfoLike);
    expect(seen.map((e) => e.adsRemoved)).toEqual([true]);
    stop();
    push(info({}));
    expect(seen).toHaveLength(1);
    expect(p.removeCustomerInfoUpdateListener).toHaveBeenCalledWith({ listenerToRemove: 'L1' });
  });

  it('stopping before the listener id arrives still removes it; a failed registration is ignored', async () => {
    let resolve!: (id: string) => void;
    const slow = plugin(new Promise<string>((r) => { resolve = r; }));
    const stop = createRevenueCatEntitlementSource({ plugin: slow.p, removeAdsEntitlements: 'no_ads' }).subscribe!(() => undefined);
    stop();
    resolve('L2');
    await new Promise((r) => setTimeout(r, 0));
    expect(slow.p.removeCustomerInfoUpdateListener).toHaveBeenCalledWith({ listenerToRemove: 'L2' });

    const failing = plugin(Promise.reject(new Error('no listener')));
    const stop2 = createRevenueCatEntitlementSource({ plugin: failing.p, removeAdsEntitlements: 'no_ads' }).subscribe!(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    stop2();
    expect(failing.p.removeCustomerInfoUpdateListener).not.toHaveBeenCalled();
  });

  it('a failed listener removal is swallowed', async () => {
    const { p } = plugin();
    p.removeCustomerInfoUpdateListener = vi.fn(() => Promise.reject(new Error('gone')));
    const stop = createRevenueCatEntitlementSource({ plugin: p, removeAdsEntitlements: 'no_ads' }).subscribe!(() => undefined);
    await Promise.resolve();
    expect(() => stop()).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(p.removeCustomerInfoUpdateListener).toHaveBeenCalledWith({ listenerToRemove: 'L1' });
  });

  it('a plugin without the listener API gives a source without subscribe', () => {
    const src = createRevenueCatEntitlementSource({
      plugin: { getCustomerInfo: () => Promise.resolve({ customerInfo: info({}) }), restorePurchases: () => Promise.resolve({ customerInfo: info({}) }) },
      removeAdsEntitlements: 'no_ads',
    });
    expect(src.subscribe).toBeUndefined();
  });
});

describe('entitlement sync in the core', () => {
  function make(o: Partial<CreateMonetizationOptions> = {}) {
    const clock = createManualClock(T0);
    const storage = createMemoryStorage();
    const m = createMonetization({ appId: 'sync', preset: 'ai-service', provider: createMockProvider(), clock, storage, initialConsent: CONSENTED, online: true, ...o });
    return { m, clock, storage };
  }

  it('an offline user keeps a subscription until its expiry plus the grace period, then loses it; lifetime stays', async () => {
    const source: EntitlementSource = {
      id: 'store',
      getEntitlements: async () => ({
        adsRemoved: true, products: ['ai_plus', 'coins'], source: 'store',
        expirations: { ai_plus: iso(T0 + 10 * DAY) }, adsRemovedExpiresAt: iso(T0 + 10 * DAY),
      }),
    };
    const { m, clock, storage } = make({ entitlementSource: source });
    await m.initialize();
    expect(m.ai.check().tier).toBe('plus');
    // Next launches are offline: only the cache is available.
    const offline = createMonetization({ appId: 'sync', preset: 'ai-service', clock, storage, initialConsent: CONSENTED, online: false, entitlementSource: source });
    await offline.initialize();
    clock.set(T0 + 12 * DAY);
    expect(offline.getEntitlements()).toMatchObject({ adsRemoved: true, products: ['ai_plus', 'coins'] });
    clock.set(T0 + 13 * DAY + 1);
    expect(offline.getEntitlements()).toMatchObject({ adsRemoved: false, products: ['coins'] });
    expect(offline.ai.check().tier).toBe('free');
    offline.setContext('home');
    expect(offline.check('interstitial').code).not.toBe('PREMIUM_USER');
  });

  it('the grace period is configurable; an unreadable date never removes a purchase', async () => {
    const { m, clock } = make({ entitlementGraceMs: 0 });
    await m.initialize();
    await m.setEntitlements({ adsRemoved: true, adsRemovedExpiresAt: iso(T0 + DAY), products: ['ai_plus', 'x'], expirations: { ai_plus: iso(T0 + DAY), x: 'later' } });
    clock.set(T0 + DAY + 1);
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: false, products: ['x'] });
  });

  it('a new local purchase never inherits an old expiry', async () => {
    const { m, clock } = make({ entitlementGraceMs: 0 });
    await m.initialize();
    await m.setEntitlements({ adsRemoved: true, adsRemovedExpiresAt: iso(T0 + DAY), products: ['ai_plus'], expirations: { ai_plus: iso(T0 + DAY) } });
    await m.setEntitlements({ adsRemoved: true, products: ['ai_plus'] });
    clock.set(T0 + 5 * DAY);
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: true, products: ['ai_plus'] });
    expect(m.getEntitlements().expirations).toBeUndefined();
  });

  it('push updates (renewal, refund, another device) apply at once; disposal stops them', async () => {
    let push: ((e: Entitlements) => void) | null = null;
    const stop = vi.fn();
    const source: EntitlementSource = {
      id: 'store',
      getEntitlements: async () => ({ adsRemoved: false, products: [], source: 'store' }),
      subscribe: (cb) => { push = cb; return stop; },
    };
    const { m } = make({ entitlementSource: source });
    await m.initialize();
    push!({ adsRemoved: true, products: ['ai_plus'], source: 'store' });
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: true, products: ['ai_plus'] });
    expect(m.ai.check().tier).toBe('plus');
    push!({ adsRemoved: 'yes', products: [] } as unknown as Entitlements);
    expect(m.getEntitlements().adsRemoved).toBe(true);
    push!({ adsRemoved: false, products: [], source: 'store' }); // refund
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: false, products: [] });
    await m.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('a source whose subscribe or unsubscribe throws does not break the app', async () => {
    const throwing: EntitlementSource = {
      id: 'store', getEntitlements: async () => ({ adsRemoved: false, products: [], source: 'store' }),
      subscribe: () => { throw new Error('nope'); },
    };
    const a = make({ entitlementSource: throwing });
    expect((await a.m.initialize()).ok).toBe(true);
    await a.m.dispose();
    const badStop: EntitlementSource = { ...throwing, subscribe: () => () => { throw new Error('stop'); } };
    const b = make({ entitlementSource: badStop });
    await b.m.initialize();
    await expect(b.m.dispose()).resolves.toBeUndefined();
  });

  it('stored entitlements keep only well-formed expiry fields', async () => {
    const storage = createMemoryStorage({
      'um:sync:entitlements:v1': JSON.stringify({ adsRemoved: true, products: ['a', 'b'], source: 'store', expirations: { a: iso(T0 - 9 * DAY), b: 5 }, adsRemovedExpiresAt: 7 }),
    });
    const { m } = make({ storage, online: false });
    await m.initialize();
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: true, products: ['b'] });
    const odd = createMemoryStorage({ 'um:sync:entitlements:v1': JSON.stringify({ adsRemoved: false, products: [], source: 'store', expirations: [1] }) });
    const n = make({ storage: odd, online: false });
    await n.m.initialize();
    expect(n.m.getEntitlements().expirations).toBeUndefined();
  });
});
