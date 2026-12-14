import { describe, expect, it, vi } from 'vitest';
import { createManualClock, createMemoryStorage, createMockProvider, createMonetization } from '@brilliance/monetization';
import { createAnalyticsForwarder, createRemoteConfigSource, type RemoteValueEntry } from '@brilliance/monetization-adapter-firebase';

const CONSENTED = { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false } as const;

function make(values: Record<string, RemoteValueEntry>, opts: { fail?: boolean } = {}) {
  const reader = { fetchAndActivate: async () => { if (opts.fail) throw new Error('offline'); return true; }, getAll: async () => values };
  const storage = createMemoryStorage();
  const m = createMonetization({
    appId: 'fb-it', preset: 'casual-game', provider: createMockProvider(), storage, clock: createManualClock(), online: true,
    initialConsent: CONSENTED, remoteConfig: createRemoteConfigSource(reader),
  });
  return { m, storage };
}

describe('Firebase adapters through the SDK core', () => {
  it('a remote kill switch turns ads off', async () => {
    const { m } = make({ monetization_kill_switch: { value: 'true', source: 'remote' } });
    const r = await m.initialize();
    expect(r).toMatchObject({ remoteStatus: 'applied', adsActive: false });
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('ADS_DISABLED');
  });

  it('remote limits apply, but cannot exceed the safety floor', async () => {
    const { m } = make({ rewarded_max_per_day: { value: '2', source: 'remote' } });
    await m.initialize();
    expect(m.getPolicy().config.frequency.maxRewardedPerDay).toBe(2);
    const relaxed = make({ interstitial_cooldown_seconds: { value: '0', source: 'remote' }, interstitial_enabled: { value: 'true', source: 'remote' } });
    await relaxed.m.initialize();
    const cfg = relaxed.m.getPolicy();
    expect(cfg.config.frequency.interstitialCooldownSeconds).toBeGreaterThan(0);
    relaxed.m.setContext('gameplay');
    expect((await relaxed.m.canShow('interstitial')).allowed).toBe(false);
  });

  it('in-app Remote Config defaults are not treated as an operator decision', async () => {
    const { m } = make({ monetization_kill_switch: { value: 'true', source: 'default' } });
    expect((await m.initialize()).adsActive).toBe(true);
  });

  it('a malformed value rejects the payload (the kill switch still counts); a failed fetch keeps working', async () => {
    const bad = make({ rewarded_max_per_day: { value: 'lots', source: 'remote' }, rewarded_enabled: { value: 'false', source: 'remote' } });
    await bad.m.initialize();
    expect(bad.m.getPolicy()).toMatchObject({ remoteStatus: 'rejected', config: { formats: { rewarded: true } } });
    const badWithKill = make({ rewarded_max_per_day: { value: 'lots', source: 'remote' }, monetization_kill_switch: { value: 'true', source: 'remote' } });
    expect(await badWithKill.m.initialize()).toMatchObject({ remoteStatus: 'rejected', adsActive: false });
    const offline = make({}, { fail: true });
    expect((await offline.m.initialize()).ok).toBe(true);
  });

  it('forwards SDK telemetry to analytics without personal data', async () => {
    const { m } = make({});
    const logEvent = vi.fn();
    m.on('*', createAnalyticsForwarder({ logger: { logEvent }, allowed: () => true }));
    await m.initialize();
    m.setContext('home');
    await m.showRewarded({ reward: { type: 'coins', amount: 1 } });
    const names = logEvent.mock.calls.map((c) => c[0]);
    expect(names).toEqual(expect.arrayContaining(['um_initialized', 'um_config_applied', 'um_ad_impression', 'um_reward', 'um_ad_end']));
    const sent = JSON.stringify(logEvent.mock.calls);
    expect(sent).not.toContain('fb-it');
    for (const [, params] of logEvent.mock.calls) for (const v of Object.values(params as Record<string, string>)) expect(v).toMatch(/^[A-Za-z0-9_:.-]{1,100}$/);
  });
});
