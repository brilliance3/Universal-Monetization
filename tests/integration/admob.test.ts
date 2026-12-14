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
