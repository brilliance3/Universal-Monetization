/**
 * Google AdSense H5 Games Ads (Ad Placement API) provider for web games.
 *
 * The page talks to the API through `adsbygoogle.push()` (`adConfig`, `adBreak`). This
 * adapter loads `adsbygoogle.js` only when the core initialises it (after consent), turns
 * every policy-approved request into one `adBreak`, and maps the callbacks to an AdResult.
 *
 * Verification status: written against the published Ad Placement API surface as recalled
 * (callback names, `breakStatus` values, `data-adbreak-test`, `requestNonPersonalizedAds`);
 * exercised with a fake runtime only. Not run against Google's script or a real account.
 */
import type { AdFormat, AdRequest, AdResult, MonetizationProvider, ProviderConfig } from '@brilliance/monetization-config-schema';

export const ADSENSE_SCRIPT_URL = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js';

export type BreakStatus = 'notReady' | 'timeout' | 'error' | 'noAdPreloaded' | 'frequencyCapped' | 'ignored' | 'other' | 'dismissed' | 'viewed' | 'invalid';

export interface PlacementInfo {
  breakType?: string;
  breakName?: string;
  breakFormat?: string;
  breakStatus: BreakStatus;
}

export interface AdBreakParams {
  type: 'start' | 'pause' | 'next' | 'browse' | 'reward';
  name: string;
  beforeAd?: () => void;
  afterAd?: () => void;
  beforeReward?: (showAdFn: () => void) => void;
  adDismissed?: () => void;
  adViewed?: () => void;
  adBreakDone?: (info: PlacementInfo) => void;
}

export interface AdConfigParams {
  preloadAdBreaks?: 'on' | 'auto';
  sound?: 'on' | 'off';
  onReady?: () => void;
}

/** `window.adsbygoogle`: an array until the script loads, then Google's queue object. */
export interface AdsByGoogleQueue {
  push(params: AdBreakParams | AdConfigParams): unknown;
  requestNonPersonalizedAds?: 0 | 1;
  pauseAdRequests?: 0 | 1;
}

export interface AdSenseWindow {
  adsbygoogle?: AdsByGoogleQueue;
}

export interface AdSenseProviderOptions {
  /** AdSense publisher id, `ca-pub-` followed by digits. Public, not a secret. */
  client: string;
  /** Defaults to `globalThis` (the browser window). */
  window?: AdSenseWindow;
  /** Script loader; defaults to appending a `<script async>` to `document.head`. */
  loadScript?: (src: string, attributes: Record<string, string>) => Promise<void>;
  /** adBreak type used for interstitials. `next` = between levels (default). */
  interstitialType?: 'start' | 'pause' | 'next' | 'browse';
  /** Optional `data-ad-frequency-hint`, e.g. `"120s"`. The SDK's own limits still apply. */
  frequencyHint?: string;
  sound?: 'on' | 'off';
  /** Upper bound for one ad break; the core has its own, longer guard. */
  maxShowMs?: number;
  /** How long `initialize()` waits for `onReady`. */
  readyTimeoutMs?: number;
}

const CLIENT_RE = /^ca-pub-\d{10,20}$/;
const FORMATS: ReadonlySet<AdFormat> = new Set(['rewarded', 'interstitial']);

function domLoadScript(src: string, attributes: Record<string, string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const d = (globalThis as { document?: Document }).document;
    if (!d) { reject(new Error('no document')); return; }
    const s = d.createElement('script');
    s.async = true;
    s.src = src;
    s.crossOrigin = 'anonymous';
    for (const [k, v] of Object.entries(attributes)) s.setAttribute(k, v);
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('adsbygoogle.js failed to load (blocked or offline)'));
    d.head.appendChild(s);
  });
}

export function createAdSenseH5Provider(options: AdSenseProviderOptions): MonetizationProvider {
  if (!CLIENT_RE.test(options.client)) throw new TypeError('client must look like "ca-pub-0000000000000000"');
  const win = options.window ?? (globalThis as AdSenseWindow);
  const load = options.loadScript ?? domLoadScript;
  const maxShowMs = options.maxShowMs ?? 110_000;
  let initialized: Promise<void> | null = null;
  let ready = false;

  const queue = (): AdsByGoogleQueue => {
    win.adsbygoogle = win.adsbygoogle ?? ([] as unknown as AdsByGoogleQueue);
    return win.adsbygoogle;
  };
  const applyPrivacy = (personalized: boolean) => { queue().requestNonPersonalizedAds = personalized ? 0 : 1; };

  return {
    id: 'adsense-h5',
    initialize(config: ProviderConfig): Promise<void> {
      if (initialized) return initialized;
      initialized = (async () => {
        applyPrivacy(config.requestOptions?.personalized ?? false);
        const attributes: Record<string, string> = { 'data-ad-client': options.client };
        if (config.testMode) attributes['data-adbreak-test'] = 'on';
        if (options.frequencyHint) attributes['data-ad-frequency-hint'] = options.frequencyHint;
        await load(`${ADSENSE_SCRIPT_URL}?client=${options.client}`, attributes);
        // Set again in case the loaded script replaced the queue object.
        applyPrivacy(config.requestOptions?.personalized ?? false);
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, options.readyTimeoutMs ?? 5000);
          queue().push({ preloadAdBreaks: 'on', sound: options.sound ?? 'on', onReady: () => { ready = true; clearTimeout(t); resolve(); } });
        });
      })();
      initialized.catch(() => { initialized = null; });
      return initialized;
    },
    supports: (format) => FORMATS.has(format),
    isReady: async (format) => FORMATS.has(format) && ready,
    // The Ad Placement API preloads by itself (`preloadAdBreaks: 'on'`).
    preload: async () => {},
    show(request: AdRequest): Promise<AdResult> {
      const base = { requestId: request.requestId };
      if (!FORMATS.has(request.format)) return Promise.resolve({ ...base, status: 'unsupported', impressionRecorded: false, reason: `format ${request.format} not supported` });
      if (!initialized) return Promise.resolve({ ...base, status: 'failed', impressionRecorded: false, reason: 'not initialized' });
      // There is no documented child-directed flag for this API: refuse instead of guessing.
      if (request.options?.childDirectedTreatment) return Promise.resolve({ ...base, status: 'unsupported', impressionRecorded: false, reason: 'child-directed treatment is not supported by the AdSense H5 adapter' });
      return new Promise<AdResult>((resolve) => {
        let settled = false;
        let started = false;
        let viewed = false;
        let dismissed = false;
        const finish = (r: Omit<AdResult, 'requestId'>) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ ...base, ...r });
        };
        const timer = setTimeout(() => finish({ status: 'failed', impressionRecorded: started, reason: 'ad break did not finish in time' }), maxShowMs);
        const rewarded = request.format === 'rewarded';
        const params: AdBreakParams = {
          type: rewarded ? 'reward' : options.interstitialType ?? 'next',
          name: request.placementId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64),
          beforeAd: () => { started = true; },
          afterAd: () => {},
          adBreakDone: (info) => {
            const s = info?.breakStatus;
            if (started || s === 'viewed' || s === 'dismissed') {
              if (rewarded) finish(viewed ? { status: 'completed', impressionRecorded: true, rewardEarned: true } : { status: 'dismissed', impressionRecorded: true, rewardEarned: false });
              else finish({ status: s === 'dismissed' ? 'dismissed' : 'completed', impressionRecorded: true });
              return;
            }
            if (s === 'error' || s === 'invalid') finish({ status: 'failed', impressionRecorded: false, reason: `breakStatus ${s}` });
            else finish({ status: 'no_fill', impressionRecorded: false, reason: `breakStatus ${s ?? 'unknown'}` });
          },
        };
        if (rewarded) {
          // The user already chose to watch (the SDK only offers rewarded ads on request).
          params.beforeReward = (showAdFn) => { showAdFn(); };
          params.adViewed = () => { if (!dismissed) viewed = true; };
          params.adDismissed = () => { if (!viewed) dismissed = true; };
        }
        try {
          applyPrivacy(request.options?.personalized ?? false);
          queue().push(params);
        } catch (e) {
          finish({ status: 'failed', impressionRecorded: false, reason: (e as Error).message });
        }
      });
    },
    destroy: async () => { ready = false; },
  };
}
