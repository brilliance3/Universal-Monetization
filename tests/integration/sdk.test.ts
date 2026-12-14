import { describe, expect, it, vi } from 'vitest';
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

function make(o: Partial<CreateMonetizationOptions> = {}) {
  const provider = createMockProvider();
  const clock = createManualClock();
  const storage = createMemoryStorage();
  let n = 0;
  const m = createMonetization({ appId: 'test-game', preset: 'casual-game', provider, clock, storage, initialConsent: CONSENTED, online: true, idGenerator: () => `id${++n}`, ...o });
  return { m, provider, clock, storage };
}

/** Satisfy new-user protection: 3 sessions + 10 min usage. */
function graduate(m: ReturnType<typeof make>['m'], clock: ReturnType<typeof createManualClock>) {
  m.setContext('home');
  for (let i = 0; i < 12; i++) { clock.advance(MIN); m.setContext(i % 2 ? 'home' : 'gameplay'); }
  for (let i = 0; i < 3; i++) m.recordSessionCompleted();
}

const interstitialOn = { formats: { interstitial: true } };

describe('initialisation', () => {
  it('requires an appId', () => {
    expect(() => createMonetization({ appId: '' })).toThrow(TypeError);
  });

  it('initialises the provider in test mode by default and is idempotent', async () => {
    const { m, provider } = make();
    const [a, b] = await Promise.all([m.initialize(), m.initialize()]);
    expect(a).toBe(b);
    expect(a).toMatchObject({ ok: true, adsActive: true, providers: [{ id: 'mock', status: 'ready' }] });
    expect(provider.config).toMatchObject({ appId: 'test-game', testMode: true });
    expect(provider.calls.filter((c) => c.method === 'initialize')).toHaveLength(1);
  });

  it('passes explicit production mode and ad units through', async () => {
    const { m, provider } = make({ testMode: false, providerConfig: { appId: 'ca-app-pub-x~y', adUnits: { 'rewarded:home': 'unit' } } });
    await m.initialize();
    expect(provider.config).toMatchObject({ appId: 'ca-app-pub-x~y', testMode: false, adUnits: { 'rewarded:home': 'unit' } });
  });

  it('survives provider initialisation failure — the app keeps working', async () => {
    const provider = createMockProvider({ failInitialize: true });
    const { m } = make({ provider });
    const r = await m.initialize();
    expect(r.providers[0]!.status).toBe('failed');
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('PROVIDER_NOT_READY');
    expect((await m.showRewarded({ reward: { type: 'hint', amount: 1 } })).status).toBe('blocked');
    expect(m.getDiagnostics().providers[0]!.lastError).toMatch(/initialize failed/);
  });

  it('times out a hanging initialisation', async () => {
    const provider = createMockProvider();
    provider.initialize = () => new Promise(() => undefined);
    const { m } = make({ provider, timeouts: { providerCallMs: 10 } });
    expect((await m.initialize()).providers[0]!.status).toBe('failed');
  });

  it('works with no provider at all', async () => {
    const { m } = make({ provider: undefined });
    await m.initialize();
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('PROVIDER_NOT_READY');
    expect(m.check('rewarded').code).toBe('PROVIDER_NOT_READY');
  });

  it('invalid app config disables ads without throwing', async () => {
    const { m, provider } = make({ config: { frequency: { maxRewardedPerDay: -3 } } });
    const r = await m.initialize();
    expect(r.adsActive).toBe(false);
    expect(r.configErrors[0]!.path).toBe('config.frequency.maxRewardedPerDay');
    expect(provider.initialized).toBe(false);
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('ADS_DISABLED');
  });
});

describe('Experience Guard — context safety', () => {
  it('never shows any ad during gameplay, multiplayer or mirroring', async () => {
    const { m, provider, clock } = make({ config: interstitialOn });
    await m.initialize();
    graduate(m, clock);
    for (const ctx of ['gameplay', 'game_paused', 'multiplayer_active', 'screen_mirroring', 'payment_active', 'authentication', 'background', 'unknown'] as const) {
      m.setContext(ctx);
      const r = await m.showInterstitial();
      expect(r.status, ctx).toBe('blocked');
      expect(r.decision.allowed).toBe(false);
    }
    m.setContext('gameplay');
    expect((await m.showRewarded({ reward: { type: 'hint', amount: 1 } })).decision.code).toBe('ACTIVE_GAMEPLAY');
    expect(provider.calls.filter((c) => c.method === 'show')).toHaveLength(0);
  });

  it('shows an interstitial at a natural break only after new-user protection', async () => {
    const { m, provider, clock } = make({ config: interstitialOn });
    await m.initialize();
    m.setContext('game_completed');
    expect((await m.showInterstitial()).decision.code).toBe('NEW_USER_PROTECTION');
    graduate(m, clock);
    m.setContext('game_completed');
    const r = await m.showInterstitial();
    expect(r).toMatchObject({ status: 'completed', decision: { code: 'ALLOWED', requestOptions: { testMode: true, personalized: false } } });
    expect(provider.calls.find((c) => c.method === 'show')!.request).toMatchObject({ placementId: 'interstitial:game_completed', format: 'interstitial' });
    expect((await m.showInterstitial()).decision.code).toBe('COOLDOWN_ACTIVE');
  });

  it('interstitials are off by default (rewarded-first rollout)', async () => {
    const { m, clock } = make();
    await m.initialize();
    graduate(m, clock);
    m.setContext('game_completed');
    expect((await m.showInterstitial()).decision.code).toBe('ADS_DISABLED');
  });
});

describe('concurrency', () => {
  it('only one of many simultaneous requests is shown', async () => {
    const provider = createMockProvider({ latencyMs: 5 });
    const { m } = make({ provider });
    await m.initialize();
    m.setContext('home');
    const results = await Promise.all(Array.from({ length: 5 }, () => m.showRewarded({ reward: { type: 'hint', amount: 1 } })));
    expect(results.filter((r) => r.status === 'completed')).toHaveLength(1);
    expect(results.filter((r) => r.decision.code === 'AD_ALREADY_SHOWING')).toHaveLength(4);
    expect(provider.calls.filter((c) => c.method === 'show')).toHaveLength(1);
    // Lock is released afterwards.
    expect((await m.showRewarded({ reward: { type: 'hint', amount: 1 } })).status).toBe('completed');
  });
});

describe('frequency persistence', () => {
  it('daily limits survive an app restart and count impressions, not requests', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock();
    const provider = createMockProvider();
    const first = make({ storage, clock, provider });
    await first.m.initialize();
    first.m.setContext('home');
    provider.enqueue('rewarded', 'no_fill', 'failed');
    expect((await first.m.showRewarded({ reward: { type: 'hint', amount: 1 } })).decision.code).toBe('NO_FILL');
    expect((await first.m.showRewarded({ reward: { type: 'hint', amount: 1 } })).status).toBe('failed');
    for (let i = 0; i < 5; i++) expect((await first.m.showRewarded({ reward: { type: 'hint', amount: 1 } })).status).toBe('completed');
    expect((await first.m.canShow('rewarded')).code).toBe('DAILY_LIMIT_REACHED');
    await first.m.dispose();

    const second = make({ storage, clock, provider: createMockProvider() });
    await second.m.initialize();
    second.m.setContext('home');
    expect((await second.m.canShow('rewarded')).code).toBe('DAILY_LIMIT_REACHED');
    clock.advance(24 * 60 * MIN);
    expect((await second.m.canShow('rewarded')).code).toBe('ALLOWED');
  });
});

describe('calls before initialize()', () => {
  it('setContext() before initialize() cannot reset persisted daily limits (regression found by e2e)', async () => {
    const storage = createMemoryStorage();
    const clock = createManualClock();
    const first = make({ storage, clock });
    await first.m.initialize();
    first.m.setContext('home');
    for (let i = 0; i < 5; i++) await first.m.showRewarded({ reward: { type: 'hint', amount: 1 } });
    await first.m.dispose();

    // React runs child effects (useAppContext → setContext) before the provider's initialize().
    const second = make({ storage, clock });
    second.m.setContext('home');
    clock.advance(1000);
    second.m.check('rewarded');
    second.m.setContext('game_completed');
    second.m.setContext('home');
    await second.m.initialize();
    expect((await second.m.canShow('rewarded')).code).toBe('DAILY_LIMIT_REACHED');
  });
});

describe('Reward Engine', () => {
  it('grants exactly once and reports the transaction', async () => {
    const { m } = make();
    await m.initialize();
    m.setContext('game_failed');
    const onReward = vi.fn();
    const r = await m.showRewarded({ reward: { type: 'extra_try', amount: 1 }, onReward });
    expect(r).toMatchObject({ status: 'completed', rewardGranted: true, rewardOutcome: 'granted' });
    expect(onReward).toHaveBeenCalledTimes(1);
    expect(onReward.mock.calls[0]![0]).toMatchObject({ id: r.transactionId, status: 'granted', placement: 'rewarded:game_failed' });
  });

  it('does not grant when dismissed early or failed', async () => {
    const { m, provider } = make();
    await m.initialize();
    m.setContext('home');
    provider.enqueue('rewarded', 'dismissed', 'failed');
    const onReward = vi.fn();
    expect(await m.showRewarded({ reward: { type: 'hint', amount: 1 }, onReward })).toMatchObject({ rewardGranted: false, rewardOutcome: 'not_earned' });
    expect(await m.showRewarded({ reward: { type: 'hint', amount: 1 }, onReward })).toMatchObject({ rewardGranted: false, rewardOutcome: 'not_earned' });
    expect(onReward).not.toHaveBeenCalled();
  });

  it('still reports the grant when the app callback throws', async () => {
    const { m } = make();
    await m.initialize();
    m.setContext('home');
    const r = await m.showRewarded({ reward: { type: 'hint', amount: 1 }, onReward: () => { throw new Error('app bug'); } });
    expect(r.rewardGranted).toBe(true);
  });

  it('holds server-verified rewards for SSV', async () => {
    const { m } = make();
    await m.initialize();
    m.setContext('home');
    const r = await m.showRewarded({ reward: { type: 'ai_credit', amount: 5, requiresServerVerification: true } });
    expect(r).toMatchObject({ rewardGranted: false, rewardOutcome: 'pending_verification' });
    expect(m.getDiagnostics().pendingRewards).toHaveLength(1);
    const onReward = vi.fn();
    expect(await m.confirmRewardVerification(r.transactionId!, true, onReward)).toBe('granted');
    expect(await m.confirmRewardVerification(r.transactionId!, true, onReward)).toBe('duplicate');
    expect(onReward).toHaveBeenCalledTimes(1);
  });

  it('refuses competitive rewards before any ad is shown', async () => {
    const { m, provider } = make();
    await m.initialize();
    m.setContext('home');
    const r = await m.showRewarded({ reward: { type: 'attack', amount: 1, affectsCompetitiveOutcome: true } });
    expect(r.status).toBe('blocked');
    expect(r.decision.reason).toMatch(/competitive/);
    expect(provider.calls.some((c) => c.method === 'show')).toBe(false);
  });
});

describe('Fail Safe — provider faults (spec §19.2)', () => {
  it('a crashing SDK fails the ad, restores app state and trips the circuit breaker', async () => {
    const provider = createMockProvider({ defaultOutcome: 'throw' });
    const onAdStart = vi.fn();
    const onAdEnd = vi.fn();
    const { m, clock } = make({ provider, onAdStart, onAdEnd });
    await m.initialize();
    m.setContext('home');
    for (let i = 0; i < 3; i++) expect((await m.showRewarded({ reward: { type: 'hint', amount: 1 } })).status).toBe('failed');
    expect(onAdStart).toHaveBeenCalledTimes(3);
    expect(onAdEnd).toHaveBeenCalledTimes(3);
    expect(onAdEnd.mock.calls[0]![0]).toMatchObject({ status: 'failed' });
    const d = await m.canShow('rewarded');
    expect(d).toMatchObject({ code: 'PROVIDER_NOT_READY', reason: /suspended/ });
    expect(m.getDiagnostics().providers[0]!.suspendedUntil).not.toBeNull();
    clock.advance(10 * MIN + 1);
    provider.setDefaultOutcome('completed');
    expect((await m.canShow('rewarded')).code).toBe('ALLOWED');
  });

  it('a hung SDK times out and releases the lock', async () => {
    const provider = createMockProvider({ defaultOutcome: 'hang' });
    const onAdEnd = vi.fn();
    const { m } = make({ provider, onAdEnd, timeouts: { showMs: 20 } });
    await m.initialize();
    m.setContext('home');
    const r = await m.showRewarded({ reward: { type: 'hint', amount: 1 } });
    expect(r).toMatchObject({ status: 'failed', rewardGranted: false });
    expect(r.result!.reason).toMatch(/timed out/);
    expect(onAdEnd).toHaveBeenCalledTimes(1);
    expect(m.getDiagnostics().adShowing).toBe(false);
  });

  it('a provider returning garbage is treated as a failure', async () => {
    const provider = createMockProvider();
    provider.show = async () => undefined as never;
    const { m } = make({ provider });
    await m.initialize();
    m.setContext('home');
    expect((await m.showRewarded({ reward: { type: 'hint', amount: 1 } })).status).toBe('failed');
  });

  it('isReady errors and not-loaded ads block safely', async () => {
    const provider = createMockProvider();
    const { m } = make({ provider });
    await m.initialize();
    m.setContext('home');
    provider.setReady('rewarded', false);
    expect((await m.canShow('rewarded')).code).toBe('PROVIDER_NOT_READY');
    provider.isReady = async () => { throw new Error('boom'); };
    expect((await m.canShow('rewarded')).code).toBe('PROVIDER_NOT_READY');
  });

  it('unsupported formats return UNSUPPORTED_FORMAT, not an error', async () => {
    const { m, clock } = make({ provider: createMockProvider({ formats: ['rewarded'] }), config: interstitialOn });
    await m.initialize();
    graduate(m, clock);
    m.setContext('game_completed');
    expect((await m.showInterstitial()).decision.code).toBe('UNSUPPORTED_FORMAT');
  });

  it('app lifecycle callbacks that throw do not break the ad flow', async () => {
    const { m } = make({ onAdStart: () => { throw new Error('x'); }, onAdEnd: () => { throw new Error('y'); } });
    await m.initialize();
    m.setContext('home');
    expect((await m.showRewarded({ reward: { type: 'hint', amount: 1 } })).status).toBe('completed');
  });

  it('routes formats across several providers', async () => {
    const house = createMockProvider({ id: 'house', formats: ['house_ad'] });
    const network = createMockProvider({ id: 'network', formats: ['rewarded'] });
    const { m } = make({ provider: undefined, providers: [network, house] });
    await m.initialize();
    m.setContext('home');
    expect((await m.show('house_ad')).status).toBe('completed');
    expect(house.calls.some((c) => c.method === 'show')).toBe(true);
    expect(network.calls.some((c) => c.method === 'show')).toBe(false);
  });
});

describe('Privacy First', () => {
  it('without consent: no third-party ads, provider not initialised, house ads still possible', async () => {
    const { m, provider } = make({ initialConsent: undefined });
    const r = await m.initialize();
    expect(r.providers[0]!.status).toBe('deferred');
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('CONSENT_REQUIRED');
    expect(provider.initialized).toBe(false);
    expect((await m.show('house_ad')).status).toBe('completed'); // lazily initialises for the allowed format
    m.setConsent(CONSENTED);
    expect((await m.canShow('rewarded')).code).toBe('ALLOWED');
  });

  it('a failing consent adapter never grants ad requests', async () => {
    const { m } = make({ initialConsent: undefined, consent: { id: 'ump', gather: async () => { throw new Error('ump down'); } } });
    await m.initialize();
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('CONSENT_REQUIRED');
    expect(m.getDiagnostics().consent.status).toBe('unknown');
  });

  it('uses the consent adapter result', async () => {
    const { m } = make({ initialConsent: undefined, consent: { id: 'ump', gather: async () => CONSENTED } });
    await m.initialize();
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('ALLOWED');
  });

  it('passes the under-age-of-consent signal to the consent adapter', async () => {
    const gather = vi.fn(async () => CONSENTED);
    const { m } = make({ initialConsent: undefined, age: 'under_age_of_consent', consent: { id: 'ump', gather } });
    await m.initialize();
    expect(gather).toHaveBeenCalledWith({ underAgeOfConsent: true });
  });

  it('privacy options form: withdrawn consent stops third-party ads immediately', async () => {
    const { m } = make({
      initialConsent: undefined,
      consent: { id: 'ump', gather: async () => ({ ...CONSENTED, privacyOptionsRequired: true }), showPrivacyOptions: async () => ({ status: 'denied', canRequestAds: false, personalizedAdsAllowed: false }) },
    });
    await m.initialize();
    m.setContext('home');
    expect(m.getDiagnostics().consent.privacyOptionsRequired).toBe(true);
    const events: string[] = [];
    m.on('state_changed', (e) => events.push(e.detail ?? ''));
    const r = await m.showPrivacyOptions();
    expect(r).toMatchObject({ status: 'shown', consent: { status: 'denied', canRequestAds: false } });
    expect(events).toContain('consent');
    expect((await m.canShow('rewarded')).code).toBe('CONSENT_REQUIRED');
  });

  it('privacy options: unsupported without a form, failed (state unchanged) when the form errors or hangs', async () => {
    const plain = make();
    expect((await plain.m.showPrivacyOptions()).status).toBe('unsupported');
    const broken = make({ initialConsent: undefined, consent: { id: 'ump', gather: async () => CONSENTED, showPrivacyOptions: async () => { throw new Error('x'); } } });
    await broken.m.initialize();
    expect(await broken.m.showPrivacyOptions()).toMatchObject({ status: 'failed', consent: { status: 'obtained' } });
  });

  it('consent not required by config → ads allowed without a consent flow', async () => {
    const { m } = make({ initialConsent: undefined, config: { privacy: { consentRequired: false } } });
    await m.initialize();
    m.setContext('home');
    expect(m.getDiagnostics().consent.status).toBe('not_required');
    expect((await m.canShow('rewarded')).code).toBe('ALLOWED');
  });

  it('child-directed apps never initialise a third-party SDK', async () => {
    const { m, provider } = make({ preset: 'child-safe' });
    const r = await m.initialize();
    expect(r.adsActive).toBe(false);
    expect(provider.initialized).toBe(false);
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('ADS_DISABLED');
  });

  it('users signalled as children are protected in a general app', async () => {
    const { m, provider } = make({ age: 'child' });
    await m.initialize();
    expect(provider.initialized).toBe(false);
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('CHILD_PROTECTION');
    m.setAge('adult');
    expect((await m.canShow('rewarded')).code).toBe('ALLOWED');
  });
});

describe('entitlements', () => {
  it('premium users: no SDK init at start, no forced ads, opt-in rewarded still works lazily', async () => {
    const { m, provider, clock } = make({
      config: interstitialOn,
      entitlementSource: { id: 'store', getEntitlements: async () => ({ adsRemoved: true, products: ['remove_ads'], source: 'store' }) },
    });
    await m.initialize();
    expect(provider.initialized).toBe(false);
    graduate(m, clock);
    m.setContext('game_completed');
    expect((await m.showInterstitial()).decision.code).toBe('PREMIUM_USER');
    expect(await m.preload('interstitial')).toBe(false);
    expect(provider.initialized).toBe(false);
    expect((await m.showRewarded({ reward: { type: 'hint', amount: 1 } })).status).toBe('completed');
    expect(provider.initialized).toBe(true);
  });

  it('cached premium state survives offline restarts', async () => {
    const storage = createMemoryStorage();
    const a = make({ storage });
    await a.m.initialize();
    await a.m.setEntitlements({ adsRemoved: true });
    const b = make({ storage, online: false, entitlementSource: { id: 's', getEntitlements: async () => { throw new Error('should not be called offline'); } } });
    await b.m.initialize();
    expect(b.m.getEntitlements()).toMatchObject({ adsRemoved: true, source: 'local' });
  });

  it('restorePurchases', async () => {
    const restored = { adsRemoved: true, products: ['remove_ads'], source: 'store' as const };
    const { m } = make({ entitlementSource: { id: 's', getEntitlements: async () => ({ adsRemoved: false, products: [], source: 'store' }), restore: async () => restored } });
    await m.initialize();
    expect(await m.restorePurchases()).toEqual({ status: 'restored', entitlements: restored });
    const none = make();
    expect((await none.m.restorePurchases()).status).toBe('unsupported');
    const broken = make({ entitlementSource: { id: 's', getEntitlements: async () => restored, restore: async () => { throw new Error('store down'); } } });
    expect((await broken.m.restorePurchases()).status).toBe('failed');
  });
});

describe('Remote Control', () => {
  it('applies remote values, caches them, and falls back to the cache when fetch fails', async () => {
    const storage = createMemoryStorage();
    const remote = { id: 'rc', fetch: vi.fn(async () => ({ interstitial_enabled: true, interstitial_cooldown_seconds: 900 })) };
    const a = make({ storage, remoteConfig: remote });
    expect((await a.m.initialize()).remoteStatus).toBe('applied');
    expect(a.m.getPolicy()).toMatchObject({ config: { formats: { interstitial: true }, frequency: { interstitialCooldownSeconds: 900 } }, remoteAppliedKeys: ['interstitial_enabled', 'interstitial_cooldown_seconds'] });

    remote.fetch.mockRejectedValueOnce(new Error('network'));
    const b = make({ storage, remoteConfig: remote });
    await b.m.initialize();
    expect(b.m.getPolicy().config.formats.interstitial).toBe(true);
  });

  it('kill switch stops every ad immediately', async () => {
    let values: Record<string, boolean> = {};
    const { m } = make({ remoteConfig: { id: 'rc', fetch: async () => values } });
    await m.initialize();
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('ALLOWED');
    values = { monetization_kill_switch: true };
    await m.refreshRemoteConfig();
    expect((await m.canShow('rewarded'))).toMatchObject({ code: 'ADS_DISABLED', reason: 'kill switch active' });
  });

  it('invalid remote config is rejected and the validated config is kept', async () => {
    const { m } = make({ remoteConfig: { id: 'rc', fetch: async () => ({ interstitial_enabled: 'perhaps' }) } });
    expect((await m.initialize()).remoteStatus).toBe('rejected');
    expect(m.getPolicy().config.formats.interstitial).toBe(false);
  });

  it('remote cannot override the app-locked policy', async () => {
    const { m } = make({ lockedPolicy: { formats: { interstitial: false } }, remoteConfig: { id: 'rc', fetch: async () => ({ interstitial_enabled: true }) } });
    await m.initialize();
    expect(m.getPolicy().config.formats.interstitial).toBe(false);
  });

  it('skips the fetch when offline and times out slow fetches', async () => {
    const fetch = vi.fn(async () => ({}));
    const off = make({ online: false, remoteConfig: { id: 'rc', fetch } });
    await off.m.initialize();
    expect(fetch).not.toHaveBeenCalled();
    const slow = make({ remoteConfig: { id: 'rc', fetch: () => new Promise(() => undefined) }, timeouts: { remoteConfigMs: 10 } });
    expect((await slow.m.initialize()).remoteStatus).toBe('none');
  });

  it('setEnabled(false) disables; setEnabled(true) cannot override the kill switch', async () => {
    const { m } = make({ killSwitch: true });
    await m.initialize();
    m.setContext('home');
    m.setEnabled(true);
    expect((await m.canShow('rewarded')).code).toBe('ADS_DISABLED');
    const other = make();
    await other.m.initialize();
    other.m.setContext('home');
    other.m.setEnabled(false);
    expect((await other.m.canShow('rewarded')).reason).toMatch(/by app/);
  });
});

describe('connectivity, preload, sync check, events, diagnostics, dispose', () => {
  it('offline → OFFLINE; preload refuses offline', async () => {
    const { m } = make();
    await m.initialize();
    m.setContext('home');
    m.setOnline(false);
    expect((await m.canShow('rewarded')).code).toBe('OFFLINE');
    expect(await m.preload('rewarded')).toBe(false);
    m.setOnline(true);
    expect(await m.preload('rewarded')).toBe(true);
  });

  it('preload carries the current privacy request options (ads are personalised at load time)', async () => {
    const { m, provider } = make({ age: 'under_age_of_consent' });
    await m.initialize();
    m.setContext('home');
    expect(await m.preload('rewarded')).toBe(true);
    const req = provider.calls.find((c) => c.method === 'preload')!.request!;
    expect(req.options).toEqual({ personalized: false, childDirectedTreatment: false, underAgeOfConsent: true, testMode: true });
  });

  it('providers start with request options derived from privacy state', async () => {
    const { m, provider } = make({ config: { privacy: { audience: 'mixed' } } });
    await m.initialize();
    expect(provider.config?.requestOptions).toMatchObject({ childDirectedTreatment: true, personalized: false, testMode: true });
  });

  it('preload is skipped while the provider is suspended by the circuit breaker', async () => {
    const provider = createMockProvider();
    const { m } = make({ provider, circuitBreakerThreshold: 1 });
    await m.initialize();
    m.setContext('home');
    provider.enqueue('rewarded', 'throw');
    await m.showRewarded({ reward: { type: 'hint', amount: 1 } });
    expect(await m.preload('rewarded')).toBe(false);
  });

  it('corrupt or unreadable cached state is ignored (fail safe)', async () => {
    const storage = createMemoryStorage();
    await storage.set('um:test-game:remote:v1', '{not json');
    await storage.set('um:test-game:entitlements:v1', JSON.stringify({ adsRemoved: 'yes' }));
    const a = make({ storage });
    expect((await a.m.initialize()).ok).toBe(true);
    expect(a.m.getEntitlements().adsRemoved).toBe(false);
    expect(a.m.getPolicy().remoteStatus).toBe('none');

    const failing = { get: async () => { throw new Error('io'); }, set: async () => { throw new Error('io'); }, remove: async () => undefined };
    const b = make({ storage: failing });
    expect((await b.m.initialize()).ok).toBe(true);
    await b.m.setEntitlements({ adsRemoved: true });
    expect(b.m.getEntitlements().adsRemoved).toBe(true);
  });

  it('preload failures are swallowed', async () => {
    const provider = createMockProvider();
    provider.preload = async () => { throw new Error('x'); };
    const { m } = make({ provider });
    await m.initialize();
    m.setContext('home');
    expect(await m.preload('rewarded')).toBe(false);
  });

  it('check() is synchronous and works before initialisation', async () => {
    const { m } = make();
    m.setContext('home');
    expect(m.check('rewarded').code).toBe('PROVIDER_NOT_READY');
    await m.initialize();
    expect(m.check('rewarded').code).toBe('ALLOWED');
    m.setContext('gameplay');
    expect(m.check('rewarded').code).toBe('ACTIVE_GAMEPLAY');
  });

  it('canShow before initialize triggers initialisation', async () => {
    const { m } = make();
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('ALLOWED');
  });

  it('emits telemetry-safe events only', async () => {
    const { m } = make();
    const events: MonetizationEvent[] = [];
    m.on('*', (e) => events.push(e));
    const off = m.on('reward', () => { throw new Error('listener bug'); });
    await m.initialize();
    m.setContext('home');
    await m.showRewarded({ reward: { type: 'hint', amount: 1 } });
    off();
    const types = new Set(events.map((e) => e.type));
    for (const t of ['initialized', 'config_applied', 'context_changed', 'decision', 'ad_start', 'impression', 'reward', 'ad_end']) expect(types).toContain(t);
    const allowed = new Set(['schemaVersion', 'type', 'at', 'appId', 'sessionId', 'format', 'context', 'code', 'status', 'providerId', 'placementId', 'detail']);
    for (const e of events) for (const k of Object.keys(e)) expect(allowed.has(k), k).toBe(true);
  });

  it('diagnostics expose state for `bum doctor`-style debugging', async () => {
    const { m, clock } = make();
    await m.initialize();
    m.setContext('home');
    clock.advance(5000);
    await m.canShow('rewarded');
    const d = m.getDiagnostics();
    expect(d).toMatchObject({ appId: 'test-game', initialized: true, testMode: true, context: 'home', online: true });
    expect(d.recentDecisions.at(-1)!.code).toBe('ALLOWED');
    for (let i = 0; i < 30; i++) m.check('rewarded');
    expect(m.getDiagnostics().recentDecisions).toHaveLength(20);
    expect(m.getContext()).toBe('home');
  });

  it('dispose destroys providers, stops ads and is idempotent', async () => {
    const { m, provider } = make();
    await m.initialize();
    m.setContext('home');
    await m.dispose();
    await m.dispose();
    expect(provider.calls.filter((c) => c.method === 'destroy')).toHaveLength(1);
    expect((await m.canShow('rewarded')).code).toBe('ADS_DISABLED');
  });

  it('follows browser online/offline events when online is not forced', async () => {
    const listeners: Record<string, () => void> = {};
    const g = globalThis as Record<string, unknown>;
    g.addEventListener = (t: string, l: () => void) => { listeners[t] = l; };
    g.removeEventListener = (t: string) => { delete listeners[t]; };
    try {
      const provider = createMockProvider();
      const m = createMonetization({ appId: 'web', provider, storage: createMemoryStorage(), initialConsent: CONSENTED, clock: createManualClock() });
      await m.initialize();
      m.setContext('home');
      listeners['offline']!();
      expect((await m.canShow('rewarded')).code).toBe('OFFLINE');
      listeners['online']!();
      expect((await m.canShow('rewarded')).code).toBe('ALLOWED');
      await m.dispose();
      expect(listeners['online']).toBeUndefined();
    } finally {
      delete g.addEventListener;
      delete g.removeEventListener;
    }
  });
});
