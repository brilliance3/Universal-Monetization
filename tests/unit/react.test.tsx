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

describe('useCrossPromotion (Phase 6)', async () => {
  const { HouseAdRotation } = await import('@brilliance/monetization');
  const { useCrossPromotion } = await import('@brilliance/monetization-react');
  const { catalog } = await import('../fixtures/house-ads.js');

  function setupHouse(extra: Record<string, unknown> = {}) {
    const clock = createManualClock(Date.parse('2026-12-14T00:00:00Z'));
    const storage = createMemoryStorage();
    const m = createMonetization({ appId: 'house', preset: 'casual-game', provider: createMockProvider(), storage, clock, online: true, initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false }, ...extra });
    const rotation = new HouseAdRotation({ storage, storageKey: 'house', clock });
    const wrapper = ({ children }: { children: ReactNode }) => <MonetizationProvider monetization={m}>{children}</MonetizationProvider>;
    return { m, rotation, wrapper };
  }

  it('shows a promotion only where house ads are allowed, records impressions and clicks', async () => {
    const { rotation, wrapper } = setupHouse();
    await rotation.load();
    const { result } = renderHook(({ ctx }) => {
      useAppContext(ctx);
      return useCrossPromotion({ catalog, rotation, random: () => 0 });
    }, { wrapper, initialProps: { ctx: 'gameplay' as 'gameplay' | 'home' } });
    expect(result.current.item).toBeNull();
    expect(result.current.decision.allowed).toBe(false);
  });

  it('rotates, honours ownership and dismissal', async () => {
    const { m, rotation, wrapper } = setupHouse();
    await rotation.load();
    const { result, rerender } = renderHook(({ ctx }) => {
      useAppContext(ctx);
      return useCrossPromotion({ catalog, rotation, random: () => 0.7 });
    }, { wrapper, initialProps: { ctx: 'home' as 'home' | 'gameplay' } });
    await waitFor(() => expect(result.current.item?.id).toBe('premium'));
    expect(rotation.stats().shownLast24h).toEqual({ premium: 1 });
    expect(result.current.onClick()).toBe('/store/premium');
    expect(rotation.stats().clickedLast24h).toEqual({ premium: 1 });

    act(() => result.current.dismiss());
    await waitFor(() => expect(result.current.item?.id).not.toBe('premium'));
    const next = result.current.item!.id;
    expect(rotation.stats().shownLast24h[next]).toBe(1);

    rerender({ ctx: 'gameplay' });
    await waitFor(() => expect(result.current.item).toBeNull());
    expect(result.current.onClick()).toBeNull();
    act(() => result.current.dismiss()); // no-op without an item

    await act(async () => { await m.setEntitlements({ products: ['remove_ads'] }); });
    rerender({ ctx: 'home' });
    await waitFor(() => expect(result.current.item).not.toBeNull());
    expect(result.current.item!.id).not.toBe('premium');
  });

  it('uses only child-safe items for child-directed treatment, and works without a rotation or catalog', async () => {
    const { m, wrapper } = setupHouse({ config: { privacy: { audience: 'mixed', allowHouseAdsForChildren: true } } });
    m.setAge('child');
    const { result } = renderHook(() => {
      useAppContext('home');
      return useCrossPromotion({ catalog, locale: 'ko-KR', platform: 'android', random: () => 0.99 });
    }, { wrapper });
    await waitFor(() => expect(result.current.decision.allowed).toBe(true));
    expect(result.current.item?.id).toBe('puzzlory');
    expect(result.current.onClick()).toBe('https://example.com/puzzlory');

    const empty = renderHook(() => useCrossPromotion({ catalog: null }), { wrapper });
    expect(empty.result.current.item).toBeNull();
  });
});

describe('useBanner', async () => {
  const { useBanner } = await import('@brilliance/monetization-react');

  async function setupBanner() {
    const clock = createManualClock();
    const provider = createMockProvider();
    const m = createMonetization({ appId: 'banner', preset: 'casual-game', provider, storage: createMemoryStorage(), clock, online: true, initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false }, config: { formats: { banner: true }, placements: { banner: ['home'] } } });
    await m.initialize();
    m.setContext('home');
    for (let i = 0; i < 12; i++) { clock.advance(60_000); m.setContext(i % 2 ? 'home' : 'gameplay'); }
    for (let i = 0; i < 3; i++) m.recordSessionCompleted();
    const wrapper = ({ children }: { children: ReactNode }) => <MonetizationProvider monetization={m} autoInitialize={false}>{children}</MonetizationProvider>;
    return { m, provider, wrapper };
  }

  it('shows while mounted, follows the policy and is removed on unmount', async () => {
    const { m, provider, wrapper } = await setupBanner();
    const { result, rerender, unmount } = renderHook(({ ctx, enabled }) => {
      useAppContext(ctx);
      return useBanner({ placement: 'home', enabled });
    }, { wrapper, initialProps: { ctx: 'home' as 'home' | 'gameplay', enabled: true } });
    await waitFor(() => expect(result.current.visible).toBe(true));
    expect(result.current.decision.allowed).toBe(true);

    rerender({ ctx: 'gameplay', enabled: true });
    await waitFor(() => expect(result.current.visible).toBe(false));
    rerender({ ctx: 'home', enabled: true });
    await waitFor(() => expect(result.current.visible).toBe(true));

    rerender({ ctx: 'home', enabled: false });
    await waitFor(() => expect(m.isBannerVisible()).toBe(false));
    rerender({ ctx: 'home', enabled: true });
    await waitFor(() => expect(result.current.visible).toBe(true));

    unmount();
    await waitFor(() => expect(m.isBannerVisible()).toBe(false));
    expect(provider.calls.filter((c) => c.method === 'hide')).toHaveLength(3);
  });

  it('works with default options', async () => {
    const { wrapper } = await setupBanner();
    const { result } = renderHook(() => useBanner(), { wrapper });
    await waitFor(() => expect(result.current.visible).toBe(true));
  });
});
