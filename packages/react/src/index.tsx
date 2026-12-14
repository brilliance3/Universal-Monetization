import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  AdFormat,
  AppContext,
  ConsentState,
  Entitlements,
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

export interface UseInterstitialAd {
  decision: PolicyDecision;
  available: boolean;
  status: AdHookStatus;
  lastResult: ShowResult | null;
  show: () => Promise<ShowResult>;
}

export function useInterstitialAd(options: ShowOptions = {}): UseInterstitialAd {
  const m = useMonetization();
  const decision = useAdDecision('interstitial');
  const [status, setStatus] = useState<AdHookStatus>('idle');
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

export function useRewardedAd(options: RewardedShowOptions): UseRewardedAd {
  const m = useMonetization();
  const decision = useAdDecision('rewarded');
  const [status, setStatus] = useState<AdHookStatus>('idle');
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

export function useAdConsent(): { consent: ConsentState; setConsent: (s: ConsentState) => void } {
  const m = useMonetization();
  const [consent, setLocal] = useState<ConsentState>(() => m.getDiagnostics().consent);
  const version = useMonetizationVersion(m);
  useEffect(() => setLocal(m.getDiagnostics().consent), [m, version]);
  const setConsent = useCallback((s: ConsentState) => {
    m.setConsent(s);
    setLocal({ ...s });
  }, [m]);
  return { consent, setConsent };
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
