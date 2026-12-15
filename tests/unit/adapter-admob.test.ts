import { describe, expect, it } from 'vitest';
import type { AdRequestOptions, ProviderConfig } from '@brilliance/monetization-config-schema';
import { ADMOB_TEST_AD_UNITS, ADMOB_TEST_BANNER_UNITS, GOOGLE_TEST_PUBLISHER_ID, createAdMobConsentAdapter, createAdMobProvider } from '@brilliance/monetization-adapter-admob';
import { FakeAdMobPlugin } from '../fixtures/fake-admob-plugin.js';

const opts = (o: Partial<AdRequestOptions> = {}): AdRequestOptions => ({ personalized: true, childDirectedTreatment: false, underAgeOfConsent: false, testMode: true, ...o });
const cfg = (o: Partial<ProviderConfig> = {}): ProviderConfig => ({ appId: 'com.example.game', testMode: true, adUnits: {}, requestOptions: opts(), ...o });
const req = (format: 'rewarded' | 'interstitial' | 'rewarded_interstitial' | 'app_open', o: Partial<AdRequestOptions> = {}, placementId = `p_${format}`) =>
  ({ placementId, format, requestId: `r-${format}-${Math.random()}`, options: opts(o) });

async function setup(platform: 'android' | 'ios' | 'web' = 'android', config = cfg(), extra: Record<string, unknown> = {}) {
  const plugin = new FakeAdMobPlugin();
  const provider = createAdMobProvider({ plugin, platform, ...extra });
  await provider.initialize(config);
  return { plugin, provider };
}

describe('AdMob provider: test mode and request options', () => {
  it('forces Google demo units and isTesting in test mode, whatever the app configured', async () => {
    const { plugin, provider } = await setup('android', cfg({ adUnits: { rewarded: 'ca-app-pub-1111111111111111/2222222222' } }));
    const result = await provider.show(req('rewarded'));
    expect(result.status).toBe('completed');
    const load = plugin.callsTo('prepareRewardVideoAd')[0]!.args as { adId: string; isTesting: boolean; npa: boolean };
    expect(load.adId).toBe(ADMOB_TEST_AD_UNITS.android.rewarded);
    expect(load.adId.startsWith(GOOGLE_TEST_PUBLISHER_ID)).toBe(true);
    expect(load.isTesting).toBe(true);
  });

  it('uses iOS demo units on iOS', async () => {
    const { plugin, provider } = await setup('ios');
    await provider.preload(req('interstitial'));
    expect((plugin.callsTo('prepareInterstitial')[0]!.args as { adId: string }).adId).toBe(ADMOB_TEST_AD_UNITS.ios.interstitial);
  });

  it('initializes with testing flags, test devices and child/under-age tags', async () => {
    const { plugin } = await setup('android', cfg({ requestOptions: opts({ childDirectedTreatment: true, underAgeOfConsent: true }) }), { testDeviceIds: ['DEVICE'] });
    expect(plugin.callsTo('initialize')[0]!.args).toEqual({ initializeForTesting: true, testingDevices: ['DEVICE'], tagForChildDirectedTreatment: true, tagForUnderAgeOfConsent: true });
  });

  it('does not register test devices in production', async () => {
    const { plugin } = await setup('android', cfg({ testMode: false, requestOptions: undefined }), { testDeviceIds: ['DEVICE'] });
    expect(plugin.callsTo('initialize')[0]!.args).toEqual({ initializeForTesting: false, tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false });
  });

  it('requests non-personalised ads when personalisation is not allowed', async () => {
    const { plugin, provider } = await setup();
    await provider.preload(req('interstitial', { personalized: false }));
    expect((plugin.callsTo('prepareInterstitial')[0]!.args as { npa: boolean }).npa).toBe(true);
  });

  it('in production uses configured units, placement overrides first, and supports only configured formats', async () => {
    const { plugin, provider } = await setup('android', cfg({ testMode: false, adUnits: { interstitial: 'ca-app-pub-1/1', p_special: 'ca-app-pub-1/9' } }), { adUnits: { rewarded: 'ca-app-pub-1/2' } });
    expect(provider.supports('interstitial')).toBe(true);
    expect(provider.supports('rewarded')).toBe(true);
    expect(provider.supports('app_open')).toBe(false);
    expect(provider.supports('banner')).toBe(false);
    await provider.preload(req('interstitial', { testMode: false }, 'p_special'));
    const load = plugin.callsTo('prepareInterstitial')[0]!.args as { adId: string; isTesting: boolean };
    expect(load).toMatchObject({ adId: 'ca-app-pub-1/9', isTesting: false });
    expect(await provider.isReady('app_open')).toBe(false);
    const r = await provider.show(req('app_open', { testMode: false }));
    expect(r).toMatchObject({ status: 'failed', impressionRecorded: false });
  });

  it('supports nothing on the web build', async () => {
    const { plugin, provider } = await setup('web');
    expect(provider.supports('rewarded')).toBe(false);
    expect(await provider.isReady('rewarded')).toBe(false);
    expect((await provider.show(req('rewarded'))).status).toBe('unsupported');
    expect(plugin.callsTo('initialize')).toHaveLength(0);
  });
});

describe('AdMob provider: show lifecycle', () => {
  it('completes a rewarded ad only on dismissal, with reward and impression revenue', async () => {
    const { plugin, provider } = await setup();
    const result = await provider.show(req('rewarded'));
    expect(result).toMatchObject({ status: 'completed', impressionRecorded: true, rewardEarned: true, revenue: { valueMicros: 12_000, currency: 'USD', precision: 'estimated' } });
    expect(plugin.listenerCount()).toBe(0);
  });

  it('reports an early-closed rewarded ad as dismissed without reward, still counting the impression', async () => {
    const { plugin, provider } = await setup();
    plugin.showOutcome.rewarded = 'early_close';
    const result = await provider.show(req('rewarded'));
    expect(result).toMatchObject({ status: 'dismissed', impressionRecorded: true, rewardEarned: false });
  });

  it('completes interstitial, rewarded interstitial and app open ads', async () => {
    const { provider } = await setup();
    for (const f of ['interstitial', 'rewarded_interstitial', 'app_open'] as const) {
      const r = await provider.show(req(f));
      expect(r.status, f).toBe('completed');
      expect(r.impressionRecorded, f).toBe(true);
    }
  });

  it('records the impression from the showed event when no impression event arrives', async () => {
    const { plugin, provider } = await setup();
    plugin.emitImpression = false;
    const r = await provider.show(req('interstitial'));
    expect(r).toMatchObject({ status: 'completed', impressionRecorded: true });
    expect(r.revenue).toBeUndefined();
  });

  it('treats no fill as no_fill, not as a provider failure', async () => {
    const { plugin, provider } = await setup();
    plugin.load.interstitial = 'no_fill';
    expect(await provider.show(req('interstitial'))).toMatchObject({ status: 'no_fill', impressionRecorded: false });
  });

  it('reports load errors, show failures and show rejections as failed without impressions', async () => {
    const { plugin, provider } = await setup();
    plugin.load.interstitial = 'error';
    expect(await provider.show(req('interstitial'))).toMatchObject({ status: 'failed', impressionRecorded: false, reason: 'Network error' });
    await expect(provider.preload(req('interstitial'))).rejects.toThrow('Network error');
    plugin.load.interstitial = 'ok';
    plugin.showOutcome.interstitial = 'fail_to_show';
    expect(await provider.show(req('interstitial'))).toMatchObject({ status: 'failed', impressionRecorded: false });
    plugin.showOutcome.rewarded = 'reject';
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'failed', impressionRecorded: false, reason: 'Activity not available' });
    expect(plugin.listenerCount()).toBe(0);
  });

  it('gives up on a load that never answers', async () => {
    const { plugin, provider } = await setup('android', cfg(), { loadTimeoutMs: 20 });
    plugin.load.rewarded = 'hang';
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'failed', reason: 'AdMob rewarded load timed out' });
  });

  it('settles as failed when the SDK never reports the end of the ad', async () => {
    const { plugin, provider } = await setup('android', cfg(), { maxShowMs: 30 });
    plugin.showOutcome.interstitial = 'hang';
    expect(await provider.show(req('interstitial'))).toMatchObject({ status: 'failed', impressionRecorded: false });
    expect(plugin.listenerCount()).toBe(0);
  });
});

describe('AdMob provider: readiness and loaded-ad reuse', () => {
  it('preloads once and reuses the loaded ad; ads are single-use', async () => {
    const { plugin, provider } = await setup();
    expect(await provider.isReady('interstitial')).toBe(false);
    await Promise.all([provider.preload(req('interstitial')), provider.preload(req('interstitial'))]);
    await provider.preload(req('interstitial'));
    expect(plugin.callsTo('prepareInterstitial')).toHaveLength(1);
    expect(await provider.isReady('interstitial')).toBe(true);
    await provider.show(req('interstitial'));
    expect(plugin.callsTo('prepareInterstitial')).toHaveLength(1);
    expect(await provider.isReady('interstitial')).toBe(false);
  });

  it('loads rewarded ads on demand, but never forced formats', async () => {
    const { provider } = await setup();
    expect(await provider.isReady('rewarded')).toBe(true);
    expect(await provider.isReady('app_open')).toBe(false);
    const off = await setup('android', cfg(), { loadOnDemand: false });
    expect(await off.provider.isReady('rewarded')).toBe(false);
  });

  it('discards a personalised ad when the request is now non-personalised (consent withdrawn)', async () => {
    const { plugin, provider } = await setup();
    await provider.preload(req('interstitial', { personalized: true }));
    await provider.show(req('interstitial', { personalized: false }));
    const loads = plugin.callsTo('prepareInterstitial').map((c) => (c.args as { npa: boolean }).npa);
    expect(loads).toEqual([false, true]);
  });

  it('may serve a non-personalised ad to a personalised request', async () => {
    const { plugin, provider } = await setup();
    await provider.preload(req('interstitial', { personalized: false }));
    await provider.show(req('interstitial', { personalized: true }));
    expect(plugin.callsTo('prepareInterstitial')).toHaveLength(1);
  });

  it('forgets loaded ads on destroy', async () => {
    const { provider } = await setup();
    await provider.preload(req('interstitial'));
    await provider.destroy();
    expect(await provider.isReady('interstitial')).toBe(false);
  });
});

describe('AdMob consent adapter (UMP + ATT)', () => {
  it('shows the UMP form when required and maps the result', async () => {
    const plugin = new FakeAdMobPlugin();
    plugin.consentInfo = { status: 'REQUIRED', isConsentFormAvailable: true, canRequestAds: false, privacyOptionsRequirementStatus: 'UNKNOWN' };
    const adapter = createAdMobConsentAdapter({ plugin, platform: 'android' });
    const state = await adapter.gather({ underAgeOfConsent: false });
    expect(plugin.callsTo('showConsentForm')).toHaveLength(1);
    expect(state).toEqual({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: true, attStatus: 'not_applicable', privacyOptionsRequired: true });
  });

  it('passes the under-age tag and debug settings to UMP and does not auto-show when disabled', async () => {
    const plugin = new FakeAdMobPlugin();
    plugin.consentInfo = { status: 'REQUIRED', isConsentFormAvailable: true, canRequestAds: false, privacyOptionsRequirementStatus: 'NOT_REQUIRED' };
    const adapter = createAdMobConsentAdapter({ plugin, platform: 'android', showFormIfRequired: false, debugGeography: 1, testDeviceIds: ['D'] });
    const state = await adapter.gather({ underAgeOfConsent: true });
    expect(plugin.callsTo('requestConsentInfo')[0]!.args).toEqual({ tagForUnderAgeOfConsent: true, debugGeography: 1, testDeviceIdentifiers: ['D'] });
    expect(plugin.callsTo('showConsentForm')).toHaveLength(0);
    expect(state).toMatchObject({ status: 'required', canRequestAds: false, personalizedAdsAllowed: false, privacyOptionsRequired: false });
  });

  it('asks for ATT on iOS after consent, only when undetermined and ads may be requested', async () => {
    const plugin = new FakeAdMobPlugin();
    const adapter = createAdMobConsentAdapter({ plugin, platform: 'ios' });
    expect((await adapter.gather()).attStatus).toBe('denied');
    expect(plugin.callsTo('requestTrackingAuthorization')).toHaveLength(1);
    expect((await adapter.gather()).attStatus).toBe('denied');
    expect(plugin.callsTo('requestTrackingAuthorization')).toHaveLength(1);
  });

  it('does not ask for ATT for under-age users, when disabled, or when ads cannot be requested', async () => {
    for (const [o, g, canRequestAds] of [[{}, { underAgeOfConsent: true }, true], [{ requestTrackingAuthorization: false }, undefined, true], [{}, { underAgeOfConsent: false }, false]] as const) {
      const plugin = new FakeAdMobPlugin();
      plugin.consentInfo = { ...plugin.consentInfo, canRequestAds };
      const state = await createAdMobConsentAdapter({ plugin, platform: 'ios', ...o }).gather(g);
      expect(plugin.callsTo('requestTrackingAuthorization')).toHaveLength(0);
      expect(state.attStatus).toBe('not_determined');
    }
  });

  it('maps every UMP status', async () => {
    const plugin = new FakeAdMobPlugin();
    const adapter = createAdMobConsentAdapter({ plugin, platform: 'android' });
    for (const [s, expected] of [['OBTAINED', 'obtained'], ['NOT_REQUIRED', 'not_required'], ['UNKNOWN', 'unknown']] as const) {
      plugin.consentInfo = { ...plugin.consentInfo, status: s };
      expect((await adapter.gather()).status).toBe(expected);
    }
  });

  it('shows the privacy options form and re-reads consent', async () => {
    const plugin = new FakeAdMobPlugin();
    plugin.att = 'authorized';
    const adapter = createAdMobConsentAdapter({ plugin, platform: 'ios' });
    await adapter.gather({ underAgeOfConsent: true });
    plugin.consentInfo = { status: 'OBTAINED', canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
    const state = await adapter.showPrivacyOptions!();
    expect(plugin.callsTo('showPrivacyOptionsForm')).toHaveLength(1);
    expect(plugin.callsTo('requestConsentInfo').at(-1)!.args).toEqual({ tagForUnderAgeOfConsent: true });
    expect(state).toEqual({ status: 'obtained', canRequestAds: false, personalizedAdsAllowed: false, attStatus: 'authorized', privacyOptionsRequired: true });
  });

  it('reports unknown consent and offers no privacy form on the web', async () => {
    const plugin = new FakeAdMobPlugin();
    const adapter = createAdMobConsentAdapter({ plugin, platform: 'web' });
    expect(await adapter.gather()).toEqual({ status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false, attStatus: 'not_applicable' });
    expect(adapter.showPrivacyOptions).toBeUndefined();
    expect(plugin.calls).toHaveLength(0);
  });
});

describe('AdMob provider: server-side verification (SSV)', () => {
  it('attaches a per-load custom_data reference to rewarded loads and returns it once shown', async () => {
    let n = 0;
    const { plugin, provider } = await setup('android', cfg(), { ssv: { userId: () => 'acct-42' }, idGenerator: () => `ref-${++n}`, rewardGraceMs: 5 });
    await provider.preload(req('rewarded'));
    expect((plugin.callsTo('prepareRewardVideoAd')[0]!.args as { ssv: unknown }).ssv).toEqual({ customData: 'ref-1', userId: 'acct-42' });
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'completed', verificationRef: 'ref-1' });
    plugin.showOutcome.rewarded = 'early_close';
    expect(await provider.show(req('rewarded'))).toMatchObject({ status: 'dismissed', verificationRef: 'ref-2' });
  });

  it('sends no user id unless provided, no SSV for non-rewarded formats, and no reference when nothing was shown', async () => {
    const { plugin, provider } = await setup('android', cfg(), { ssv: {}, idGenerator: () => 'r', rewardGraceMs: 5 });
    await provider.preload(req('rewarded_interstitial'));
    expect((plugin.callsTo('prepareRewardInterstitialAd')[0]!.args as { ssv: unknown }).ssv).toEqual({ customData: 'r' });
    await provider.preload(req('interstitial'));
    expect((plugin.callsTo('prepareInterstitial')[0]!.args as { ssv?: unknown }).ssv).toBeUndefined();
    plugin.showOutcome.rewarded = 'fail_to_show';
    expect((await provider.show(req('rewarded'))).verificationRef).toBeUndefined();
  });

  it('without the ssv option nothing is attached', async () => {
    const { plugin, provider } = await setup();
    const r = await provider.show(req('rewarded'));
    expect((plugin.callsTo('prepareRewardVideoAd')[0]!.args as { ssv?: unknown }).ssv).toBeUndefined();
    expect(r.verificationRef).toBeUndefined();
  });

  it('uses crypto.randomUUID for references by default', async () => {
    const { plugin, provider } = await setup('android', cfg(), { ssv: {} });
    await provider.preload(req('rewarded'));
    expect((plugin.callsTo('prepareRewardVideoAd')[0]!.args as { ssv: { customData: string } }).ssv.customData).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends no guessable reference when the runtime has no Web Crypto', async () => {
    const saved = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try {
      const { plugin, provider } = await setup('android', cfg(), { ssv: { userId: () => 'acct-42' } });
      const r = await provider.show(req('rewarded'));
      expect((plugin.callsTo('prepareRewardVideoAd')[0]!.args as { ssv?: unknown }).ssv).toBeUndefined();
      expect(r.verificationRef).toBeUndefined();
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: saved, configurable: true });
    }
  });
});

describe('AdMob provider: banner', () => {
  const banner = (o: Partial<AdRequestOptions> = {}, placementId = 'home') => ({ placementId, format: 'banner' as const, requestId: `r-banner-${Math.random()}`, options: opts(o) });

  it('places an adaptive bottom banner with the demo unit in test mode and removes it on hide', async () => {
    const { plugin, provider } = await setup('ios', cfg({ adUnits: { banner: 'ca-app-pub-1/5' } }));
    expect(provider.supports('banner')).toBe(true);
    expect(await provider.isReady('banner')).toBe(true);
    const r = await provider.show(banner({ personalized: false }));
    expect(r).toMatchObject({ status: 'completed', impressionRecorded: false });
    expect(plugin.callsTo('showBanner')[0]!.args).toEqual({ adId: ADMOB_TEST_BANNER_UNITS.ios, isTesting: true, npa: true, adSize: 'ADAPTIVE_BANNER', position: 'BOTTOM_CENTER' });
    expect(plugin.bannerVisible).toBe(true);
    expect(plugin.listenerCount()).toBe(0);
    await provider.hide!('banner');
    expect(plugin.bannerVisible).toBe(false);
    await provider.hide!('banner');
    expect(plugin.callsTo('removeBanner')).toHaveLength(1);
  });

  it('applies layout options and production units (placement first)', async () => {
    const { plugin, provider } = await setup('android', cfg({ testMode: false, adUnits: { banner: 'ca-app-pub-1/5', settings: 'ca-app-pub-1/6' } }), { banner: { position: 'TOP_CENTER', size: 'BANNER', margin: 8 } });
    await provider.show(banner({ testMode: false, personalized: true }, 'settings'));
    expect(plugin.callsTo('showBanner')[0]!.args).toEqual({ adId: 'ca-app-pub-1/6', isTesting: false, npa: false, adSize: 'BANNER', position: 'TOP_CENTER', margin: 8 });
    await provider.show(banner({ testMode: false }));
    expect((plugin.callsTo('showBanner')[1]!.args as { adId: string }).adId).toBe('ca-app-pub-1/5');
  });

  it('is not supported without a production banner unit or on the web', async () => {
    const prod = await setup('android', cfg({ testMode: false }));
    expect(prod.provider.supports('banner')).toBe(false);
    expect(await prod.provider.isReady('banner')).toBe(false);
    expect((await prod.provider.show(banner({ testMode: false })))).toMatchObject({ status: 'failed' });
    const web = await setup('web');
    expect(web.provider.supports('banner')).toBe(false);
    expect((await web.provider.show(banner())).status).toBe('unsupported');
  });

  it.each([
    ['no_fill', 'no_fill'],
    ['error', 'failed'],
    ['reject', 'failed'],
  ] as const)('a %s load is reported and the banner view is removed', async (outcome, status) => {
    const { plugin, provider } = await setup();
    plugin.bannerOutcome = outcome;
    const r = await provider.show(banner());
    expect(r).toMatchObject({ status, impressionRecorded: false });
    expect(plugin.bannerVisible).toBe(false);
    expect(plugin.listenerCount()).toBe(0);
    await provider.hide!('banner');
    expect(plugin.callsTo('removeBanner')).toHaveLength(1);
  });

  it('gives up on a banner that never loads', async () => {
    const { plugin, provider } = await setup('android', cfg(), { loadTimeoutMs: 20 });
    plugin.bannerOutcome = 'hang';
    expect(await provider.show(banner())).toMatchObject({ status: 'failed', reason: 'AdMob banner load timed out' });
    expect(plugin.bannerVisible).toBe(false);
  });

  it('tolerates a bridge whose listener and remove calls fail', async () => {
    const { plugin, provider } = await setup('android', cfg(), { loadTimeoutMs: 20, maxShowMs: 20 });
    plugin.removeBanner = async () => { throw new Error('bridge gone'); };
    const add = plugin.addListener.bind(plugin);
    plugin.addListener = async (ev, fn) => { const h = await add(ev, fn); return { remove: async () => { await h.remove(); throw new Error('bridge gone'); } }; };
    plugin.bannerOutcome = 'no_fill';
    expect((await provider.show(banner())).status).toBe('no_fill');
    plugin.bannerOutcome = 'ok';
    expect((await provider.show(banner())).status).toBe('completed');
    await expect(provider.destroy()).resolves.toBeUndefined();
    expect((await provider.show(req('interstitial'))).status).toBe('completed');

    plugin.addListener = async () => { throw new Error('no listeners'); };
    expect(await provider.show(banner())).toMatchObject({ status: 'failed', reason: 'AdMob banner load timed out' });
    expect((await provider.show(req('interstitial'))).status).toBe('failed');
  });

  it('removes a placed banner on destroy', async () => {
    const { plugin, provider } = await setup();
    await provider.show(banner());
    await provider.destroy();
    expect(plugin.bannerVisible).toBe(false);
  });
});
