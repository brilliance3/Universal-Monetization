import type { ConsentAdapter, ConsentState } from '@brilliance/monetization-config-schema';

/**
 * Web consent adapter for IAB TCF v2.2: it reads the consent a Consent Management Platform
 * (CMP) on the page exposes through `window.__tcfapi` and maps it to the SDK's ConsentState.
 *
 * Third-party ads are allowed only when the TCF signal carries what Google needs to serve them
 * (Google's "TCF v2.2 ad serving" rules, applied conservatively):
 * - any ad: consent for purpose 1 (store/access information), consent or legitimate interest for
 *   purposes 2, 7, 9 and 10, and consent or legitimate interest for the Google vendor (755);
 * - personalised ads: additionally consent for purposes 3 and 4.
 * "Limited ads" without purpose 1 are not used: no purpose-1 consent means no third-party ads.
 * When the CMP is missing, errors or answers too late, the state is "unknown" (no ads).
 *
 * The adapter never shows a consent form itself; the CMP does. Ad scripts (AdSense, GPT) read
 * the TC string from the CMP directly.
 */

/** TCData fields this adapter reads (IAB TCF v2.2 `addEventListener` / `getTCData`). */
export interface TcDataLike {
  tcString?: string;
  gdprApplies?: boolean;
  /** 'tcloaded' | 'cmpuishown' | 'useractioncomplete' */
  eventStatus?: string;
  /** 'stub' | 'loading' | 'loaded' | 'error' */
  cmpStatus?: string;
  listenerId?: number;
  purpose?: { consents?: Record<string, boolean>; legitimateInterests?: Record<string, boolean> };
  vendor?: { consents?: Record<string, boolean>; legitimateInterests?: Record<string, boolean> };
}

export type TcfApi = (command: string, version: number, callback: (data: any, success: boolean) => void, parameter?: unknown) => void; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface TcfWindow {
  __tcfapi?: TcfApi;
}

export interface TcfConsentAdapterOptions {
  /** Defaults to `globalThis`. */
  window?: TcfWindow;
  /** How long to wait for the CMP's `__tcfapi` to appear. Default 2000 ms. */
  cmpLoadTimeoutMs?: number;
  /**
   * When the CMP is showing its form, how long `gather()` waits for the user before it returns
   * "required" (no ads). Keep it below the core's `timeouts.consentMs` (default 10 s).
   * The later decision arrives through `onChange`. Default 8000 ms.
   */
  userDecisionWaitMs?: number;
  /**
   * Called with the new state whenever the user makes or changes a choice in the CMP, so the app
   * can pass it on: `onChange: (s) => monetization.setConsent(s)`. Listening starts at the first
   * `gather()`.
   */
  onChange?: (state: ConsentState) => void;
  /**
   * Opens the CMP's privacy options (TCF has no standard command for this), e.g.
   * `() => googlefc.showRevocationMessage()`. Enables `showPrivacyOptions()`.
   */
  openPrivacyOptions?: () => void;
  /** How long `showPrivacyOptions()` waits for the user. Default 50 s. */
  privacyOptionsWaitMs?: number;
}

/** Google's IAB TCF vendor id. */
export const GOOGLE_VENDOR_ID = 755;
/** Purposes that need consent for any ad (1) and for personalised ads (1, 3, 4). */
export const PURPOSES_CONSENT_REQUIRED = [1] as const;
export const PURPOSES_PERSONALIZATION = [3, 4] as const;
/** Purposes that need consent or legitimate interest. */
export const PURPOSES_CONSENT_OR_LI = [2, 7, 9, 10] as const;

const UNKNOWN: ConsentState = { status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false, attStatus: 'not_applicable' };

const yes = (m: Record<string, boolean> | undefined, id: number): boolean => m?.[String(id)] === true;

/** Maps TCData to a ConsentState. Exported for tests and for apps that read TCData themselves. */
export function consentFromTcData(d: TcDataLike): ConsentState {
  if (d.cmpStatus === 'error') return { ...UNKNOWN };
  if (d.gdprApplies === false) {
    return { status: 'not_required', canRequestAds: true, personalizedAdsAllowed: false, attStatus: 'not_applicable', privacyOptionsRequired: false };
  }
  if (d.gdprApplies !== true) return { ...UNKNOWN };
  const pc = d.purpose?.consents;
  const pli = d.purpose?.legitimateInterests;
  const canRequestAds =
    PURPOSES_CONSENT_REQUIRED.every((p) => yes(pc, p)) &&
    PURPOSES_CONSENT_OR_LI.every((p) => yes(pc, p) || yes(pli, p)) &&
    (yes(d.vendor?.consents, GOOGLE_VENDOR_ID) || yes(d.vendor?.legitimateInterests, GOOGLE_VENDOR_ID));
  const personalizedAdsAllowed = canRequestAds && PURPOSES_PERSONALIZATION.every((p) => yes(pc, p));
  const decided = typeof d.tcString === 'string' && d.tcString.length > 0;
  return {
    status: canRequestAds ? 'obtained' : decided ? 'denied' : 'required',
    canRequestAds,
    personalizedAdsAllowed,
    attStatus: 'not_applicable',
    privacyOptionsRequired: true,
  };
}

export function createTcfConsentAdapter(options: TcfConsentAdapterOptions = {}): ConsentAdapter {
  const win = (): TcfWindow => options.window ?? (globalThis as unknown as TcfWindow);
  const cmpLoadTimeoutMs = options.cmpLoadTimeoutMs ?? 2000;
  const userDecisionWaitMs = options.userDecisionWaitMs ?? 8000;
  const privacyOptionsWaitMs = options.privacyOptionsWaitMs ?? 50_000;
  /** One-shot waiters for the next decision event. */
  const waiters = new Set<(d: TcDataLike) => void>();
  let latest: TcDataLike | null = null;
  let listening = false;

  async function api(): Promise<TcfApi | null> {
    const deadline = Date.now() + cmpLoadTimeoutMs;
    for (;;) {
      const fn = win().__tcfapi;
      if (typeof fn === 'function') return fn;
      if (Date.now() >= deadline) return null;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  function onEvent(d: unknown, success: boolean): void {
    if (!success || typeof d !== 'object' || d === null) return;
    const data = d as TcDataLike;
    latest = data;
    const decision = data.eventStatus === 'tcloaded' || data.eventStatus === 'useractioncomplete' || data.gdprApplies === false || data.cmpStatus === 'error';
    if (!decision) return;
    for (const w of [...waiters]) w(data);
    if (data.eventStatus === 'useractioncomplete' && options.onChange) {
      try {
        options.onChange(consentFromTcData(data));
      } catch {
        /* the app's handler must not break consent handling */
      }
    }
  }

  /** Waits for the next decision event (or a current one), at most `ms`. */
  function nextDecision(ms: number, acceptCurrent: boolean): Promise<TcDataLike | null> {
    if (acceptCurrent && latest && (latest.eventStatus === 'tcloaded' || latest.eventStatus === 'useractioncomplete' || latest.gdprApplies === false || latest.cmpStatus === 'error')) {
      return Promise.resolve(latest);
    }
    return new Promise((resolve) => {
      const done = (d: TcDataLike | null): void => {
        clearTimeout(timer);
        waiters.delete(done);
        resolve(d);
      };
      const timer = setTimeout(() => done(null), ms);
      waiters.add(done);
    });
  }

  async function ensureListening(): Promise<boolean> {
    if (listening) return true;
    const fn = await api();
    if (!fn) return false;
    try {
      fn('addEventListener', 2, onEvent);
      listening = true;
    } catch {
      return false;
    }
    return true;
  }

  const adapter: ConsentAdapter = {
    id: 'tcf',
    async gather(): Promise<ConsentState> {
      try {
        if (!(await ensureListening())) return { ...UNKNOWN };
        const d = await nextDecision(userDecisionWaitMs, true);
        if (d) return consentFromTcData(d);
        // The CMP is still waiting for the user (or never answered): no ads until it decides.
        return latest && latest.gdprApplies === true
          ? { status: 'required', canRequestAds: false, personalizedAdsAllowed: false, attStatus: 'not_applicable', privacyOptionsRequired: true }
          : { ...UNKNOWN };
      } catch {
        return { ...UNKNOWN };
      }
    },
  };

  if (options.openPrivacyOptions) {
    const open = options.openPrivacyOptions;
    adapter.showPrivacyOptions = async (): Promise<ConsentState> => {
      try {
        if (!(await ensureListening())) return { ...UNKNOWN };
        const next = nextDecision(privacyOptionsWaitMs, false);
        open();
        const d = await next;
        // No new choice in time: keep what the CMP last reported.
        return consentFromTcData(d ?? latest ?? {});
      } catch {
        return latest ? consentFromTcData(latest) : { ...UNKNOWN };
      }
    };
  }
  return adapter;
}
