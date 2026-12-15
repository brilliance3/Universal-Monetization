import { describe, expect, it } from 'vitest';
import { createManualClock, createMemoryStorage, createMockProvider, createMonetization } from '@brilliance/monetization';
import { createTcfConsentAdapter } from '@brilliance/monetization-adapter-tcf';
import { FakeCmp, acceptAll, rejectAll } from '../fixtures/fake-tcf.js';

function make(cmp: FakeCmp) {
  const provider = createMockProvider();
  const ref: { m?: ReturnType<typeof createMonetization> } = {};
  const consent = createTcfConsentAdapter({
    window: cmp.window(), cmpLoadTimeoutMs: 50, userDecisionWaitMs: 30,
    onChange: (s) => ref.m?.setConsent(s),
    openPrivacyOptions: () => setTimeout(() => cmp.emit(rejectAll()), 5),
  });
  const m = createMonetization({ appId: 'tcf-it', preset: 'casual-game', provider, consent, storage: createMemoryStorage(), clock: createManualClock(), online: true });
  ref.m = m;
  const adTraffic = () => provider.calls.filter((c) => c.method !== 'isReady');
  return { m, provider, adTraffic };
}

describe('TCF consent through the core', () => {
  it('requests no ads while the CMP waits for the user, then follows the decision and its withdrawal', async () => {
    const cmp = new FakeCmp({ gdprApplies: true, cmpStatus: 'loaded', eventStatus: 'cmpuishown' });
    const { m, adTraffic } = make(cmp);
    await m.initialize();
    m.setContext('home');
    expect(m.getDiagnostics().consent).toMatchObject({ status: 'required', canRequestAds: false });
    expect((await m.canShow('rewarded')).code).toBe('CONSENT_REQUIRED');
    expect(await m.showRewarded({ reward: { type: 'coins', amount: 1 } })).toMatchObject({ status: 'blocked', rewardGranted: false });
    expect(adTraffic()).toEqual([]);

    // The user accepts in the CMP: onChange → setConsent, ads may be requested (non-personalised
    // unless purposes 3 and 4 are consented and the preset allows it).
    cmp.emit(acceptAll());
    expect(m.getDiagnostics().consent).toMatchObject({ status: 'obtained', canRequestAds: true });
    expect(await m.showRewarded({ reward: { type: 'coins', amount: 1 } })).toMatchObject({ status: 'completed', rewardGranted: true });

    // The user withdraws through the privacy options: no further ads.
    expect((await m.showPrivacyOptions()).consent).toMatchObject({ status: 'denied', canRequestAds: false });
    expect((await m.canShow('rewarded')).code).toBe('CONSENT_REQUIRED');
  });

  it('requests no ads when the user rejected everything', async () => {
    const cmp = new FakeCmp(rejectAll({ eventStatus: 'tcloaded' }));
    const { m, adTraffic } = make(cmp);
    await m.initialize();
    m.setContext('home');
    expect((await m.canShow('rewarded')).code).toBe('CONSENT_REQUIRED');
    expect(adTraffic()).toEqual([]);
  });

  it('requests no ads when the page has no CMP', async () => {
    const m = createMonetization({
      appId: 'tcf-none', preset: 'casual-game', provider: createMockProvider(), storage: createMemoryStorage(), clock: createManualClock(), online: true,
      consent: createTcfConsentAdapter({ window: {}, cmpLoadTimeoutMs: 20 }),
    });
    await m.initialize();
    m.setContext('home');
    expect(m.getDiagnostics().consent.status).toBe('unknown');
    expect((await m.canShow('rewarded')).allowed).toBe(false);
  });
});
