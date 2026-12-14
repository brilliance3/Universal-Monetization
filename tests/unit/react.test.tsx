// @vitest-environment jsdom
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { createManualClock, createMemoryStorage, createMockProvider, createMonetization, type Monetization } from '@brilliance/monetization';
import {
  MonetizationProvider,
  useAdConsent,
  useAdDecision,
  useAppContext,
  useEntitlements,
  useInterstitialAd,
  useMonetization,
  useRewardedAd,
} from '@brilliance/monetization-react';

function setup(consent = true) {
  const m = createMonetization({
    appId: 'react-test', provider: createMockProvider(), storage: createMemoryStorage(), clock: createManualClock(), online: true,
    ...(consent ? { initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false } as const } : {}),
  });
  const wrapper = ({ children }: { children: ReactNode }) => <MonetizationProvider monetization={m}>{children}</MonetizationProvider>;
  return { m, wrapper };
}

describe('React bindings', () => {
  it('useMonetization throws outside the provider', () => {
    expect(() => renderHook(() => useMonetization())).toThrow(/MonetizationProvider/);
  });

  it('useRewardedAd becomes available on a safe screen and grants once', async () => {
    const { m, wrapper } = setup();
    let granted = 0;
    const { result } = renderHook(() => {
      useAppContext('home');
      return useRewardedAd({ reward: { type: 'hint', amount: 1 }, onReward: () => void granted++ });
    }, { wrapper });
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => { await result.current.show(); });
    expect(result.current.status).toBe('finished');
    expect(result.current.lastResult?.rewardGranted).toBe(true);
    expect(granted).toBe(1);
    expect(m.getContext()).toBe('home');
  });

  it('hides the reward entry point during gameplay', async () => {
    const { wrapper } = setup();
    const { result, rerender } = renderHook(({ ctx }: { ctx: 'home' | 'gameplay' }) => { useAppContext(ctx); return useAdDecision('rewarded'); }, { wrapper, initialProps: { ctx: 'home' } });
    await waitFor(() => expect(result.current.allowed).toBe(true));
    rerender({ ctx: 'gameplay' });
    await waitFor(() => expect(result.current.code).toBe('ACTIVE_GAMEPLAY'));
  });

  it('useAppContext(null) leaves the context unchanged', () => {
    const { m, wrapper } = setup();
    m.setContext('home');
    renderHook(() => useAppContext(null), { wrapper });
    expect(m.getContext()).toBe('home');
  });

  it('useInterstitialAd reports the blocking reason (off by default)', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => { useAppContext('game_completed'); return useInterstitialAd(); }, { wrapper });
    await waitFor(() => expect(result.current.decision.code).toBe('ADS_DISABLED'));
    await act(async () => { await result.current.show(); });
    expect(result.current.lastResult?.status).toBe('blocked');
    expect(result.current.available).toBe(false);
  });

  it('useAdConsent updates decisions', async () => {
    const { wrapper } = setup(false);
    const { result } = renderHook(() => { useAppContext('home'); return { c: useAdConsent(), d: useAdDecision('rewarded') }; }, { wrapper });
    await waitFor(() => expect(result.current.d.code).toBe('CONSENT_REQUIRED'));
    act(() => result.current.c.setConsent({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false }));
    expect(result.current.c.consent.status).toBe('obtained');
    // The decision must re-evaluate after consent changes (regression caught by e2e).
    await waitFor(() => expect(result.current.d.code).toBe('ALLOWED'));
  });

  it('preloads the rewarded ad only when the policy allows it, and again after each ad', async () => {
    const provider = createMockProvider();
    const m = createMonetization({ appId: 'react-preload', provider, storage: createMemoryStorage(), clock: createManualClock(), online: true });
    const wrapper = ({ children }: { children: ReactNode }) => <MonetizationProvider monetization={m}>{children}</MonetizationProvider>;
    const preloads = () => provider.calls.filter((c) => c.method === 'preload').length;
    const { result } = renderHook(() => { useAppContext('home'); return { c: useAdConsent(), r: useRewardedAd({ reward: { type: 'hint', amount: 1 } }) }; }, { wrapper });
    await waitFor(() => expect(result.current.r.decision.code).toBe('CONSENT_REQUIRED'));
    expect(preloads()).toBe(0); // no ad request before consent
    act(() => result.current.c.setConsent({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false }));
    await waitFor(() => expect(preloads()).toBe(1));
    await act(async () => { await result.current.r.show(); });
    await waitFor(() => expect(preloads()).toBe(2));
  });

  it('preload can be turned off', async () => {
    const provider = createMockProvider();
    const m = createMonetization({ appId: 'react-nopreload', provider, storage: createMemoryStorage(), clock: createManualClock(), online: true, initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false } });
    const wrapper = ({ children }: { children: ReactNode }) => <MonetizationProvider monetization={m}>{children}</MonetizationProvider>;
    const { result } = renderHook(() => { useAppContext('home'); return useRewardedAd({ reward: { type: 'hint', amount: 1 }, preload: false }); }, { wrapper });
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(provider.calls.filter((c) => c.method === 'preload')).toHaveLength(0);
  });

  it('useAdConsent exposes the privacy options form', async () => {
    const m = createMonetization({
      appId: 'react-privacy', provider: createMockProvider(), storage: createMemoryStorage(), clock: createManualClock(), online: true,
      consent: {
        id: 'ump',
        gather: async () => ({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false, privacyOptionsRequired: true }),
        showPrivacyOptions: async () => ({ status: 'denied', canRequestAds: false, personalizedAdsAllowed: false, privacyOptionsRequired: true }),
      },
    });
    const wrapper = ({ children }: { children: ReactNode }) => <MonetizationProvider monetization={m}>{children}</MonetizationProvider>;
    const { result } = renderHook(() => useAdConsent(), { wrapper });
    await waitFor(() => expect(result.current.privacyOptionsRequired).toBe(true));
    await act(async () => { await result.current.showPrivacyOptions(); });
    await waitFor(() => expect(result.current.consent.status).toBe('denied'));
  });

  it('useEntitlements sets and restores', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useEntitlements(), { wrapper });
    await act(async () => { await result.current.setEntitlements({ adsRemoved: true }); });
    expect(result.current.entitlements.adsRemoved).toBe(true);
    await act(async () => { expect((await result.current.restore()).status).toBe('unsupported'); });
  });

  it('re-evaluates when a cooldown expires', async () => {
    const clock = createManualClock();
    const m: Monetization = createMonetization({
      appId: 'cd', provider: createMockProvider(), storage: createMemoryStorage(), clock, online: true,
      initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false },
      config: { frequency: { rewardedCooldownSeconds: 1 } },
    });
    await m.initialize();
    m.setContext('home');
    await m.showRewarded({ reward: { type: 'hint', amount: 1 } });
    function Probe() { const d = useAdDecision('rewarded'); return <span>{d.code}</span>; }
    render(<MonetizationProvider monetization={m} autoInitialize={false}><Probe /></MonetizationProvider>);
    expect(screen.getByText('COOLDOWN_ACTIVE')).toBeTruthy();
    clock.advance(1000);
    await waitFor(() => expect(screen.getByText('ALLOWED')).toBeTruthy(), { timeout: 3000 });
  });
});
