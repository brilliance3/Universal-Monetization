import { describe, expect, it } from 'vitest';
import {
  createManualClock,
  createMemoryStorage,
  createMockProvider,
  createMonetization,
  type ConsentState,
  type CreateMonetizationOptions,
  type MonetizationEvent,
} from '@brilliance/monetization';

const CONSENTED: ConsentState = { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false };
const MIN = 60_000;
const bannerOn: CreateMonetizationOptions['config'] = { formats: { banner: true }, placements: { banner: ['home', 'idle'] } };

function make(o: Partial<CreateMonetizationOptions> = {}) {
  const provider = (o.provider as ReturnType<typeof createMockProvider> | undefined) ?? createMockProvider();
  const clock = createManualClock();
  const storage = createMemoryStorage();
  let n = 0;
  const m = createMonetization({ appId: 'test-game', preset: 'casual-game', clock, storage, initialConsent: CONSENTED, online: true, idGenerator: () => `id${++n}`, config: bannerOn, ...o, provider });
  return { m, provider, clock };
}

function graduate(m: ReturnType<typeof make>['m'], clock: ReturnType<typeof createManualClock>) {
  m.setContext('home');
  for (let i = 0; i < 12; i++) { clock.advance(MIN); m.setContext(i % 2 ? 'home' : 'gameplay'); }
  for (let i = 0; i < 3; i++) m.recordSessionCompleted();
  m.setContext('home');
}

/** Let fire-and-forget banner reconciliation finish. */
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function ready(o: Partial<CreateMonetizationOptions> = {}) {
  const t = make(o);
  await t.m.initialize();
  graduate(t.m, t.clock);
  await settle();
  return t;
}

const count = (p: ReturnType<typeof createMockProvider>, method: string) => p.calls.filter((c) => c.method === method && c.format === 'banner').length;

describe('banner', () => {
  it('is off by default in the casual-game preset', async () => {
    const { m, clock } = make({ config: {} });
    await m.initialize();
    graduate(m, clock);
    const r = await m.showBanner();
    expect(r.status).toBe('blocked');
    expect(m.isBannerVisible()).toBe(false);
  });

  it('places a banner in an allowed placement and keeps it until hideBanner()', async () => {
    const { m, provider } = await ready();
    const events: MonetizationEvent[] = [];
    m.on('*', (e) => events.push(e));
    const r = await m.showBanner();
    expect(r.status).toBe('completed');
    expect(r.decision.allowed).toBe(true);
    expect(m.isBannerVisible()).toBe(true);
    expect(count(provider, 'show')).toBe(1);
    expect(events.some((e) => e.type === 'state_changed' && e.detail === 'banner_shown')).toBe(true);

    // Asking again while on screen does not request a second banner.
    expect((await m.showBanner()).status).toBe('completed');
    m.setContext('idle');
    await settle();
    expect(count(provider, 'show')).toBe(1);

    await m.hideBanner();
    expect(m.isBannerVisible()).toBe(false);
    expect(count(provider, 'hide')).toBe(1);
    expect(events.some((e) => e.detail === 'banner_hidden:removed')).toBe(true);
  });

  it('show("banner") is the same as showBanner()', async () => {
    const { m } = await ready();
    expect((await m.show('banner')).status).toBe('completed');
    expect(m.isBannerVisible()).toBe(true);
  });

  it('takes the banner down when gameplay starts and puts it back afterwards', async () => {
    const { m, provider } = await ready();
    await m.showBanner();
    m.setContext('gameplay');
    await settle();
    expect(m.isBannerVisible()).toBe(false);
    expect(count(provider, 'hide')).toBe(1);

    m.setContext('home');
    await settle();
    expect(m.isBannerVisible()).toBe(true);
    expect(count(provider, 'show')).toBe(2);

    await m.hideBanner();
    m.setContext('gameplay');
    m.setContext('home');
    await settle();
    expect(m.isBannerVisible()).toBe(false);
    expect(count(provider, 'show')).toBe(2);
  });

  it('is blocked in a context that is not a banner placement', async () => {
    const { m } = await ready();
    m.setContext('game_completed');
    const r = await m.showBanner();
    expect(r).toMatchObject({ status: 'blocked', decision: { code: 'UNSAFE_CONTEXT' } });
    // Still wanted: it appears once the app moves to a banner placement.
    m.setContext('home');
    await settle();
    expect(m.isBannerVisible()).toBe(true);
  });

  it.each([
    ['payment_active', 'UNSAFE_CONTEXT'],
    ['multiplayer_active', 'MULTIPLAYER_ACTIVE'],
  ])('never stays on screen in %s', async (context, code) => {
    const { m } = await ready();
    await m.showBanner();
    const events: MonetizationEvent[] = [];
    m.on('state_changed', (e) => events.push(e));
    m.setContext(context);
    await settle();
    expect(m.isBannerVisible()).toBe(false);
    expect(events.some((e) => e.detail === `banner_hidden:${code}`)).toBe(true);
  });

  it('comes down when consent is withdrawn', async () => {
    const { m } = await ready();
    await m.showBanner();
    m.setConsent({ status: 'required', canRequestAds: false, personalizedAdsAllowed: false });
    await settle();
    expect(m.isBannerVisible()).toBe(false);
    expect((await m.showBanner()).decision.code).toBe('CONSENT_REQUIRED');
  });

  it('comes down when the user buys ad removal', async () => {
    const { m } = await ready();
    await m.showBanner();
    await m.setEntitlements({ adsRemoved: true });
    await settle();
    expect(m.isBannerVisible()).toBe(false);
    expect((await m.showBanner()).decision.code).toBe('PREMIUM_USER');
  });

  it('comes down when ads are disabled at runtime and returns when re-enabled', async () => {
    const { m } = await ready();
    await m.showBanner();
    m.setEnabled(false);
    await settle();
    expect(m.isBannerVisible()).toBe(false);
    m.setEnabled(true);
    await settle();
    expect(m.isBannerVisible()).toBe(true);
  });

  it('comes down on the remote kill switch', async () => {
    let values: Record<string, boolean> = {};
    const { m } = await ready({ remoteConfig: { id: 'rc', fetch: async () => values } });
    await m.showBanner();
    values = { monetization_kill_switch: true };
    await m.refreshRemoteConfig();
    await settle();
    expect(m.isBannerVisible()).toBe(false);
  });

  it('respects new-user protection', async () => {
    const { m } = make();
    await m.initialize();
    m.setContext('home');
    expect((await m.showBanner()).decision.code).toBe('NEW_USER_PROTECTION');
    expect(m.isBannerVisible()).toBe(false);
  });

  it('is unsupported by a provider that cannot remove a banner', async () => {
    const provider = createMockProvider();
    delete (provider as { hide?: unknown }).hide;
    const { m } = await ready({ provider });
    const r = await m.showBanner();
    expect(r.status).toBe('blocked');
    expect(m.isBannerVisible()).toBe(false);
    expect(provider.calls.some((c) => c.method === 'show')).toBe(false);
  });

  it('takes down a banner that finished loading after gameplay started', async () => {
    const { m, provider } = await ready({ provider: createMockProvider({ latencyMs: 20 }) });
    const pending = m.showBanner();
    await settle(5);
    expect(provider.inFlight).toBe(1);
    m.setContext('gameplay');
    const r = await pending;
    await settle();
    expect(r.status).toBe('blocked');
    expect(r.decision.code).toBe('ACTIVE_GAMEPLAY');
    expect(m.isBannerVisible()).toBe(false);
    expect(count(provider, 'hide')).toBe(1);
  });

  it('takes down a banner that finished loading after hideBanner()', async () => {
    const { m, provider } = await ready({ provider: createMockProvider({ latencyMs: 20 }) });
    const pending = m.showBanner();
    await settle(5);
    expect(provider.inFlight).toBe(1);
    await m.hideBanner();
    await pending;
    expect(m.isBannerVisible()).toBe(false);
    expect(count(provider, 'hide')).toBe(1);
  });

  it('reports no fill and failures without throwing', async () => {
    const { m, provider } = await ready();
    provider.enqueue('banner', 'no_fill', 'throw');
    expect((await m.showBanner()).decision.code).toBe('NO_FILL');
    expect((await m.showBanner()).status).toBe('failed');
    expect(m.isBannerVisible()).toBe(false);
  });

  it('survives a provider whose hide() throws', async () => {
    const provider = createMockProvider();
    provider.hide = async () => { throw new Error('boom'); };
    const { m } = await ready({ provider });
    await m.showBanner();
    await expect(m.hideBanner()).resolves.toBeUndefined();
    expect(m.isBannerVisible()).toBe(false);
  });

  it('removes the banner on dispose', async () => {
    const { m, provider } = await ready();
    await m.showBanner();
    await m.dispose();
    expect(count(provider, 'hide')).toBe(1);
    expect(m.isBannerVisible()).toBe(false);
  });

  it('does not block or get blocked by full-screen ads', async () => {
    const { m } = await ready();
    await m.showBanner();
    const r = await m.showRewarded({ reward: { type: 'hint', amount: 1 } });
    expect(r.status).toBe('completed');
    expect(m.isBannerVisible()).toBe(true);
  });
});
