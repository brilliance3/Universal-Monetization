/**
 * BUM-02 entitlement lifecycle, end to end through the RevenueCat adapter and the core, with a fake
 * RevenueCat back end (no network, no store). Fixture evidence only: real sandbox purchases are the
 * device checks IAP-001…IAP-011 (`bum test`), which these tests do not replace.
 */
import { describe, expect, it } from 'vitest';
import { createRevenueCatEntitlementSource, type RevenueCatCustomerInfoLike, type RevenueCatPluginLike } from '@brilliance/monetization-adapter-revenuecat';
import { createManualClock, createMemoryStorage, createMockProvider, createMonetization, type ConsentState } from '@brilliance/monetization';

const CONSENTED: ConsentState = { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false };
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 30);
const iso = (ms: number) => new Date(ms).toISOString();
const ANON = '$RCAnonymousID:0001';
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A fake RevenueCat: one customer record per app user, a logged-in user, a push listener, failure switches. */
function fakeRevenueCat() {
  const customers = new Map<string, Record<string, string | null>>(); // user → entitlement id → expiry (null = lifetime)
  let user = ANON;
  let listener: ((c: RevenueCatCustomerInfoLike) => void) | null = null;
  let down = false;
  const infoFor = (u: string): RevenueCatCustomerInfoLike => {
    const active: Record<string, { identifier: string; isActive: boolean; productIdentifier: string; expirationDate: string | null }> = {};
    for (const [id, exp] of Object.entries(customers.get(u) ?? {})) active[id] = { identifier: id, isActive: true, productIdentifier: `${id}_sku`, expirationDate: exp };
    return { entitlements: { active } };
  };
  let gate: Promise<void> | null = null;
  // The answer is computed for the user logged in when the call starts, and can be held back (slow network).
  const call = <T>(v: T) => (down ? Promise.reject(new Error('network')) : (gate ?? Promise.resolve()).then(() => v));
  const plugin: RevenueCatPluginLike = {
    getCustomerInfo: () => call({ customerInfo: infoFor(user) }),
    restorePurchases: () => call({ customerInfo: infoFor(user) }),
    addCustomerInfoUpdateListener: (l) => { listener = l; return Promise.resolve('L1'); },
    removeCustomerInfoUpdateListener: () => Promise.resolve({ wasRemoved: true }),
  };
  return {
    plugin,
    grant(u: string, id: string, expiry: string | null) { customers.set(u, { ...customers.get(u), [id]: expiry }); },
    revoke(u: string, id: string) { const c = { ...customers.get(u) }; delete c[id]; customers.set(u, c); },
    logIn(u: string) { user = u; },
    push(u = user) { listener?.(infoFor(u)); },
    setDown(v: boolean) { down = v; },
    /** Hold every answer until the returned function is called. */
    hold() { let release!: () => void; gate = new Promise<void>((r) => { release = r; }); return () => { gate = null; release(); }; },
  };
}

function setup() {
  const rc = fakeRevenueCat();
  const clock = createManualClock(T0);
  const storage = createMemoryStorage();
  const make = (online = true) => createMonetization({
    appId: 'ent', preset: 'casual-game', provider: createMockProvider(), clock, storage, initialConsent: CONSENTED, online,
    entitlementSource: createRevenueCatEntitlementSource({ plugin: rc.plugin, removeAdsEntitlements: 'no_ads', now: () => new Date(clock.now()) }),
  });
  return { rc, clock, make };
}

describe('entitlement lifecycle (BUM-02, fixture)', () => {
  it('purchase → live update applies it; a duplicate update changes nothing', async () => {
    const { rc, make } = setup();
    const m = make();
    await m.initialize();
    expect(m.getEntitlements().adsRemoved).toBe(false);
    rc.grant(ANON, 'no_ads', null);
    rc.push();
    await tick();
    const once = m.getEntitlements();
    expect(once).toMatchObject({ adsRemoved: true, products: ['no_ads'], source: 'store' });
    rc.push();
    await tick();
    expect(m.getEntitlements()).toEqual(once);
  });

  it('restore after reinstall brings the purchase back; nothing to restore grants nothing', async () => {
    const { rc, make } = setup();
    rc.grant(ANON, 'no_ads', null);
    rc.setDown(true);
    const m = make();
    await m.initialize();
    expect(m.getEntitlements().adsRemoved).toBe(false);
    expect((await m.restorePurchases()).status).toBe('failed');
    rc.setDown(false);
    const r = await m.restorePurchases();
    expect(r).toMatchObject({ status: 'restored', entitlements: { adsRemoved: true } });
    rc.revoke(ANON, 'no_ads');
    expect((await m.restorePurchases()).entitlements.adsRemoved).toBe(false);
  });

  it('cancelled subscription stays active until expiry; renewal extends it; refund removes it at once', async () => {
    const { rc, clock, make } = setup();
    rc.grant(ANON, 'no_ads', iso(T0 + 30 * DAY)); // cancelled: will not renew, but paid until T0+30d
    const m = make();
    await m.initialize();
    expect(m.getEntitlements().adsRemoved).toBe(true);
    clock.advance(20 * DAY);
    expect(m.getEntitlements().adsRemoved).toBe(true);
    rc.grant(ANON, 'no_ads', iso(T0 + 60 * DAY)); // renewed (or uncancelled)
    rc.push();
    await tick();
    expect(m.getEntitlements().adsRemovedExpiresAt).toBe(iso(T0 + 60 * DAY));
    rc.revoke(ANON, 'no_ads'); // refund / revocation: RevenueCat drops it from entitlements.active
    rc.push();
    await tick();
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: false, products: [] });
  });

  it('offline: the cached purchase holds across a restart; a store error never turns ads back on', async () => {
    const { rc, make } = setup();
    rc.grant(ANON, 'no_ads', null);
    const first = make();
    await first.initialize();
    expect(first.getEntitlements().adsRemoved).toBe(true);
    rc.setDown(true);
    const offline = make(false);
    await offline.initialize();
    expect(offline.getEntitlements().adsRemoved).toBe(true);
    const erroring = make(true);
    await erroring.initialize();
    expect(erroring.getEntitlements().adsRemoved).toBe(true);
  });

  it('expired subscription offline: grace period, then gone', async () => {
    const { rc, clock, make } = setup();
    rc.grant(ANON, 'no_ads', iso(T0 + 5 * DAY));
    await make().initialize();
    rc.setDown(true);
    clock.advance(6 * DAY);
    const m = make(false);
    await m.initialize();
    expect(m.getEntitlements().adsRemoved).toBe(true); // within the 3-day grace
    clock.advance(3 * DAY);
    expect(m.getEntitlements().adsRemoved).toBe(false);
  });

  it('account switch: B never gets A\'s entitlement, online or offline, even from a late push; A gets it back', async () => {
    const { rc, make } = setup();
    rc.grant('user-a', 'no_ads', null);
    rc.logIn('user-a');
    const m = make();
    await m.setAccount('user-a');
    await m.initialize();
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: true, accountKey: 'user-a' });

    // Offline sign-out and sign-in as B: the cache of A must not apply.
    m.setOnline(false);
    rc.logIn('user-b');
    expect((await m.setAccount('user-b')).adsRemoved).toBe(false);
    // A late push for A, before the source has answered for B, cannot be attributed and is ignored.
    rc.push('user-a');
    await tick();
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: false, accountKey: 'user-b' });

    // A restart as B, offline: still nothing from A.
    const restarted = make(false);
    await restarted.setAccount('user-b');
    await restarted.initialize();
    expect(restarted.getEntitlements().adsRemoved).toBe(false);

    // Back to A, online: the source confirms A's purchase again.
    rc.logIn('user-a');
    m.setOnline(true);
    expect(await m.setAccount('user-a')).toMatchObject({ adsRemoved: true, accountKey: 'user-a' });
  });

  it('an answer that started for A and arrives after the switch to B is dropped (fetch and restore)', async () => {
    const { rc, make } = setup();
    rc.grant('user-a', 'no_ads', null);
    rc.logIn('user-a');
    const m = make();
    await m.setAccount('user-a');
    await m.initialize();
    const release = rc.hold();
    const slowRestore = m.restorePurchases(); // started for A
    const slowSwitch = m.setAccount('user-a2'); // its fetch is in flight when the next switch happens
    await tick();
    rc.logIn('user-b');
    const toB = m.setAccount('user-b');
    release();
    expect((await slowRestore).status).toBe('failed');
    await slowSwitch;
    expect((await toB).adsRemoved).toBe(false);
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: false, accountKey: 'user-b' });
  });

  it('setAccount before initialize keeps the same account\'s cache: a paying user starting offline sees no ads (IAP-004)', async () => {
    const { rc, make } = setup();
    rc.grant('user-a', 'no_ads', null);
    rc.logIn('user-a');
    const first = make();
    await first.setAccount('user-a');
    await first.initialize();
    expect(first.getEntitlements().adsRemoved).toBe(true);
    const offline = make(false);
    await offline.setAccount('user-a');
    await offline.initialize();
    expect(offline.getEntitlements()).toMatchObject({ adsRemoved: true, accountKey: 'user-a' });
    // Not awaited, in either order: same result.
    const racy = make(false);
    const p = racy.setAccount('user-a');
    await racy.initialize();
    await p;
    expect(racy.getEntitlements().adsRemoved).toBe(true);
  });

  it('signed out (null) clears a signed-in account\'s cache; apps that never call setAccount keep device-wide entitlements', async () => {
    const { rc, make } = setup();
    rc.grant('user-a', 'no_ads', null);
    rc.logIn('user-a');
    const m = make();
    await m.setAccount('user-a');
    await m.initialize();
    m.setOnline(false);
    expect((await m.setAccount(null)).adsRemoved).toBe(false);
    expect(m.getEntitlements().accountKey).toBeUndefined();
    // Signed out: a late push for A does not apply; once the source has answered for the signed-out user,
    // an anonymous purchase does.
    rc.logIn(ANON);
    rc.push('user-a');
    await tick();
    expect(m.getEntitlements().adsRemoved).toBe(false);
    m.setOnline(true);
    expect((await m.setAccount(null)).adsRemoved).toBe(false);
    rc.grant(ANON, 'no_ads', null);
    rc.push();
    await tick();
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: true });
    expect(m.getEntitlements().accountKey).toBeUndefined();

    const legacy = setup();
    legacy.rc.grant(ANON, 'no_ads', null);
    await legacy.make().initialize();
    const again = legacy.make(false);
    await again.initialize();
    expect(again.getEntitlements()).toMatchObject({ adsRemoved: true });
    expect(again.getEntitlements().accountKey).toBeUndefined();
  });

  it('an update that names another account is ignored', async () => {
    const { make } = setup();
    const m = make(false);
    await m.setAccount('acct-b');
    await m.initialize();
    await m.setEntitlements({ adsRemoved: true, accountKey: 'acct-a' });
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: false, accountKey: 'acct-b' });
    await m.setEntitlements({ adsRemoved: true });
    expect(m.getEntitlements()).toMatchObject({ adsRemoved: true, accountKey: 'acct-b' });
  });
});
