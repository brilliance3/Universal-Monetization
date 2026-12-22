import { describe, expect, it } from 'vitest';
import { createManualClock, createMemoryStorage, createMonetization } from '@brilliance/monetization';
import { ADMOB_TEST_AD_UNITS, createAdMobConsentAdapter, createAdMobProvider } from '@brilliance/monetization-adapter-admob';
import { FakeAdMobPlugin } from '../fixtures/fake-admob-plugin.js';

const AD_TRAFFIC = ['initialize', 'prepareRewardVideoAd', 'prepareInterstitial', 'prepareRewardInterstitialAd', 'loadAppOpen', 'showRewardVideoAd', 'showInterstitial', 'showRewardInterstitialAd', 'showAppOpen'];

function make(platform: 'android' | 'ios', age?: 'under_age_of_consent' | 'adult') {
  const plugin = new FakeAdMobPlugin();
  const m = createMonetization({
    appId: 'admob-it',
    preset: 'casual-game',
    provider: createAdMobProvider({ plugin, platform, rewardGraceMs: 10 }),
    consent: createAdMobConsentAdapter({ plugin, platform }),
    // These cases check consent gathered at start; the default (first ad) is in consent-timing.test.ts.
    consentTiming: 'app_start',
    storage: createMemoryStorage(),
    clock: createManualClock(),
    online: true,
    ...(age ? { age } : {}),
  });
  const adTraffic = () => plugin.calls.filter((c) => AD_TRAFFIC.includes(c.method));
  return { m, plugin, adTraffic };
}

describe('AdMob + UMP through the SDK core', () => {
  it('makes no SDK initialisation or ad request before UMP allows ads', async () => {
    const { m, plugin, adTraffic } = make('android');
    plugin.consentInfo = { status: 'REQUIRED', isConsentFormAvailable: true, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
    plugin.consentAfterForm = { status: 'REQUIRED', isConsentFormAvailable: true, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
    await m.initialize();
    m.setContext('home');
    expect(plugin.callsTo('showConsentForm')).toHaveLength(1);
    expect((await m.canShow('rewarded')).code).toBe('CONSENT_REQUIRED');
    await m.preload('rewarded');
    expect(await m.showRewarded({ reward: { type: 'coins', amount: 1 } })).toMatchObject({ status: 'blocked', rewardGranted: false });
    expect(adTraffic()).toEqual([]);

    // The user opens the privacy options form and consents: ads start, in test mode.
    plugin.consentInfo = { status: 'OBTAINED', canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' };
    expect((await m.showPrivacyOptions()).status).toBe('shown');
    const r = await m.showRewarded({ reward: { type: 'coins', amount: 1 } });
    expect(r).toMatchObject({ status: 'completed', rewardGranted: true });
    expect(plugin.callsTo('initialize')).toHaveLength(1);
    expect(plugin.callsTo('initialize')[0]!.args).toMatchObject({ initializeForTesting: true });
    expect(plugin.callsTo('prepareRewardVideoAd')[0]!.args).toMatchObject({ adId: ADMOB_TEST_AD_UNITS.android.rewarded, isTesting: true });
  });

  it('starts AdMob after UMP says consent is not required, and requests ATT on iOS only after it', async () => {
    const { m, plugin } = make('ios');
    await m.initialize();
    const order = plugin.calls.map((c) => c.method);
    expect(order.indexOf('requestConsentInfo')).toBeLessThan(order.indexOf('requestTrackingAuthorization'));
    expect(order.indexOf('requestTrackingAuthorization')).toBeLessThan(order.indexOf('initialize'));
    expect(m.getDiagnostics().consent).toMatchObject({ status: 'not_required', canRequestAds: true, attStatus: 'denied' });
  });

  it('passes the under-age signal to UMP and to the SDK request configuration', async () => {
    const { m, plugin } = make('android', 'under_age_of_consent');
    await m.initialize();
    expect(plugin.callsTo('requestConsentInfo')[0]!.args).toMatchObject({ tagForUnderAgeOfConsent: true });
    m.setContext('home');
    const r = await m.showRewarded({ reward: { type: 'coins', amount: 1 } });
    expect(r).toMatchObject({ status: 'completed', rewardGranted: true });
    expect(plugin.callsTo('initialize')[0]!.args).toMatchObject({ tagForUnderAgeOfConsent: true, tagForChildDirectedTreatment: false });
    expect(plugin.callsTo('prepareRewardVideoAd')[0]!.args).toMatchObject({ npa: true, isTesting: true });
  });
});

describe('AdMob SSV through the SDK core', () => {
  it('keeps a server-verified reward pending with its reference until the verdict arrives', async () => {
    const plugin = new FakeAdMobPlugin();
    const storage = createMemoryStorage();
    const m = createMonetization({
      appId: 'admob-ssv', preset: 'casual-game', storage, clock: createManualClock(), online: true,
      provider: createAdMobProvider({ plugin, platform: 'android', ssv: {}, idGenerator: () => 'ssv-ref-1' }),
      initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false },
    });
    await m.initialize();
    m.setContext('home');
    const granted: string[] = [];
    const r = await m.showRewarded({ reward: { type: 'ai_credit', amount: 1, requiresServerVerification: true }, onReward: (tx) => { granted.push(tx.id); } });
    expect(r).toMatchObject({ status: 'completed', rewardOutcome: 'pending_verification', rewardGranted: false, verificationRef: 'ssv-ref-1' });
    expect(m.getDiagnostics().pendingRewards).toEqual([expect.objectContaining({ id: r.transactionId, verificationRef: 'ssv-ref-1' })]);
    expect(await m.confirmRewardVerification(r.transactionId!, true, (tx) => { granted.push(tx.id); })).toBe('granted');
    expect(await m.confirmRewardVerification(r.transactionId!, true)).toBe('duplicate');
    expect(granted).toEqual([r.transactionId]);
  });
});

describe('SSV end to end (client reference → signed callback → verdict → grant)', () => {
  it('grants a server-verified reward only after the signed callback is recorded', async () => {
    const { createMemorySsvStore, handleAdMobSsv, verdictFor } = await import('@brilliance/monetization-ssv');
    const { createSsvSigner } = await import('../fixtures/ssv-signer.js');
    const signer = createSsvSigner();
    const store = createMemorySsvStore();
    const plugin = new FakeAdMobPlugin();
    const m = createMonetization({
      appId: 'ssv-e2e', preset: 'casual-game', storage: createMemoryStorage(), clock: createManualClock(), online: true,
      provider: createAdMobProvider({ plugin, platform: 'android', ssv: {} }),
      initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false },
    });
    await m.initialize();
    m.setContext('home');
    const r = await m.showRewarded({ reward: { type: 'ai_credit', amount: 1, requiresServerVerification: true } });
    expect(r.rewardOutcome).toBe('pending_verification');
    const ref = r.verificationRef!;
    expect(await verdictFor(store, ref)).toEqual({ verified: null });

    // AdMob calls the server with the reference the device attached at load time.
    const callback = signer.query({ ad_network: '1', ad_unit: '2', custom_data: ref, reward_amount: '1', reward_item: 'ai_credit', timestamp: String(Date.now()), transaction_id: 'admob-tx-1' });
    expect((await handleAdMobSsv(callback, { keys: signer.keys, store })).outcome).toBe('recorded');

    const verdict = await verdictFor(store, ref);
    expect(verdict.verified).toBe(true);
    expect(await m.confirmRewardVerification(r.transactionId!, verdict.verified === true)).toBe('granted');
  });
});
