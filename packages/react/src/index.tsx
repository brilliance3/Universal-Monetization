import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { selectHouseAd } from '@brilliance/monetization';
import type {
  AdFormat,
  AppContext,
  ConsentState,
  Entitlements,
  HouseAdCatalog,
  HouseAdItem,
  HouseAdRotation,
  Monetization,
  PolicyDecision,
  RewardedShowOptions,
  RewardedShowResult,
  ShowOptions,
  ShowResult,
} from '@brilliance/monetization';

const Ctx = createContext<Monetization | null>(null);

export interface MonetizationProviderProps {
  monetization: Monetization;
  /** Call `initialize()` on mount (default true). Initialisation never throws. */
  autoInitialize?: boolean;
  children?: ReactNode;
}

/**
 * Supplies a {@link Monetization} instance to hooks. (Not to be confused with the
 * ad-network `MonetizationProvider` interface exported by `@brilliance/monetization`.)
 */
export function MonetizationProvider({ monetization, autoInitialize = true, children }: MonetizationProviderProps) {
  useEffect(() => {
    if (autoInitialize) void monetization.initialize();
  }, [monetization, autoInitialize]);
  return <Ctx.Provider value={monetization}>{children}</Ctx.Provider>;
}

export function useMonetization(): Monetization {
  const m = useContext(Ctx);
  if (!m) throw new Error('useMonetization must be used inside <MonetizationProvider>');
  return m;
}

/** Re-render when monetization state that affects decisions changes. */
function useMonetizationVersion(m: Monetization): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const bump = () => setV((x) => x + 1);
    const offs = (['initialized', 'config_applied', 'context_changed', 'state_changed', 'ad_end'] as const).map((t) => m.on(t, bump));
    return () => offs.forEach((off) => off());
  }, [m]);
  return v;
}

/** Report the current screen/game state. Pass `null` to leave the context unchanged. */
export function useAppContext(context: AppContext | null): void {
  const m = useMonetization();
  useEffect(() => {
    if (context) m.setContext(context);
  }, [m, context]);
}

/**
 * Synchronous policy decision for a format, refreshed on context/config changes
 * and when a cooldown expires.
 */
export function useAdDecision(format: AdFormat): PolicyDecision {
  const m = useMonetization();
  const version = useMonetizationVersion(m);
  const [tick, setTick] = useState(0);
  const [decision, setDecision] = useState<PolicyDecision>(() => m.check(format));
  useEffect(() => {
    const d = m.check(format);
    setDecision(d);
    if (d.retryAfterMs && d.retryAfterMs < 2 ** 31 - 1) {
      const t = setTimeout(() => setTick((x) => x + 1), d.retryAfterMs + 50);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [m, format, version, tick]);
  return decision;
}

export type AdHookStatus = 'idle' | 'showing' | 'finished';

export interface AdHookOptions {
  /**
   * Load the ad ahead of time whenever the policy currently allows the format, and again
   * after each ad (ads are single-use). Loads only happen when an ad could be shown, so no
   * request is made without consent, for children or for premium users. Default true.
   */
  preload?: boolean;
}

function useAutoPreload(m: Monetization, format: AdFormat, allowed: boolean, status: AdHookStatus, enabled: boolean, placement?: string): void {
  useEffect(() => {
    if (!enabled || !allowed || status === 'showing') return;
    void m.preload(format, placement ? { placement } : {});
  }, [m, format, allowed, status, enabled, placement]);
}

export interface UseInterstitialAd {
  decision: PolicyDecision;
  available: boolean;
  status: AdHookStatus;
  lastResult: ShowResult | null;
  show: () => Promise<ShowResult>;
}

export function useInterstitialAd(options: ShowOptions & AdHookOptions = {}): UseInterstitialAd {
  const m = useMonetization();
  const decision = useAdDecision('interstitial');
  const [status, setStatus] = useState<AdHookStatus>('idle');
  useAutoPreload(m, 'interstitial', decision.allowed, status, options.preload !== false, options.placement);
  const [lastResult, setLast] = useState<ShowResult | null>(null);
  const opts = useRef(options);
  opts.current = options;
  const show = useCallback(async () => {
    setStatus('showing');
    const r = await m.showInterstitial(opts.current);
    setLast(r);
    setStatus('finished');
    return r;
  }, [m]);
  return { decision, available: decision.allowed, status, lastResult, show };
}

export interface UseRewardedAd {
  decision: PolicyDecision;
  /** Show the "watch an ad for a reward" entry point only when true. */
  available: boolean;
  status: AdHookStatus;
  lastResult: RewardedShowResult | null;
  show: () => Promise<RewardedShowResult>;
}

export function useRewardedAd(options: RewardedShowOptions & AdHookOptions): UseRewardedAd {
  const m = useMonetization();
  const decision = useAdDecision('rewarded');
  const [status, setStatus] = useState<AdHookStatus>('idle');
  useAutoPreload(m, 'rewarded', decision.allowed, status, options.preload !== false, options.placement);
  const [lastResult, setLast] = useState<RewardedShowResult | null>(null);
  const opts = useRef(options);
  opts.current = options;
  const show = useCallback(async () => {
    setStatus('showing');
    const r = await m.showRewarded(opts.current);
    setLast(r);
    setStatus('finished');
    return r;
  }, [m]);
  return { decision, available: decision.allowed, status, lastResult, show };
}

export interface UseAdConsent {
  consent: ConsentState;
  setConsent: (s: ConsentState) => void;
  /** Show a "Privacy options" entry point (e.g. in settings) when true — required under GDPR. */
  privacyOptionsRequired: boolean;
  /** Open the consent platform's privacy options form (needs a ConsentAdapter that supports it). */
  showPrivacyOptions: () => ReturnType<Monetization['showPrivacyOptions']>;
}

export function useAdConsent(): UseAdConsent {
  const m = useMonetization();
  const [consent, setLocal] = useState<ConsentState>(() => m.getDiagnostics().consent);
  const version = useMonetizationVersion(m);
  useEffect(() => setLocal(m.getDiagnostics().consent), [m, version]);
  const setConsent = useCallback((s: ConsentState) => {
    m.setConsent(s);
    setLocal({ ...s });
  }, [m]);
  const showPrivacyOptions = useCallback(() => m.showPrivacyOptions(), [m]);
  return { consent, setConsent, privacyOptionsRequired: consent.privacyOptionsRequired === true, showPrivacyOptions };
}

export function useEntitlements(): {
  entitlements: Entitlements;
  setEntitlements: (p: Partial<Entitlements>) => Promise<Entitlements>;
  restore: () => ReturnType<Monetization['restorePurchases']>;
} {
  const m = useMonetization();
  const version = useMonetizationVersion(m);
  const [entitlements, setLocal] = useState<Entitlements>(() => m.getEntitlements());
  useEffect(() => setLocal(m.getEntitlements()), [m, version]);
  const setEntitlements = useCallback(async (p: Partial<Entitlements>) => {
    const e = await m.setEntitlements(p);
    setLocal(e);
    return e;
  }, [m]);
  const restore = useCallback(async () => {
    const r = await m.restorePurchases();
    setLocal(r.entitlements);
    return r;
  }, [m]);
  return { entitlements, setEntitlements, restore };
}

export interface UseBannerOptions {
  /** Placement id (defaults to the current context). */
  placement?: string;
  /** Set false to remove the banner without unmounting the component. Default true. */
  enabled?: boolean;
}

export interface UseBanner {
  /** True while a banner is on screen: reserve its space in your layout. */
  visible: boolean;
  decision: PolicyDecision;
}

/**
 * Keep a banner on screen while the component is mounted. The SDK takes it down by itself
 * when the policy stops allowing it (gameplay, payment, consent withdrawn, ad removal bought…)
 * and puts it back when allowed again. It is removed on unmount.
 */
export function useBanner(options: UseBannerOptions = {}): UseBanner {
  const m = useMonetization();
  const decision = useAdDecision('banner');
  const version = useMonetizationVersion(m);
  const [visible, setVisible] = useState(() => m.isBannerVisible());
  const enabled = options.enabled !== false;
  const placement = options.placement;
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    void m.showBanner(placement ? { placement } : {}).then(() => { if (active) setVisible(m.isBannerVisible()); });
    return () => {
      active = false;
      void m.hideBanner();
    };
  }, [m, enabled, placement]);
  useEffect(() => setVisible(m.isBannerVisible()), [m, version]);
  return { visible, decision };
}

export interface UseCrossPromotionOptions {
  /** Validated catalog (`validateCatalog`), or null while it loads. */
  catalog: HouseAdCatalog | null;
  /** Local history for rotation and per-item caps (load it once at start-up). */
  rotation?: HouseAdRotation;
  /** BCP 47 tag, e.g. from your i18n layer. */
  locale?: string;
  platform?: string;
  /** Injectable for tests. */
  random?: () => number;
}

export interface UseCrossPromotion {
  /** The promotion to render, or null (policy blocks house ads here, or nothing is eligible). */
  item: HouseAdItem | null;
  decision: PolicyDecision;
  /** Record the click locally and return the item's link; navigation is up to the app. */
  onClick: () => string | null;
  /** Hide this item for the rest of the session and pick another. */
  dismiss: () => void;
}

/**
 * Cross-promotion slot. Shows one of the developer's own promotions only where the policy
 * allows the `house_ad` format, skips products the user owns, keeps to `childSafe` items
 * under child-directed or under-age treatment, and rotates using local history only.
 */
export function useCrossPromotion(options: UseCrossPromotionOptions): UseCrossPromotion {
  const decision = useAdDecision('house_ad');
  const { entitlements } = useEntitlements();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const { catalog, rotation, locale, platform, random } = options;
  const restricted = !!(decision.requestOptions?.childDirectedTreatment || decision.requestOptions?.underAgeOfConsent);
  const owned = entitlements.products.join('\u0000');

  const item = useMemo(() => {
    if (!decision.allowed || !catalog) return null;
    const stats = rotation?.stats();
    return selectHouseAd(catalog, {
      context: decision.context,
      now: rotation ? rotation.now() : Date.now(),
      ...(locale ? { locale } : {}),
      ...(platform ? { platform } : {}),
      ownedProducts: owned ? owned.split('\u0000') : [],
      restrictedAudience: restricted,
      ...(stats ? { shownLast24h: stats.shownLast24h, lastShownAt: stats.lastShownAt } : {}),
      exclude: dismissed,
    }, random);
    // Re-pick only when what makes an item eligible changes, not on every render.
  }, [decision.allowed, decision.context, catalog, rotation, locale, platform, owned, restricted, dismissed, random]);

  const recorded = useRef<string | null>(null);
  useEffect(() => {
    if (item && recorded.current !== item.id) {
      recorded.current = item.id;
      rotation?.recordImpression(item.id);
    }
    if (!item) recorded.current = null;
  }, [item, rotation]);

  const onClick = useCallback(() => {
    if (!item) return null;
    rotation?.recordClick(item.id);
    return item.url;
  }, [item, rotation]);
  const dismiss = useCallback(() => { if (item) setDismissed((d) => [...d, item.id]); }, [item]);
  return { item, decision, onClick, dismiss };
}
