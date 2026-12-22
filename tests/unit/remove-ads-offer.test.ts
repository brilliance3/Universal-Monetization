import { describe, expect, it } from 'vitest';
import { checkRemoveAdsOffer, type RevenueCatOfferingsLike } from '@brilliance/monetization-adapter-revenuecat';

// Source: docs/release-lessons.md #I/#J/#O. An app that shows "remove ads" only when the store returns
// the product loses the button whenever the product is not live, and App Review then reports a missing
// feature (2.1) or treats it as hidden (5.6). This check turns that into a development warning.

const pkg = (identifier: string, productId: string, priceString = '$2.99') => ({ identifier, product: { identifier: productId, priceString } });
const offering = (identifier: string, ...availablePackages: ReturnType<typeof pkg>[]) => ({ identifier, availablePackages });
const plugin = (offerings: RevenueCatOfferingsLike | Promise<RevenueCatOfferingsLike>) => ({ getOfferings: () => Promise.resolve(offerings) });

describe('checkRemoveAdsOffer', () => {
  it('finds the remove-ads product in the current offering', async () => {
    const current = offering('default', pkg('$rc_monthly', 'premium_monthly'), pkg('$rc_lifetime', 'remove_ads', '₩3,300'));
    const r = await checkRemoveAdsOffer({ plugin: plugin({ current, all: { default: current } }), productIds: 'remove_ads' });
    expect(r).toEqual({ status: 'available', offeringId: 'default', packageId: '$rc_lifetime', productId: 'remove_ads', priceString: '₩3,300' });
  });

  it('accepts several product ids and Google Play "product:base-plan" identifiers', async () => {
    const current = offering('default', pkg('$rc_annual', 'no_ads_yearly:base'));
    const r = await checkRemoveAdsOffer({ plugin: plugin({ current, all: { default: current } }), productIds: ['remove_ads', 'no_ads_yearly'] });
    expect(r).toMatchObject({ status: 'available', productId: 'no_ads_yearly:base' });
  });

  it('looks in a named offering when one is given', async () => {
    const shop = offering('shop', pkg('$rc_lifetime', 'remove_ads'));
    const r = await checkRemoveAdsOffer({ plugin: plugin({ current: null, all: { shop } }), productIds: 'remove_ads', offeringId: 'shop' });
    expect(r).toMatchObject({ status: 'available', offeringId: 'shop' });
    const missing = await checkRemoveAdsOffer({ plugin: plugin({ current: null, all: { shop } }), productIds: 'remove_ads', offeringId: 'store' });
    expect(missing).toMatchObject({ status: 'missing', reason: 'offering_not_found' });
  });

  it('warns when there is no current offering', async () => {
    const r = await checkRemoveAdsOffer({ plugin: plugin({ current: null, all: {} }), productIds: 'remove_ads' });
    expect(r).toMatchObject({ status: 'missing', reason: 'no_current_offering' });
    if (r.status !== 'missing') throw new Error('expected missing');
    expect(r.message).toMatch(/App Review 2\.1/);
    expect(r.message).toMatch(/5\.6/);
    // The hints carry the store-side causes seen in real submissions (#J).
    expect(r.hints.join('\n')).toMatch(/screenshot/);
    expect(r.hints.join('\n')).toMatch(/30 minutes/);
    expect(r.hints.join('\n')).toMatch(/AVAILABILITY_NEVER_SET/);
    expect(r.hints.join('\n')).toMatch(/36 hours/);
  });

  it('warns when the offering does not hold the product', async () => {
    const current = offering('default', pkg('$rc_monthly', 'premium_monthly'));
    const r = await checkRemoveAdsOffer({ plugin: plugin({ current, all: { default: current } }), productIds: 'remove_ads' });
    expect(r).toMatchObject({ status: 'missing', reason: 'product_not_in_offering', offeringId: 'default' });
    // An id that only shares a prefix does not count.
    const near = offering('default', pkg('$rc_lifetime', 'remove_ads_v2'));
    expect(await checkRemoveAdsOffer({ plugin: plugin({ current: near, all: { default: near } }), productIds: 'remove_ads' })).toMatchObject({ status: 'missing' });
  });

  it('never rejects: errors, malformed answers, a missing method and timeouts become "unavailable"', async () => {
    const failing = { getOfferings: () => Promise.reject(new Error('network down')) };
    expect(await checkRemoveAdsOffer({ plugin: failing, productIds: 'remove_ads' })).toMatchObject({ status: 'unavailable', reason: 'error' });

    const malformed = { getOfferings: () => Promise.resolve(null as unknown as RevenueCatOfferingsLike) };
    expect(await checkRemoveAdsOffer({ plugin: malformed, productIds: 'remove_ads' })).toMatchObject({ status: 'unavailable', reason: 'error' });

    const badPackages = plugin({ current: { identifier: 'default', availablePackages: [null, { identifier: 'x' }] as never }, all: {} });
    expect(await checkRemoveAdsOffer({ plugin: badPackages, productIds: 'remove_ads' })).toMatchObject({ status: 'missing', reason: 'product_not_in_offering' });

    expect(await checkRemoveAdsOffer({ plugin: {} as never, productIds: 'remove_ads' })).toMatchObject({ status: 'unavailable', reason: 'unsupported' });

    const hanging = { getOfferings: () => new Promise<RevenueCatOfferingsLike>(() => undefined) };
    expect(await checkRemoveAdsOffer({ plugin: hanging, productIds: 'remove_ads', timeoutMs: 10 })).toMatchObject({ status: 'unavailable', reason: 'timeout' });
  });

  it('rejects an empty or invalid product id list at call time, as a result, not a throw', async () => {
    const current = offering('default');
    expect(await checkRemoveAdsOffer({ plugin: plugin({ current, all: {} }), productIds: [] })).toMatchObject({ status: 'unavailable', reason: 'invalid_options' });
    expect(await checkRemoveAdsOffer({ plugin: plugin({ current, all: {} }), productIds: 'bad id!' })).toMatchObject({ status: 'unavailable', reason: 'invalid_options' });
  });
});
