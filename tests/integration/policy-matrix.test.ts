/**
 * BUM-03: who may see which ad. One matrix over the user situations the spec names (no consent,
 * age-restricted, premium subscriber, offline) and every format the casual-game preset can turn on.
 * Uses the Mock Provider; nothing here proves device behaviour (that is DEV-002/005/007/010, IAP-002).
 */
import { describe, expect, it } from 'vitest';
import { getPreset } from '@brilliance/monetization-config-schema';
import { createManualClock, createMemoryStorage, createMockProvider, createMonetization, type AgeSignal, type AppContext, type ConsentState } from '@brilliance/monetization';

const OK: ConsentState = { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false };
const DENIED: ConsentState = { status: 'obtained', canRequestAds: false, personalizedAdsAllowed: false };
const FORCED = ['interstitial', 'banner', 'app_open'] as const;
type Format = 'rewarded' | (typeof FORCED)[number];
/** A context in which each format may appear for a consenting adult. */
const WHERE: Record<Format, AppContext> = { rewarded: 'game_failed', interstitial: 'game_completed', banner: 'home', app_open: 'home' };

async function ready(o: { consent?: ConsentState; age?: AgeSignal; adsRemoved?: boolean; online?: boolean; audience?: 'general' | 'child_directed' } = {}) {
  const base = getPreset('casual-game');
  const config = {
    ...base,
    formats: { ...base.formats, interstitial: true, banner: true, appOpen: true },
    placements: { ...base.placements, banner: ['home'] as AppContext[], appOpen: ['home'] as AppContext[] },
    privacy: { ...base.privacy, ...(o.audience ? { audience: o.audience } : {}) },
    frequency: { ...base.frequency, minimumCompletedSessions: 0, minimumUsageSeconds: 0 },
  };
  const provider = createMockProvider();
  const m = createMonetization({ appId: 'matrix', config, provider, clock: createManualClock(Date.UTC(2026, 11, 30)), storage: createMemoryStorage(), initialConsent: o.consent ?? OK, online: o.online ?? true, consentTiming: 'app_start' });
  await m.initialize();
  if (o.age) m.setAge(o.age);
  if (o.adsRemoved) await m.setEntitlements({ adsRemoved: true });
  const check = (f: Format) => { m.setContext(WHERE[f]); return m.check(f); };
  return { m, provider, check };
}

describe('policy matrix (BUM-03)', () => {
  it('baseline: an adult who agreed, online, sees what the config turns on', async () => {
    const { check } = await ready();
    for (const f of ['rewarded', ...FORCED] as const) expect(check(f), f).toMatchObject({ allowed: true });
  });

  it('no consent: no third-party ad of any format, and nothing is loaded', async () => {
    const { m, provider, check } = await ready({ consent: DENIED });
    for (const f of ['rewarded', ...FORCED] as const) expect(check(f), f).toMatchObject({ allowed: false, code: 'CONSENT_REQUIRED' });
    m.setContext('game_failed');
    expect(await m.preload('rewarded')).toBe(false);
    expect(provider.calls.filter((c) => c.method !== 'initialize' && c.method !== 'isReady')).toEqual([]);
  });

  it('child age signal: every third-party ad is blocked', async () => {
    const { check } = await ready({ age: 'child' });
    for (const f of ['rewarded', ...FORCED] as const) expect(check(f), f).toMatchObject({ allowed: false, code: 'CHILD_PROTECTION' });
  });

  it('under the age of consent: ads only as non-personalised requests tagged under-age (TFUA)', async () => {
    const { m, check } = await ready({ age: 'under_age_of_consent', consent: { ...OK, personalizedAdsAllowed: true } });
    for (const f of ['rewarded', ...FORCED] as const) {
      const d = check(f);
      expect(d.allowed, f).toBe(true);
      expect(d.requestOptions, f).toMatchObject({ personalized: false, underAgeOfConsent: true });
    }
    m.setAge('adult');
    expect(check('rewarded').requestOptions).toMatchObject({ underAgeOfConsent: false });
  });

  it('child-directed app: every third-party ad is blocked whatever the user says', async () => {
    const { check } = await ready({ audience: 'child_directed' });
    for (const f of ['rewarded', ...FORCED] as const) expect(check(f), f).toMatchObject({ allowed: false, code: 'CHILD_PROTECTION' });
  });

  it('premium (remove-ads) user: forced formats are blocked; rewarded stays an opt-in choice', async () => {
    const { check } = await ready({ adsRemoved: true });
    for (const f of FORCED) expect(check(f), f).toMatchObject({ allowed: false, code: 'PREMIUM_USER' });
    expect(check('rewarded').allowed).toBe(true);
  });

  it('offline: nothing is requested and a show attempt never reaches the provider as a request', async () => {
    const { m, provider } = await ready({ online: false });
    m.setContext('game_failed');
    expect(await m.preload('rewarded')).toBe(false);
    expect(await m.preload('interstitial')).toBe(false);
    const r = await m.showRewarded({ reward: { type: 'hint', amount: 1 }, onReward: () => { throw new Error('no reward offline'); } });
    expect(r.status).not.toBe('shown');
    expect(provider.calls.filter((c) => c.method === 'preload' || c.method === 'show')).toEqual([]);
  });

  it('protected contexts block every format even for a consenting adult', async () => {
    const { m } = await ready();
    for (const ctx of ['gameplay', 'payment_active', 'authentication', 'multiplayer_active', 'screen_mirroring', 'background', 'unknown'] as const) {
      m.setContext(ctx);
      for (const f of ['rewarded', ...FORCED] as const) expect(m.check(f).allowed, `${ctx} ${f}`).toBe(false);
    }
  });
});
