import { describe, expect, it } from 'vitest';
import { createManualClock, createMemoryStorage, createMonetization } from '@brilliance/monetization';
import { createAdMobConsentAdapter, createAdMobProvider } from '@brilliance/monetization-adapter-admob';
import { createRevenueCatEntitlementSource, type RevenueCatPluginLike } from '@brilliance/monetization-adapter-revenuecat';
import { FakeAdMobPlugin } from '../fixtures/fake-admob-plugin.js';

/**
 * A Capacitor plugin object answers every property with a method wrapper, `then` included, so it
 * looks like a promise. Returned from an async function (or passed to `Promise.resolve`), it is
 * awaited as one and never settles: purchases and ads hang forever.
 * Source: docs/release-lessons.md #G, marblemaze #47 (`plainPurchases()`).
 */
function capacitorLike<T extends object>(impl: T): T {
  return new Proxy(impl, {
    get(target, prop) {
      if (prop === 'then') return () => new Promise(() => undefined); // a method wrapper that never calls back
      const v = Reflect.get(target, prop, target) as unknown;
      if (typeof v === 'function') return (v as (...a: unknown[]) => unknown).bind(target);
      if (typeof prop === 'string') return () => Promise.reject(new Error(`"${prop}" is not implemented on this platform`));
      return v;
    },
  });
}

/** Fails the test instead of hanging when a promise never settles. */
function settles<T>(p: Promise<T>, ms = 2_000): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('never settled: a thenable plugin was awaited')), ms))]);
}

const CUSTOMER = { customerInfo: { entitlements: { active: { no_ads: { identifier: 'no_ads', isActive: true, productIdentifier: 'remove_ads' } } } } };

describe('Capacitor plugin proxies (thenable) do not hang the adapters', () => {
  it('the proxy really is thenable: returning it from an async function never settles', async () => {
    const plugin = capacitorLike(new FakeAdMobPlugin());
    const load = async () => plugin; // the bug in app code
    await expect(settles(load(), 50)).rejects.toThrow(/never settled/);
    // Handing over a plain object with the methods needed avoids it.
    const plain = async () => ({ initialize: plugin.initialize.bind(plugin) });
    expect(typeof (await settles(plain())).initialize).toBe('function');
  });

  it('AdMob provider and UMP consent adapter: initialize, consent, load and show all settle', async () => {
    const plugin = capacitorLike(new FakeAdMobPlugin());
    const m = createMonetization({
      appId: 'proxy-admob', preset: 'casual-game', storage: createMemoryStorage(), clock: createManualClock(), online: true,
      provider: createAdMobProvider({ plugin, platform: 'android', rewardGraceMs: 10 }),
      consent: createAdMobConsentAdapter({ plugin, platform: 'android' }),
      consentTiming: 'app_start', // gather + ATT at start; the first-ad path goes through the same adapter calls
    });
    await settles(m.initialize());
    m.setContext('home');
    expect(await settles(m.showRewarded({ reward: { type: 'coins', amount: 1 } }))).toMatchObject({ status: 'completed', rewardGranted: true });
    expect(await settles(m.showPrivacyOptions())).toMatchObject({ status: 'shown' });
    await settles(m.dispose());
  });

  it('RevenueCat entitlement source: get, restore and the update listener all settle', async () => {
    const listeners: ((info: unknown) => void)[] = [];
    const plugin = capacitorLike<RevenueCatPluginLike>({
      getCustomerInfo: () => Promise.resolve(CUSTOMER),
      restorePurchases: () => Promise.resolve(CUSTOMER),
      addCustomerInfoUpdateListener: (l) => { listeners.push(l as (info: unknown) => void); return Promise.resolve('L1'); },
      removeCustomerInfoUpdateListener: () => Promise.resolve({ wasRemoved: true }),
    });
    const source = createRevenueCatEntitlementSource({ plugin, removeAdsEntitlements: 'no_ads' });
    expect(await settles(source.getEntitlements())).toMatchObject({ adsRemoved: true });
    expect(await settles(source.restore!())).toMatchObject({ adsRemoved: true });

    const m = createMonetization({ appId: 'proxy-rc', preset: 'casual-game', storage: createMemoryStorage(), online: true, entitlementSource: source });
    await settles(m.initialize());
    expect(m.getEntitlements().adsRemoved).toBe(true);
    expect(await settles(m.restorePurchases())).toMatchObject({ status: 'restored' });
    expect(listeners).toHaveLength(1);
    await settles(m.dispose());
  });

  it('a method the platform lacks rejects instead of hanging, and the SDK carries on', async () => {
    const plugin = capacitorLike<RevenueCatPluginLike>({
      getCustomerInfo: () => Promise.resolve(CUSTOMER),
      restorePurchases: () => Promise.resolve(CUSTOMER),
    });
    // Every property looks like a method, so the optional listener pair is detected; its rejection is ignored.
    const source = createRevenueCatEntitlementSource({ plugin, removeAdsEntitlements: 'no_ads' });
    const stop = source.subscribe!(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    stop();
    expect(await settles(source.getEntitlements())).toMatchObject({ adsRemoved: true });
  });
});
