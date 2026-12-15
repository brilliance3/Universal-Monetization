import { secureRandomId, type AdFormat, type AdRequest, type AdRequestOptions, type AdResult, type MonetizationProvider, type ProviderConfig } from '@brilliance/monetization-config-schema';
import {
  ADMOB_TEST_AD_UNITS,
  ADMOB_TEST_BANNER_UNITS,
  BANNER_EVENTS,
  type AdMobBannerPosition,
  type AdMobBannerSize,
  FORMAT_SPECS,
  REWARD_CANCELLED_CODE,
  type AdMobFormat,
  type AdMobPlatform,
  type AdMobPluginLike,
  type AdMobRevenueData,
} from './plugin.js';

export interface AdMobProviderOptions {
  /** `AdMob` from `@capacitor-community/admob`. */
  plugin: AdMobPluginLike;
  /** `Capacitor.getPlatform()`. On `web` the provider supports no format (the plugin has no web ads). */
  platform: AdMobPlatform | 'web' | string;
  /**
   * Production ad unit ids by format, or by placement id for a specific placement.
   * Ignored in test mode: Google demo units are always used then. Public ids only.
   */
  adUnits?: Record<string, string>;
  /** Device ids registered as AdMob test devices (development builds only). */
  testDeviceIds?: string[];
  /**
   * Load a user-initiated (rewarded) ad when the user asks for it if none is preloaded.
   * Forced formats are never loaded on demand: they must not delay the app. Default true.
   */
  loadOnDemand?: boolean;
  /** Give up on a single ad load after this long (default 15 s). */
  loadTimeoutMs?: number;
  /** Settle a show as failed if the SDK never reports dismissal (default 110 s, below the core's 120 s). */
  maxShowMs?: number;
  /**
   * After a rewarded ad is dismissed without a reward, wait this long for a late reward
   * callback before settling as dismissed (default 500 ms). Some SDK versions deliver
   * the reward after the dismissal.
   */
  rewardGraceMs?: number;
  /**
   * Server-side verification (AdMob SSV). When set, every rewarded load carries an unguessable
   * reference (Web Crypto) in `custom_data`; without a Web Crypto source none is sent and the
   * reward stays pending instead of being granted unverified; it comes back as `AdResult.verificationRef`, and your
   * server receives it in the signed SSV callback. `userId` is optional: pass a
   * pseudonymous account id only if your server needs it, never an e-mail or name.
   */
  ssv?: { userId?: () => string | null | undefined };
  /** Random id source for SSV references (tests). Return `null` when no secure source exists. */
  idGenerator?: () => string | null;
  /**
   * Banner layout. Default: adaptive banner at the bottom. Keep the app's own controls clear of
   * it (reserve the space) so it can never be tapped by accident.
   */
  banner?: { position?: AdMobBannerPosition; size?: AdMobBannerSize; margin?: number };
}

interface LoadedAd {
  adUnitId: string;
  personalized: boolean;
  verificationRef?: string;
}

/** The reference is a lookup key for the server's verdict, so it must be unguessable: Web Crypto only. */
function randomRef(): string | null {
  return secureRandomId();
}

type Handle = { remove: () => Promise<void> };

const NO_FILL = /no.?fill|no ad to show|no ad config/i;

function isAdMobFormat(format: AdFormat): format is AdMobFormat {
  return format in FORMAT_SPECS;
}

function errorCode(e: unknown): string | undefined {
  const code = (e as { code?: unknown } | null)?.code;
  return code === undefined || code === null ? undefined : String(code);
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e);
}

const PRECISION = ['unknown', 'estimated', 'publisher_defined', 'precise'] as const;

function timeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e instanceof Error ? e : new Error(errorMessage(e))); });
  });
}

/**
 * AdMob provider for Capacitor apps. It never decides *whether* to show an ad — the
 * Universal Monetization policy engine does that before calling `show()`. It applies
 * the request options it is given (non-personalised ads, test mode) and reports
 * outcomes from the SDK's lifecycle events.
 */
export function createAdMobProvider(options: AdMobProviderOptions): MonetizationProvider {
  const plugin = options.plugin;
  const native = options.platform === 'android' || options.platform === 'ios';
  const loadTimeoutMs = options.loadTimeoutMs ?? 15_000;
  const maxShowMs = options.maxShowMs ?? 110_000;
  const rewardGraceMs = options.rewardGraceMs ?? 500;
  let config: ProviderConfig | null = null;
  const loaded = new Map<AdMobFormat, LoadedAd>();
  const loading = new Map<AdMobFormat, Promise<boolean>>();
  let bannerPlaced = false;

  const testMode = () => config?.testMode !== false;

  function adUnitFor(format: AdMobFormat, placementId?: string): string | null {
    if (!native) return null;
    // Test mode always uses Google demo units, whatever the app configured.
    if (testMode()) return ADMOB_TEST_AD_UNITS[options.platform as AdMobPlatform][format];
    const units = { ...(config?.adUnits ?? {}), ...(options.adUnits ?? {}) };
    return (placementId ? units[placementId] : undefined) ?? units[format] ?? null;
  }

  function bannerUnitFor(placementId?: string): string | null {
    if (!native) return null;
    if (testMode()) return ADMOB_TEST_BANNER_UNITS[options.platform as AdMobPlatform];
    const units = { ...(config?.adUnits ?? {}), ...(options.adUnits ?? {}) };
    return (placementId ? units[placementId] : undefined) ?? units.banner ?? null;
  }

  /** Place a banner and wait for its first load. A banner that fails to load is removed again. */
  async function showBanner(request: AdRequest): Promise<AdResult> {
    const base = { requestId: request.requestId };
    const adId = bannerUnitFor(request.placementId);
    if (!adId) return { ...base, status: 'failed', impressionRecorded: false, reason: 'no AdMob ad unit configured for banner' };
    let settle!: (r: AdResult) => void;
    const done = new Promise<AdResult>((resolve) => { settle = resolve; });
    const handles = await listen([BANNER_EVENTS.loaded, BANNER_EVENTS.failedToLoad], (ev, data) => {
      if (ev === BANNER_EVENTS.loaded) settle({ ...base, status: 'completed', impressionRecorded: false });
      else {
        const reason = errorMessage(data);
        settle({ ...base, status: NO_FILL.test(reason) ? 'no_fill' : 'failed', impressionRecorded: false, reason });
      }
    }).catch(() => [] as Handle[]);
    const guard = setTimeout(() => settle({ ...base, status: 'failed', impressionRecorded: false, reason: 'AdMob banner load timed out' }), loadTimeoutMs);
    const b = options.banner ?? {};
    plugin.showBanner({
      adId,
      isTesting: testMode(),
      npa: !personalizedOf(request.options),
      adSize: b.size ?? 'ADAPTIVE_BANNER',
      position: b.position ?? 'BOTTOM_CENTER',
      ...(b.margin !== undefined ? { margin: b.margin } : {}),
    }).catch((e: unknown) => settle({ ...base, status: 'failed', impressionRecorded: false, reason: errorMessage(e) }));
    try {
      const result = await done;
      bannerPlaced = result.status === 'completed';
      if (!bannerPlaced) await plugin.removeBanner().catch(() => undefined);
      return result;
    } finally {
      clearTimeout(guard);
      await Promise.all(handles.map((h) => h.remove().catch(() => undefined)));
    }
  }

  function personalizedOf(o: AdRequestOptions | undefined): boolean {
    return (o ?? config?.requestOptions)?.personalized === true;
  }

  /** Load an ad. Resolves false on no fill (not a provider fault); rejects on SDK errors. */
  function load(format: AdMobFormat, request: Pick<AdRequest, 'placementId' | 'options'>): Promise<boolean> {
    const adUnitId = adUnitFor(format, request.placementId);
    if (!adUnitId) return Promise.reject(new Error(`no AdMob ad unit configured for ${format}`));
    const personalized = personalizedOf(request.options);
    const current = loaded.get(format);
    if (current && current.adUnitId === adUnitId && (!current.personalized || personalized)) {
      // A non-personalised ad may serve a personalised request; never the other way round.
      return Promise.resolve(true);
    }
    const inflight = loading.get(format);
    if (inflight) return inflight;
    loaded.delete(format);
    const spec = FORMAT_SPECS[format];
    let verificationRef: string | undefined;
    let ssv: { userId?: string; customData: string } | undefined;
    if (spec.rewardBased && options.ssv) {
      // Without a secure random source no reference is sent: the reward then stays pending
      // (never granted unverified) rather than relying on a guessable key.
      verificationRef = (options.idGenerator ?? randomRef)() ?? undefined;
      const userId = options.ssv.userId?.();
      if (verificationRef) ssv = { customData: verificationRef, ...(userId ? { userId } : {}) };
    }
    const call = spec.requestOptions
      ? plugin[spec.load]({ adId: adUnitId, isTesting: testMode(), npa: !personalized, ...(ssv ? { ssv } : {}) })
      : plugin.loadAppOpen({ adId: adUnitId });
    const p = timeout(call, loadTimeoutMs, `AdMob ${format} load`)
      .then(() => { loaded.set(format, { adUnitId, personalized, ...(verificationRef ? { verificationRef } : {}) }); return true; })
      .catch((e: unknown) => {
        if (NO_FILL.test(errorMessage(e))) return false;
        throw e;
      })
      .finally(() => loading.delete(format));
    loading.set(format, p);
    return p;
  }

  async function listen(events: string[], handler: (event: string, data: unknown) => void): Promise<Handle[]> {
    return Promise.all(events.map((ev) => plugin.addListener(ev, (data: unknown) => handler(ev, data))));
  }

  return {
    id: 'admob',

    async initialize(cfg: ProviderConfig): Promise<void> {
      config = cfg;
      if (!native) return;
      const ro = cfg.requestOptions;
      await plugin.initialize({
        // Test devices are registered only in test mode; demo units are used anyway.
        initializeForTesting: cfg.testMode,
        ...(cfg.testMode && options.testDeviceIds?.length ? { testingDevices: options.testDeviceIds } : {}),
        tagForChildDirectedTreatment: ro?.childDirectedTreatment === true,
        tagForUnderAgeOfConsent: ro?.underAgeOfConsent === true,
      });
    },

    supports(format: AdFormat): boolean {
      if (format === 'banner') return bannerUnitFor() !== null;
      return native && isAdMobFormat(format) && (testMode() || adUnitFor(format) !== null);
    },

    async isReady(format: AdFormat): Promise<boolean> {
      // Banners load when placed; the SDK refreshes them itself.
      if (format === 'banner') return config !== null && bannerUnitFor() !== null;
      if (!isAdMobFormat(format) || !adUnitFor(format)) return false;
      if (loaded.has(format)) return true;
      // User-initiated ads may be loaded when the user taps; forced ones must be preloaded.
      return format === 'rewarded' && options.loadOnDemand !== false;
    },

    async preload(request: AdRequest): Promise<void> {
      if (!isAdMobFormat(request.format)) return;
      await load(request.format, request);
    },

    async show(request: AdRequest): Promise<AdResult> {
      const base = { requestId: request.requestId };
      if (request.format === 'banner' && native) return showBanner(request);
      if (!isAdMobFormat(request.format) || !native) return { ...base, status: 'unsupported', impressionRecorded: false };
      const format = request.format;
      const spec = FORMAT_SPECS[format];

      let ready: boolean;
      try {
        ready = await load(format, request);
      } catch (e) {
        return { ...base, status: 'failed', impressionRecorded: false, reason: errorMessage(e) };
      }
      if (!ready) return { ...base, status: 'no_fill', impressionRecorded: false, reason: 'no ad available' };
      const ad = loaded.get(format)!;
      loaded.delete(format); // full-screen ads are single-use

      let showed = false;
      let impression = false;
      let rewardEarned = false;
      let dismissed = false;
      let revenue: AdMobRevenueData | undefined;
      let settle!: (r: AdResult) => void;
      const done = new Promise<AdResult>((resolve) => { settle = resolve; });
      const finish = (status: 'closed' | 'failed', reason?: string) => {
        const shown = showed || impression;
        settle({
          ...base,
          status: status === 'failed' && !shown ? 'failed' : spec.rewardBased && !rewardEarned ? 'dismissed' : 'completed',
          impressionRecorded: shown,
          ...(spec.rewardBased ? { rewardEarned } : {}),
          ...(reason && !shown ? { reason } : {}),
          ...(spec.rewardBased && ad.verificationRef && shown ? { verificationRef: ad.verificationRef } : {}),
          ...(revenue && Number.isFinite(revenue.valueMicros)
            ? { revenue: { valueMicros: revenue.valueMicros, currency: revenue.currencyCode, precision: PRECISION[revenue.precision] ?? 'unknown' } }
            : {}),
        });
      };

      const e = spec.events;
      const handles = await listen(
        [e.showed, e.dismissed, e.failedToShow, e.impression, ...(e.rewarded ? [e.rewarded] : [])],
        (ev, data) => {
          if (ev === e.showed) showed = true;
          else if (ev === e.impression) { impression = true; revenue = data as AdMobRevenueData; }
          else if (ev === e.rewarded) { rewardEarned = true; if (dismissed) finish('closed'); }
          else if (ev === e.dismissed) {
            dismissed = true;
            if (spec.rewardBased && !rewardEarned) setTimeout(() => finish('closed'), rewardGraceMs);
            else finish('closed');
          }
          else if (ev === e.failedToShow) finish('failed', errorMessage(data));
        },
      ).catch(() => [] as Handle[]);

      const guard = setTimeout(() => finish('failed', 'AdMob did not report the end of the ad'), maxShowMs);
      (plugin[spec.show]({ adId: ad.adUnitId }) as Promise<unknown>).then(
        (item) => { if (spec.rewardBased && item) { rewardEarned = true; if (dismissed) finish('closed'); } },
        (err: unknown) => {
          // Early close of a rewarded ad rejects with REWARDED_AD_CANCELLED; the dismissed event ends it.
          if (errorCode(err) === REWARD_CANCELLED_CODE) return;
          if (!showed) finish('failed', errorMessage(err));
        },
      );
      try {
        return await done;
      } finally {
        clearTimeout(guard);
        await Promise.all(handles.map((h) => h.remove().catch(() => undefined)));
      }
    },

    async hide(format: AdFormat): Promise<void> {
      if (format !== 'banner' || !bannerPlaced) return;
      bannerPlaced = false;
      await timeout(plugin.removeBanner(), loadTimeoutMs, 'AdMob removeBanner');
    },

    async destroy(): Promise<void> {
      if (bannerPlaced) {
        bannerPlaced = false;
        await plugin.removeBanner().catch(() => undefined);
      }
      loaded.clear();
      loading.clear();
    },
  };
}
