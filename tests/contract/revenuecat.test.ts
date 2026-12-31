import { describe, expect, it } from 'vitest';
import type { CustomerInfo, PurchasesPlugin } from '@revenuecat/purchases-capacitor';
import type { CustomerInfo as WebCustomerInfo, Purchases as WebPurchases } from '@revenuecat/purchases-js';
import { checkRemoveAdsOffer, createRevenueCatEntitlementSource, createRevenueCatWebEntitlementSource, entitlementsFromCustomerInfo } from '@brilliance/monetization-adapter-revenuecat';

// Compile-time contract: the real RevenueCat Capacitor plugin and CustomerInfo fit the adapter.
// Nothing is called at runtime — no RevenueCat API key, store account or network is used.
const fromPlugin = (p: PurchasesPlugin) => createRevenueCatEntitlementSource({ plugin: p, removeAdsEntitlements: 'no_ads' });
const fromInfo = (c: CustomerInfo) => entitlementsFromCustomerInfo(c, { removeAdsEntitlements: 'no_ads' });
const offerCheck = (p: PurchasesPlugin) => checkRemoveAdsOffer({ plugin: p, productIds: 'remove_ads' });

describe('contract: @revenuecat/purchases-capacitor v15', () => {
  it('the real plugin and CustomerInfo types are accepted by the adapter', () => {
    expect(typeof fromPlugin).toBe('function');
    expect(typeof fromInfo).toBe('function');
    expect(typeof offerCheck).toBe('function');
  });
});

// The same compile-time check for the web: the real purchases-js instance and its CustomerInfo (Date expiries) fit.
const fromWeb = (p: WebPurchases) => createRevenueCatWebEntitlementSource({ purchases: p, removeAdsEntitlements: 'no_ads' });
const fromWebInfo = (c: WebCustomerInfo) => entitlementsFromCustomerInfo(c, { removeAdsEntitlements: 'no_ads' });

describe('contract: @revenuecat/purchases-js v1 (web)', () => {
  it('the real Purchases instance and CustomerInfo types are accepted by the adapter', () => {
    expect(typeof fromWeb).toBe('function');
    expect(typeof fromWebInfo).toBe('function');
  });
});
