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
