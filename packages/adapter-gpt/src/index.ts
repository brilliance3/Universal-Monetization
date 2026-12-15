/**
 * Google Publisher Tag (Google Ad Manager) provider for web apps and games.
 *
 * - `rewarded`: a rewarded out-of-page slot, requested only after the policy engine allowed it
 *   (the user already chose to watch, so the ad is made visible as soon as it is ready).
 * - `interstitial`: a *game manual interstitial* slot (a limited-access Ad Manager format),
 *   opt-in with `gameManualInterstitial: true`. GPT's regular web interstitial is triggered by
 *   GPT itself on navigation, so the policy engine could not gate it: it is not used.
 * - `banner`: a display slot in a container the app reserves; removed with `hide('banner')`.
 *
 * Test mode: GPT has no test flag, so in test mode only the app's `testAdUnits` are requested.
 * A format without a test unit is unsupported in test mode; production units are never used.
 *
 * Verification status: typed against `@types/google-publisher-tag` (contract test); exercised
 * with a fake `googletag` only. Not run against Google's script or a real Ad Manager network.
 */
import type { AdFormat, AdRequest, AdRequestOptions, AdResult, MonetizationProvider, ProviderConfig } from '@brilliance/monetization-config-schema';

export const GPT_SCRIPT_URL = 'https://securepubads.g.doubleclick.net/tag/js/gpt.js';

/** Event names used by this adapter (checked against `googletag.events.EventTypeMap`). */
export const GPT_EVENTS = {
  renderEnded: 'slotRenderEnded',
  rewardedReady: 'rewardedSlotReady',
  rewardedGranted: 'rewardedSlotGranted',
  rewardedClosed: 'rewardedSlotClosed',
  gmiReady: 'gameManualInterstitialSlotReady',
  gmiClosed: 'gameManualInterstitialSlotClosed',
} as const;

// ---- The subset of `googletag` this adapter uses (the real object is assignable to it) ----

export interface GptSlotLike {
  // `any`: GPT's Slot and Service types reference each other; the slot is opaque here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addService(service: any): unknown;
}

export interface GptPrivacySettings {
  nonPersonalizedAds?: boolean;
  childDirectedTreatment?: boolean | null;
  underAgeOfConsent?: boolean | null;
}

export interface GptEventLike {
  slot: GptSlotLike;
  isEmpty?: boolean;
  makeRewardedVisible?: () => boolean;
  makeGameManualInterstitialVisible?: () => boolean;
}

export interface GptPubAdsLike {
  setPrivacySettings(settings: GptPrivacySettings): unknown;
  // `any`: GPT types the payload per event name; the adapter narrows it to GptEventLike itself.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addEventListener(eventType: string, listener: (event: any) => void): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  removeEventListener(eventType: string, listener: (event: any) => void): unknown;
}

export type GptSize = [number, number];

export interface GoogletagLike {
  cmd: { push(...commands: Array<() => void>): unknown };
  pubads(): GptPubAdsLike;
  enableServices(): void;
  defineSlot(adUnitPath: string, size: GptSize | GptSize[], div: string): GptSlotLike | null;
  defineOutOfPageSlot(adUnitPath: string, format: number): GptSlotLike | null;
  // `any`: GPT declares these as namespace functions over its own Slot type (checked strictly).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  display(slot: any): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  destroySlots(slots?: any[]): boolean;
  enums: { OutOfPageFormat: { REWARDED: number; GAME_MANUAL_INTERSTITIAL: number } };
}

/** Before gpt.js loads, `window.googletag` is just `{ cmd: [] }`. */
export interface GptWindow {
  googletag?: Partial<GoogletagLike> & { cmd: GoogletagLike['cmd'] };
}

export type GptFormat = Extract<AdFormat, 'rewarded' | 'interstitial' | 'banner'>;

export interface GptProviderOptions {
  /** Production ad unit paths (`/networkCode/unit`) by placement id (wins) or format. Ignored in test mode. */
  adUnits?: Record<string, string>;
  /** Ad unit paths used in test mode, by format. Use test units from your network or Google's GPT samples. */
  testAdUnits?: Partial<Record<GptFormat, string>>;
  /** Serve `interstitial` as a game manual interstitial (limited-access Ad Manager format). Default false. */
  gameManualInterstitial?: boolean;
  /** Banner container. The app reserves the space so the banner never covers its controls. */
  banner?: { divId: string; sizes: GptSize[] };
  /** Defaults to `globalThis` (the browser window). */
  window?: GptWindow;
  /** Script loader; defaults to appending a `<script async>` to `document.head`. */
  loadScript?: (src: string) => Promise<void>;
  /** How long `initialize()` waits for gpt.js to run its command queue (default 10 s). */
  readyTimeoutMs?: number;
  /** Upper bound for one ad (default 110 s, below the core's own guard). */
  maxShowMs?: number;
  /** How long a banner may take to render before it is given up (default 15 s). */
  bannerLoadTimeoutMs?: number;
}

const UNIT_RE = /^\/\d+(\/[\w.-]+)+$/;

function domLoadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const d = (globalThis as { document?: Document }).document;
    if (!d) { reject(new Error('no document')); return; }
    const s = d.createElement('script');
    s.async = true;
    s.src = src;
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('gpt.js failed to load (blocked or offline)'));
    d.head.appendChild(s);
  });
}

function privacyOf(o: AdRequestOptions | undefined): GptPrivacySettings {
  return {
    nonPersonalizedAds: o?.personalized !== true,
    childDirectedTreatment: o?.childDirectedTreatment === true,
    underAgeOfConsent: o?.underAgeOfConsent === true,
  };
}

export function createGptProvider(options: GptProviderOptions = {}): MonetizationProvider {
  for (const path of [...Object.values(options.adUnits ?? {}), ...Object.values(options.testAdUnits ?? {})]) {
    if (!UNIT_RE.test(path)) throw new TypeError(`"${path}" is not a GPT ad unit path like "/1234567/game/rewarded"`);
  }
  const win = options.window ?? (globalThis as unknown as GptWindow);
  const load = options.loadScript ?? domLoadScript;
  const maxShowMs = options.maxShowMs ?? 110_000;
  const bannerLoadTimeoutMs = options.bannerLoadTimeoutMs ?? 15_000;
  let config: ProviderConfig | null = null;
  let initialized: Promise<void> | null = null;
  let ready = false;
  let banner: GptSlotLike | null = null;

  const testMode = () => config?.testMode !== false;

  function gptFormat(format: AdFormat): GptFormat | null {
    if (format === 'rewarded') return 'rewarded';
    if (format === 'interstitial') return options.gameManualInterstitial ? 'interstitial' : null;
    if (format === 'banner') return options.banner ? 'banner' : null;
    return null;
  }

  function unitFor(format: AdFormat, placementId?: string): string | null {
    const f = gptFormat(format);
    if (!f) return null;
    if (testMode()) return options.testAdUnits?.[f] ?? null;
    const units = options.adUnits ?? {};
    return (placementId ? units[placementId] : undefined) ?? units[f] ?? null;
  }

  /** Run a function inside GPT's command queue (i.e. once gpt.js is ready). */
  function run<T>(fn: (g: GoogletagLike) => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      win.googletag!.cmd.push(() => {
        try { resolve(fn(win.googletag as GoogletagLike)); } catch (e) { reject(e instanceof Error ? e : new Error(String(e))); }
      });
    });
  }

  function listen(g: GoogletagLike, slot: GptSlotLike, handlers: Partial<Record<string, (e: GptEventLike) => void>>): () => void {
    const registered: [string, (e: GptEventLike) => void][] = [];
    for (const [type, handler] of Object.entries(handlers)) {
      const l = (e: GptEventLike) => { if (e?.slot === slot) handler!(e); };
      g.pubads().addEventListener(type, l);
      registered.push([type, l]);
    }
    return () => { for (const [type, l] of registered) { try { g.pubads().removeEventListener(type, l); } catch { /* page torn down */ } } };
  }

  function destroy(g: GoogletagLike, slot: GptSlotLike): void {
    try { g.destroySlots([slot]); } catch { /* already gone */ }
  }

  /** Rewarded and game manual interstitial: one out-of-page slot per ad, destroyed afterwards. */
  function showOutOfPage(request: AdRequest, adUnit: string): Promise<AdResult> {
    const base = { requestId: request.requestId };
    const rewarded = request.format === 'rewarded';
    return new Promise<AdResult>((resolve) => {
      let settled = false;
      let cleanup = () => {};
      const finish = (r: Omit<AdResult, 'requestId'>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve({ ...base, ...r });
      };
      let shown = false;
      let granted = false;
      const timer = setTimeout(() => finish({ status: 'failed', impressionRecorded: shown, ...(rewarded ? { rewardEarned: false } : {}), reason: 'ad did not finish in time' }), maxShowMs);
      run((g) => {
        const format = rewarded ? g.enums.OutOfPageFormat.REWARDED : g.enums.OutOfPageFormat.GAME_MANUAL_INTERSTITIAL;
        const slot = g.defineOutOfPageSlot(adUnit, format);
        // GPT returns null when the page or device does not support the format.
        if (!slot) { finish({ status: 'unsupported', impressionRecorded: false, reason: 'this page or device does not support the format' }); return; }
        slot.addService(g.pubads());
        const off = listen(g, slot, {
          [GPT_EVENTS.renderEnded]: (e) => { if (e.isEmpty) finish({ status: 'no_fill', impressionRecorded: false, reason: 'no ad available' }); },
          [rewarded ? GPT_EVENTS.rewardedReady : GPT_EVENTS.gmiReady]: (e) => {
            const visible = rewarded ? e.makeRewardedVisible?.() : e.makeGameManualInterstitialVisible?.();
            if (visible === false) finish({ status: 'failed', impressionRecorded: false, reason: 'GPT could not display the ad' });
            else shown = true;
          },
          ...(rewarded ? { [GPT_EVENTS.rewardedGranted]: () => { granted = true; } } : {}),
          [rewarded ? GPT_EVENTS.rewardedClosed : GPT_EVENTS.gmiClosed]: () => {
            if (rewarded) finish(granted ? { status: 'completed', impressionRecorded: true, rewardEarned: true } : { status: 'dismissed', impressionRecorded: true, rewardEarned: false });
            else finish({ status: 'completed', impressionRecorded: true });
          },
        });
        cleanup = () => { off(); destroy(g, slot); };
        g.pubads().setPrivacySettings(privacyOf(request.options));
        g.display(slot);
      }).catch((e: unknown) => finish({ status: 'failed', impressionRecorded: false, reason: (e as Error).message }));
    });
  }

  function showBanner(request: AdRequest, adUnit: string): Promise<AdResult> {
    const base = { requestId: request.requestId };
    const spec = options.banner!;
    return new Promise<AdResult>((resolve) => {
      let settled = false;
      let off = () => {};
      let slot: GptSlotLike | null = null;
      const finish = (r: Omit<AdResult, 'requestId'>, g?: GoogletagLike) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        off();
        if (r.status === 'completed') banner = slot;
        else if (g && slot) destroy(g, slot);
        resolve({ ...base, ...r });
      };
      let gRef: GoogletagLike | undefined;
      const timer = setTimeout(() => finish({ status: 'failed', impressionRecorded: false, reason: 'banner did not render in time' }, gRef), bannerLoadTimeoutMs);
      run((g) => {
        gRef = g;
        slot = g.defineSlot(adUnit, spec.sizes, spec.divId);
        if (!slot) { finish({ status: 'failed', impressionRecorded: false, reason: `could not define a banner slot in #${spec.divId}` }); return; }
        slot.addService(g.pubads());
        off = listen(g, slot, {
          [GPT_EVENTS.renderEnded]: (e) => finish(e.isEmpty ? { status: 'no_fill', impressionRecorded: false, reason: 'no ad available' } : { status: 'completed', impressionRecorded: false }, g),
        });
        g.pubads().setPrivacySettings(privacyOf(request.options));
        g.display(slot);
      }).catch((e: unknown) => finish({ status: 'failed', impressionRecorded: false, reason: (e as Error).message }, gRef));
    });
  }

  async function removeBanner(): Promise<void> {
    if (!banner) return;
    const slot = banner;
    banner = null;
    await run((g) => destroy(g, slot));
  }

  return {
    id: 'gpt',

    initialize(cfg: ProviderConfig): Promise<void> {
      config = cfg;
      if (initialized) return initialized;
      win.googletag = win.googletag ?? { cmd: [] as Array<() => void> };
      initialized = (async () => {
        await load(GPT_SCRIPT_URL);
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('gpt.js did not start in time')), options.readyTimeoutMs ?? 10_000);
          run((g) => {
            g.pubads().setPrivacySettings(privacyOf(cfg.requestOptions));
            g.enableServices();
          }).then(() => { clearTimeout(t); ready = true; resolve(); }, (e: unknown) => { clearTimeout(t); reject(e as Error); });
        });
      })();
      initialized.catch(() => { initialized = null; });
      return initialized;
    },

    supports: (format) => unitFor(format) !== null,
    // Ads are requested when shown (rewarded: the user asked; banner: placed by the app).
    isReady: async (format) => ready && unitFor(format) !== null,
    preload: async () => {},

    async show(request: AdRequest): Promise<AdResult> {
      const base = { requestId: request.requestId };
      const adUnit = unitFor(request.format, request.placementId);
      if (!adUnit) return { ...base, status: 'unsupported', impressionRecorded: false, reason: `format ${request.format} not configured for GPT${testMode() ? ' in test mode (no test ad unit)' : ''}` };
      if (!ready) return { ...base, status: 'failed', impressionRecorded: false, reason: 'not initialized' };
      return request.format === 'banner' ? showBanner(request, adUnit) : showOutOfPage(request, adUnit);
    },

    async hide(format: AdFormat): Promise<void> {
      if (format === 'banner') await removeBanner();
    },

    async destroy(): Promise<void> {
      await removeBanner();
      ready = false;
    },
  };
}
