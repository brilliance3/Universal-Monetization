import type { ConsentAdapter, ConsentState } from '@brilliance/monetization-config-schema';
import { withTimeout } from './util.js';

const UNKNOWN: ConsentState = { status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false };
const NOT_REQUIRED: ConsentState = { status: 'not_required', canRequestAds: true, personalizedAdsAllowed: false };

/**
 * Current consent state. Without an adapter or an explicit state, it follows the policy's
 * `consentRequired`. Any failure leaves "unknown" — which never permits third-party ads.
 */
export class ConsentManager {
  private current: ConsentState = { ...UNKNOWN };
  private explicit = false;

  constructor(private readonly adapter: ConsentAdapter | undefined, private readonly timeoutMs: number, initial?: ConsentState) {
    if (initial) this.set(initial);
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
