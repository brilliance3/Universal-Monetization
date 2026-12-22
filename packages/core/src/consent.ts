import type { ConsentAdapter, ConsentState, StorageAdapter } from '@brilliance/monetization-config-schema';
import { withTimeout } from './util.js';

const UNKNOWN: ConsentState = { status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false };
const NOT_REQUIRED: ConsentState = { status: 'not_required', canRequestAds: true, personalizedAdsAllowed: false };
/** Used only to ask the policy "would this ad be allowed once the user answers the notice?". Never sent anywhere. */
export const ASSUMED_CONSENT: ConsentState = { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false };

export interface DeferredNotice {
  storage: StorageAdapter;
  /** Where "the notice was shown on this device" is remembered. */
  storageKey: string;
}

/**
 * Current consent state. Without an adapter or an explicit state, it follows the policy's
 * `consentRequired`. Any failure leaves "unknown" — which never permits third-party ads.
 */
export class ConsentManager {
  private current: ConsentState = { ...UNKNOWN };
  private explicit = false;
  private noticeShown = false;
  private asking: Promise<ConsentState> | null = null;

  /**
   * @param deferred When set and the adapter prompts the user, the first `gather` waits for the
   *   first ad ({@link ask}) instead of the app start.
   */
  constructor(
    private readonly adapter: ConsentAdapter | undefined,
    private readonly timeoutMs: number,
    initial?: ConsentState,
    private readonly deferred?: DeferredNotice,
  ) {
    if (initial) this.set(initial);
  }

  /**
   * True until the notice has been shown on this device (or the app supplied an answer itself):
   * no ad may be requested and no ad SDK started meanwhile.
   */
  get pending(): boolean {
    return !!this.deferred && this.adapter?.promptsUser === true && !this.noticeShown && !this.explicit;
  }

  /** Read whether the notice was already shown on this device. Never rejects. */
  async load(): Promise<void> {
    if (!this.deferred || this.adapter?.promptsUser !== true) return;
    try {
      this.noticeShown = (await withTimeout(this.deferred.storage.get(this.deferred.storageKey), this.timeoutMs, 'consent.load')) === '1';
    } catch {
      /* unreadable: the notice waits for the first ad again */
    }
  }

  /** At app start: refresh consent, unless the notice is still waiting for the first ad. */
  startup(underAgeOfConsent: boolean): Promise<void> {
    return this.pending ? Promise.resolve() : this.gather(underAgeOfConsent);
  }

  /**
   * Show the notice now (the adapter's form / prompts) and remember that it was shown, whatever the
   * answer or failure. Concurrent callers share one notice. Never rejects.
   */
  ask(underAgeOfConsent: boolean): Promise<ConsentState> {
    if (!this.adapter) return Promise.resolve(this.get());
    this.asking ??= (async () => {
      await this.gather(underAgeOfConsent);
      this.noticeShown = true;
      if (this.deferred) {
        try {
          await withTimeout(this.deferred.storage.set(this.deferred.storageKey, '1'), this.timeoutMs, 'consent.save');
        } catch {
          /* not remembered: the notice may show again at the next start's first ad */
        }
      }
      return this.get();
    })().finally(() => { this.asking = null; });
    return this.asking;
  }

  get state(): ConsentState {
    return this.current;
  }

  get(): ConsentState {
    return { ...this.current };
  }

  set(state: ConsentState): void {
    this.current = { ...state };
    this.explicit = true;
  }

  /** Default state derived from policy, used until an adapter or the app supplies one. */
  applyPolicyDefault(consentRequired: boolean): void {
    if (this.explicit || this.adapter) return;
    this.current = { ...(consentRequired ? UNKNOWN : NOT_REQUIRED) };
  }

  async gather(underAgeOfConsent: boolean): Promise<void> {
    if (!this.adapter) return;
    try {
      this.set(await withTimeout(this.adapter.gather({ underAgeOfConsent }), this.timeoutMs, 'consent.gather'));
    } catch {
      this.current = { ...UNKNOWN };
    }
  }

  /** Never rejects. The user may spend a while on the form, so the timeout is generous. */
  async showPrivacyOptions(): Promise<'shown' | 'unsupported' | 'failed'> {
    if (!this.adapter?.showPrivacyOptions) return 'unsupported';
    try {
      this.set(await withTimeout(this.adapter.showPrivacyOptions(), this.timeoutMs * 6, 'consent.showPrivacyOptions'));
      return 'shown';
    } catch {
      return 'failed';
    }
  }
}
