import { describe, expect, it, vi } from 'vitest';
import {
  createRevenueCatEntitlementSource,
  createRevenueCatWebEntitlementSource,
  entitlementsFromCustomerInfo,
  type RevenueCatCustomerInfoLike,
  type RevenueCatPluginLike,
} from '@brilliance/monetization-adapter-revenuecat';
import { createMonetization } from '@brilliance/monetization';
import { createMemoryStorage } from '@brilliance/monetization-adapter-storage';
import { createMockProvider } from '@brilliance/monetization-adapter-mock';

const NOW = () => new Date('2026-12-01T00:00:00.000Z');

function info(active: Record<string, { isActive?: boolean; identifier?: string; productIdentifier?: string }>): RevenueCatCustomerInfoLike {
  const out: Record<string, { identifier: string; isActive: boolean; productIdentifier: string }> = {};
  for (const [k, v] of Object.entries(active)) {
    out[k] = { identifier: v.identifier ?? k, isActive: v.isActive ?? true, productIdentifier: v.productIdentifier ?? `${k}_sku` };
  }
  return { entitlements: { active: out } };
}

function fakePlugin(current: RevenueCatCustomerInfoLike, restored: RevenueCatCustomerInfoLike = current): RevenueCatPluginLike & {
  getCustomerInfo: ReturnType<typeof vi.fn>;
  restorePurchases: ReturnType<typeof vi.fn>;
} {
  return {
    getCustomerInfo: vi.fn(() => Promise.resolve({ customerInfo: current })),
    restorePurchases: vi.fn(() => Promise.resolve({ customerInfo: restored })),
  };
}

describe('entitlementsFromCustomerInfo', () => {
  it('maps active entitlements to sorted product ids and remove-ads', () => {
    const e = entitlementsFromCustomerInfo(info({ premium: {}, coins_pack: {}, no_ads: {} }), { removeAdsEntitlements: 'no_ads', now: NOW });
    expect(e).toEqual({ adsRemoved: true, products: ['coins_pack', 'no_ads', 'premium'], source: 'store', verifiedAt: '2026-12-01T00:00:00.000Z' });
  });

  it('accepts several remove-ads entitlements', () => {
    expect(entitlementsFromCustomerInfo(info({ premium: {} }), { removeAdsEntitlements: ['no_ads', 'premium'], now: NOW }).adsRemoved).toBe(true);
  });

  it('grants nothing for an empty customer', () => {
    const e = entitlementsFromCustomerInfo(info({}), { removeAdsEntitlements: 'no_ads', now: NOW });
    expect(e.adsRemoved).toBe(false);
    expect(e.products).toEqual([]);
  });

  it('ignores entries that are not active, null, or malformed', () => {
    const raw = { entitlements: { active: { no_ads: { identifier: 'no_ads', isActive: false, productIdentifier: 'x' }, broken: null, other: { isActive: true } } } };
    const e = entitlementsFromCustomerInfo(raw as unknown as RevenueCatCustomerInfoLike, { removeAdsEntitlements: 'no_ads', now: NOW });
    expect(e.adsRemoved).toBe(false);
    expect(e.products).toEqual(['other']);
  });

  it('uses the entitlement identifier over the map key', () => {
    const e = entitlementsFromCustomerInfo(info({ k: { identifier: 'no_ads' } }), { removeAdsEntitlements: 'no_ads', now: NOW });
    expect(e).toMatchObject({ adsRemoved: true, products: ['no_ads'] });
  });

  it('throws on a malformed customer info so cached entitlements are kept', () => {
    for (const bad of [null, {}, { entitlements: {} }, { entitlements: { active: [] } }, { entitlements: { active: 'x' } }]) {
      expect(() => entitlementsFromCustomerInfo(bad as unknown as RevenueCatCustomerInfoLike, { removeAdsEntitlements: 'no_ads' })).toThrow(/missing/);
    }
  });

  it('defaults verifiedAt to the current time', () => {
    const e = entitlementsFromCustomerInfo(info({}), { removeAdsEntitlements: 'no_ads' });
    expect(Number.isNaN(Date.parse(e.verifiedAt ?? ''))).toBe(false);
  });

  it('rejects invalid remove-ads ids', () => {
    for (const bad of [[], [''], ['has space'], ['x'.repeat(101)], [42]]) {
      expect(() => entitlementsFromCustomerInfo(info({}), { removeAdsEntitlements: bad as unknown as string[] })).toThrow(/revenuecat/);
    }
  });
});

describe('createRevenueCatEntitlementSource', () => {
  it('reads entitlements and restores through the plugin', async () => {
    const plugin = fakePlugin(info({}), info({ no_ads: {} }));
    const src = createRevenueCatEntitlementSource({ plugin, removeAdsEntitlements: ['no_ads', 'no_ads'], now: NOW });
    expect(src.id).toBe('revenuecat');
    expect((await src.getEntitlements()).adsRemoved).toBe(false);
    expect(await src.restore?.()).toMatchObject({ adsRemoved: true, products: ['no_ads'], source: 'store' });
    expect(plugin.getCustomerInfo).toHaveBeenCalledTimes(1);
    expect(plugin.restorePurchases).toHaveBeenCalledTimes(1);
  });

  it('takes a custom id', () => {
    expect(createRevenueCatEntitlementSource({ plugin: fakePlugin(info({})), removeAdsEntitlements: 'no_ads', id: 'rc-web' }).id).toBe('rc-web');
  });

  it('validates the plugin and options when created', () => {
    expect(() => createRevenueCatEntitlementSource({ plugin: {} as RevenueCatPluginLike, removeAdsEntitlements: 'no_ads' })).toThrow(/plugin/);
    expect(() => createRevenueCatEntitlementSource({ plugin: undefined as unknown as RevenueCatPluginLike, removeAdsEntitlements: 'no_ads' })).toThrow(/plugin/);
    expect(() => createRevenueCatEntitlementSource({ plugin: fakePlugin(info({})), removeAdsEntitlements: [] })).toThrow(/at least one/);
  });

  it('propagates plugin errors (the core catches them)', async () => {
    const plugin = fakePlugin(info({}));
    plugin.getCustomerInfo.mockRejectedValueOnce(new Error('network'));
    const src = createRevenueCatEntitlementSource({ plugin, removeAdsEntitlements: 'no_ads' });
    await expect(src.getEntitlements()).rejects.toThrow('network');
  });
});

describe('RevenueCat source inside the SDK', () => {
  it('a purchased remove-ads entitlement blocks forced ads, and a failing store keeps the cache', async () => {
    const storage = createMemoryStorage();
    const plugin = fakePlugin(info({ no_ads: {} }));
    const make = () => createMonetization({
      appId: 'com.example.rc',
      preset: 'casual-game',
      storage,
      providers: [createMockProvider()],
      entitlementSource: createRevenueCatEntitlementSource({ plugin, removeAdsEntitlements: 'no_ads' }),
    });
    const m = make();
    await m.initialize();
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: true, source: 'store' });
    expect((await m.canShow('interstitial')).allowed).toBe(false);
    await m.dispose();

    plugin.getCustomerInfo.mockRejectedValue(new Error('offline'));
    plugin.restorePurchases.mockRejectedValue(new Error('offline'));
    const again = make();
    await again.initialize();
    expect(again.getEntitlements().adsRemoved).toBe(true);
    const r = await again.restorePurchases();
    expect(r.status).toBe('failed');
    expect(r.entitlements.adsRemoved).toBe(true);
    await again.dispose();
  });
});

describe('RevenueCat Web SDK source (purchases-js, Web Billing)', () => {
  const webInfo = (expirationDate: Date | null) => ({
    entitlements: { active: { no_ads: { identifier: 'no_ads', isActive: true, productIdentifier: 'web_no_ads', expirationDate } } },
  });

  it('maps a Date expiry exactly like the ISO string the mobile SDK gives', () => {
    const end = new Date('2027-01-01T00:00:00.000Z');
    const web = entitlementsFromCustomerInfo(webInfo(end), { removeAdsEntitlements: 'no_ads', now: NOW });
    const mobile = entitlementsFromCustomerInfo(
      { entitlements: { active: { no_ads: { identifier: 'no_ads', isActive: true, productIdentifier: 'no_ads_sku', expirationDate: end.toISOString() } } } },
      { removeAdsEntitlements: 'no_ads', now: NOW },
    );
    expect(web).toEqual(mobile);
    expect(web).toMatchObject({ adsRemoved: true, adsRemovedExpiresAt: '2027-01-01T00:00:00.000Z' });
    // An invalid Date is no end date, never a crash and never an expiry in the past.
    const bad = entitlementsFromCustomerInfo(webInfo(new Date('nope')), { removeAdsEntitlements: 'no_ads', now: NOW });
    expect(bad.adsRemoved).toBe(true);
    expect(bad.adsRemovedExpiresAt).toBeUndefined();
  });

  it('reads the customer info for start and for restore; there is no listener on the web', async () => {
    const purchases = { getCustomerInfo: vi.fn(() => Promise.resolve(webInfo(null))) };
    const src = createRevenueCatWebEntitlementSource({ purchases, removeAdsEntitlements: ['no_ads'], now: NOW });
    expect(src.id).toBe('revenuecat-web');
    expect(src.subscribe).toBeUndefined();
    expect((await src.getEntitlements()).adsRemoved).toBe(true);
    expect((await src.restore!()).products).toEqual(['no_ads']);
    expect(purchases.getCustomerInfo).toHaveBeenCalledTimes(2);
  });

  it('refuses an object without getCustomerInfo and a bad entitlement id at construction', () => {
    expect(() => createRevenueCatWebEntitlementSource({ purchases: {} as never, removeAdsEntitlements: 'no_ads' })).toThrow('getCustomerInfo');
    expect(() => createRevenueCatWebEntitlementSource({ purchases: { getCustomerInfo: () => Promise.resolve(webInfo(null)) }, removeAdsEntitlements: 'bad id' })).toThrow('invalid entitlement id');
  });

  it('inside the SDK: a web purchase removes forced ads, and a failing read keeps the cache', async () => {
    const storage = createMemoryStorage();
    const purchases = { getCustomerInfo: vi.fn(() => Promise.resolve(webInfo(null))) };
    const make = () => createMonetization({
      appId: 'com.example.web',
      preset: 'casual-game',
      storage,
      providers: [createMockProvider()],
      entitlementSource: createRevenueCatWebEntitlementSource({ purchases, removeAdsEntitlements: 'no_ads' }),
    });
    const m = make();
    await m.initialize();
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: true, source: 'store' });
    expect((await m.canShow('interstitial')).allowed).toBe(false);
    await m.dispose();

    purchases.getCustomerInfo.mockRejectedValue(new Error('offline'));
    const again = make();
    await again.initialize();
    expect(again.getEntitlements().adsRemoved).toBe(true);
    const r = await again.restorePurchases();
    expect(r.status).toBe('failed');
    expect(r.entitlements.adsRemoved).toBe(true);
    await again.dispose();
  });
});
