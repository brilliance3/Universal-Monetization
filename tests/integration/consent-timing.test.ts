import { describe, expect, it } from 'vitest';
import { createManualClock, createMemoryStorage, createMonetization, type StorageAdapter } from '@brilliance/monetization';
import { createAdMobConsentAdapter, createAdMobProvider } from '@brilliance/monetization-adapter-admob';
import type { ConsentAdapter, MonetizationConfigInput } from '@brilliance/monetization-config-schema';
import { FakeAdMobPlugin } from '../fixtures/fake-admob-plugin.js';

/**
 * The ads notice (UMP form, then ATT on iOS) waits for the first ad instead of the app start.
 * Source: six shipped apps (#H in docs/release-lessons.md); reference gravity_tetris PR #52.
 */

const MIN = 60_000;
const UMP_AND_ATT = ['requestConsentInfo', 'showConsentForm', 'requestTrackingAuthorization'];
const AD_TRAFFIC = ['initialize', 'prepareRewardVideoAd', 'prepareInterstitial', 'showRewardVideoAd', 'showInterstitial', 'showBanner'];
const INTERSTITIALS: MonetizationConfigInput = { mode: 'balanced', formats: { interstitial: true, banner: true }, placements: { interstitial: ['game_completed', 'level_completed'], banner: ['home'] } };
const REWARD = { reward: { type: 'coins', amount: 1 } };

function make(options: { platform?: 'ios' | 'android'; storage?: StorageAdapter; consentTiming?: 'first_ad' | 'app_start'; consent?: ConsentAdapter; age?: 'child' } = {}) {
  const plugin = new FakeAdMobPlugin();
  plugin.consentInfo = { status: 'REQUIRED', isConsentFormAvailable: true, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
  const platform = options.platform ?? 'ios';
  const clock = createManualClock(Date.UTC(2026, 11, 22, 3));
  const m = createMonetization({
    appId: 'consent-timing',
    preset: 'casual-game',
    config: INTERSTITIALS,
    provider: createAdMobProvider({ plugin, platform, rewardGraceMs: 10 }),
    consent: options.consent ?? createAdMobConsentAdapter({ plugin, platform }),
    storage: options.storage ?? createMemoryStorage(),
    clock,
    online: true,
    ...(options.consentTiming ? { consentTiming: options.consentTiming } : {}),
    ...(options.age ? { age: options.age } : {}),
  });
  const asked = () => plugin.calls.filter((c) => UMP_AND_ATT.includes(c.method)).map((c) => c.method);
  const adTraffic = () => plugin.calls.filter((c) => AD_TRAFFIC.includes(c.method)).map((c) => c.method);
  /** Past new-user protection: three finished runs and more than ten minutes of play. */
  const playRuns = (n: number) => {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < 4; j++) {
        clock.advance(MIN); // usage is credited per observation, at most a minute each
        m.setContext('gameplay');
      }
      m.recordSessionCompleted();
      m.setContext('game_completed');
    }
  };
  return { m, plugin, clock, asked, adTraffic, playRuns };
}

describe('consent timing: the notice waits for the first ad (default)', () => {
  it('asks nothing and starts no ad SDK at app start', async () => {
    const s = make();
    await s.m.initialize();
    expect(s.m.isConsentPending()).toBe(true);
    expect(s.asked()).toEqual([]);
    expect(s.adTraffic()).toEqual([]);
    expect(s.m.getDiagnostics().consent.status).toBe('unknown');
  });

  it('asks instead of the first full-screen ad that is due, and shows ads from the next break', async () => {
    const s = make();
    await s.m.initialize();
    s.playRuns(1);
    expect((await s.m.showInterstitial()).decision.code).toBe('NEW_USER_PROTECTION');
    expect(s.asked()).toEqual([]);

    s.playRuns(3);
    expect(s.m.check('interstitial').allowed).toBe(true); // would be allowed once the notice is answered
    const first = await s.m.showInterstitial();
    expect(first).toMatchObject({ status: 'blocked', decision: { code: 'CONSENT_REQUIRED', step: 'privacy' } });
    expect(s.asked()).toEqual(['requestConsentInfo', 'showConsentForm', 'requestTrackingAuthorization']);
    expect(s.adTraffic()).toEqual([]);
    expect(s.m.isConsentPending()).toBe(false);

    s.playRuns(1);
    expect(await s.m.preload('interstitial')).toBe(true); // interstitials are loaded ahead, as before
    expect(await s.m.showInterstitial()).toMatchObject({ status: 'completed' });
    expect(s.asked()).toHaveLength(3);
    expect(s.adTraffic()).toEqual(['initialize', 'prepareInterstitial', 'showInterstitial']);
  });

  it('offers a rewarded ad before the notice, asks on the tap and then shows it', async () => {
    const s = make();
    await s.m.initialize();
    s.m.setContext('game_failed');
    expect(s.m.check('rewarded').allowed).toBe(true);
    const r = await s.m.showRewarded(REWARD);
    expect(r).toMatchObject({ status: 'completed', rewardGranted: true });
    expect(s.asked()).toEqual(['requestConsentInfo', 'showConsentForm', 'requestTrackingAuthorization']);
    expect(s.adTraffic()).toEqual(['initialize', 'prepareRewardVideoAd', 'showRewardVideoAd']);
  });

  it('a declined notice still ends the wait; the policy then blocks third-party ads', async () => {
    const s = make();
    s.plugin.consentAfterForm = { status: 'REQUIRED', isConsentFormAvailable: true, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
    await s.m.initialize();
    s.m.setContext('game_failed');
    expect(await s.m.showRewarded(REWARD)).toMatchObject({ status: 'blocked', decision: { code: 'CONSENT_REQUIRED' } });
    expect(s.m.isConsentPending()).toBe(false);
    expect(s.m.check('rewarded').code).toBe('CONSENT_REQUIRED');
    expect(s.adTraffic()).toEqual([]);
  });

  it('never asks where no ad could be shown anyway (gameplay, children, premium users)', async () => {
    const s = make();
    await s.m.initialize();
    s.m.setContext('gameplay');
    expect((await s.m.showRewarded(REWARD)).decision.code).toBe('ACTIVE_GAMEPLAY');
    const child = make({ age: 'child' });
    await child.m.initialize();
    child.m.setContext('game_failed');
    expect((await child.m.showRewarded(REWARD)).decision.code).toBe('CHILD_PROTECTION');
    const premium = make();
    await premium.m.initialize();
    await premium.m.setEntitlements({ adsRemoved: true });
    premium.playRuns(4);
    expect((await premium.m.showInterstitial()).decision.code).toBe('PREMIUM_USER');
    expect([...s.asked(), ...child.asked(), ...premium.asked()]).toEqual([]);
  });

  it('loads nothing ahead of time while the notice is pending', async () => {
    const s = make();
    await s.m.initialize();
    s.m.setContext('home');
    expect(await s.m.preload('rewarded')).toBe(false);
    expect((await s.m.canShow('rewarded')).allowed).toBe(true);
    expect([...s.asked(), ...s.adTraffic()]).toEqual([]);
  });

  it('a banner request brings the notice, then the banner', async () => {
    const s = make();
    await s.m.initialize();
    s.playRuns(4);
    s.m.setContext('home');
    expect(await s.m.showBanner()).toMatchObject({ status: 'completed' });
    expect(s.asked()).toHaveLength(3);
    expect(s.m.isBannerVisible()).toBe(true);
  });

  it('remembers that the notice was shown: later starts refresh consent quietly at start', async () => {
    const storage = createMemoryStorage();
    const first = make({ storage });
    await first.m.initialize();
    await first.m.requestConsent();
    const later = make({ storage });
    later.plugin.consentInfo = { status: 'OBTAINED', canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' };
    later.plugin.att = 'denied'; // answered at the first notice
    await later.m.initialize();
    expect(later.m.isConsentPending()).toBe(false);
    expect(later.asked()).toEqual(['requestConsentInfo']);
    expect(later.m.getDiagnostics().consent.canRequestAds).toBe(true);
  });

  it('requestConsent asks once for concurrent callers and never rejects', async () => {
    const s = make();
    await s.m.initialize();
    const [a, b] = await Promise.all([s.m.requestConsent(), s.m.requestConsent()]);
    expect(a).toEqual(b);
    expect(s.plugin.callsTo('showConsentForm')).toHaveLength(1);

    const failing = make({ consent: { id: 'broken', promptsUser: true, gather: () => Promise.reject(new Error('form crashed')) } });
    await failing.m.initialize();
    expect(failing.m.isConsentPending()).toBe(true);
    expect((await failing.m.requestConsent()).canRequestAds).toBe(false);
    expect(failing.m.isConsentPending()).toBe(false);
  });

  it('an answer the app passes itself ends the wait', async () => {
    const s = make();
    await s.m.initialize();
    s.m.setConsent({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false });
    expect(s.m.isConsentPending()).toBe(false);
    s.m.setContext('game_failed');
    expect(await s.m.showRewarded(REWARD)).toMatchObject({ status: 'completed' });
    expect(s.asked()).toEqual([]);
  });
});

describe('consent timing: other cases', () => {
  it('consentTiming "app_start" asks during initialize, as before', async () => {
    const s = make({ consentTiming: 'app_start' });
    await s.m.initialize();
    expect(s.m.isConsentPending()).toBe(false);
    expect(s.asked()).toEqual(['requestConsentInfo', 'showConsentForm', 'requestTrackingAuthorization']);
  });

  it('adapters that only read a stored choice (no prompt of their own) are read at start', async () => {
    let reads = 0;
    const s = make({ consent: { id: 'cmp-reader', gather: async () => { reads++; return { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false }; } } });
    await s.m.initialize();
    expect(reads).toBe(1);
    expect(s.m.isConsentPending()).toBe(false);
  });

  it('without a consent adapter nothing is pending', async () => {
    const m = createMonetization({ appId: 'no-adapter', preset: 'casual-game', storage: createMemoryStorage(), online: true });
    await m.initialize();
    expect(m.isConsentPending()).toBe(false);
    expect(await m.requestConsent()).toMatchObject({ status: 'unknown' });
  });

  it('the AdMob adapter prompts only on iOS and Android', () => {
    const plugin = new FakeAdMobPlugin();
    expect(createAdMobConsentAdapter({ plugin, platform: 'ios' }).promptsUser).toBe(true);
    expect(createAdMobConsentAdapter({ plugin, platform: 'android' }).promptsUser).toBe(true);
    expect(createAdMobConsentAdapter({ plugin, platform: 'web' }).promptsUser).toBe(false);
  });
});
