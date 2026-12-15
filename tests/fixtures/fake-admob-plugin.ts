import type { AdMobBannerOptions, AdMobConsentInfo, AdMobFormat, AdMobLoadOptions, AdMobPluginLike } from '@brilliance/monetization-adapter-admob';
import { BANNER_EVENTS, FORMAT_SPECS } from '@brilliance/monetization-adapter-admob';

export type LoadOutcome = 'ok' | 'no_fill' | 'error' | 'hang';
export type ShowOutcome = 'complete' | 'early_close' | 'fail_to_show' | 'reject' | 'hang';

type Listener = (data: unknown) => void;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * In-memory stand-in for `@capacitor-community/admob` v9 that reproduces the native
 * promise/event ordering the adapter relies on (verified against the plugin source):
 * - rewarded `show*` resolves when the reward is earned, before the ad is dismissed,
 *   and rejects with code REWARDED_AD_CANCELLED when the user closes it early;
 * - interstitial / app open `show*` resolve right after presentation;
 * - completion is only known from the Dismissed event.
 * It never touches the network.
 */
export class FakeAdMobPlugin implements AdMobPluginLike {
  load: Partial<Record<AdMobFormat, LoadOutcome>> = {};
  showOutcome: Partial<Record<AdMobFormat, ShowOutcome>> = {};
  /** Emit the impression event (Android only emits it when paid-event data exists). */
  emitImpression = true;
  /** Deliver the reward callback after dismissal (seen on some SDK versions). */
  rewardAfterDismiss = false;
  /** Re-emit lifecycle callbacks after the first dismissal (buggy SDK/bridge). */
  duplicateCallbacks = false;
  /** Banner load result, reported by event after `showBanner` resolves (as on Android). */
  bannerOutcome: 'ok' | 'no_fill' | 'error' | 'reject' | 'hang' = 'ok';
  bannerVisible = false;
  revenue = { valueMicros: 12_000, currencyCode: 'USD', precision: 1 };
  readonly calls: { method: string; args: unknown }[] = [];
  readonly listeners = new Map<string, Set<Listener>>();
  private prepared = new Map<AdMobFormat, string>();

  consentInfo: AdMobConsentInfo = { status: 'NOT_REQUIRED', isConsentFormAvailable: false, canRequestAds: true, privacyOptionsRequirementStatus: 'NOT_REQUIRED' };
  consentAfterForm: AdMobConsentInfo = { status: 'OBTAINED', isConsentFormAvailable: true, canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' };
  att: 'authorized' | 'denied' | 'notDetermined' | 'restricted' = 'notDetermined';
  attAnswer: 'authorized' | 'denied' = 'denied';

  private log(method: string, args?: unknown) { this.calls.push({ method, args }); }
  callsTo(method: string) { return this.calls.filter((c) => c.method === method); }
  listenerCount() { let n = 0; for (const s of this.listeners.values()) n += s.size; return n; }

  emit(event: string, data?: unknown) { for (const l of [...(this.listeners.get(event) ?? [])]) l(data); }

  async initialize(options?: unknown) { this.log('initialize', options); }

  private async prepare(format: AdMobFormat, method: string, options: AdMobLoadOptions | { adId: string }) {
    this.log(method, options);
    await tick();
    const outcome = this.load[format] ?? 'ok';
    if (outcome === 'hang') return new Promise<never>(() => undefined);
    if (outcome === 'no_fill') throw Object.assign(new Error('No fill.'), { code: '3' });
    if (outcome === 'error') throw Object.assign(new Error('Network error'), { code: '2' });
    this.prepared.set(format, options.adId);
    return { adUnitId: options.adId };
  }

  private async present(format: AdMobFormat, method: string, options?: { adId?: string }) {
    this.log(method, options);
    const spec = FORMAT_SPECS[format];
    const e = spec.events;
    if (!this.prepared.has(format)) throw Object.assign(new Error('Ad not loaded'), { code: 'AD_NOT_LOADED' });
    this.prepared.delete(format);
    const outcome = this.showOutcome[format] ?? 'complete';
    await tick();
    if (outcome === 'hang') return new Promise<never>(() => undefined);
    if (outcome === 'reject') throw new Error('Activity not available');
    if (outcome === 'fail_to_show') {
      this.emit(e.failedToShow, { code: 1, message: 'Ad failed to show' });
      throw Object.assign(new Error('Ad failed to show'), { code: '1' });
    }
    this.emit(e.showed);
    if (this.emitImpression) this.emit(e.impression, { adUnitId: options?.adId ?? '', ...this.revenue });
    if (outcome === 'early_close') {
      setTimeout(() => this.emit(e.dismissed), 0);
      throw Object.assign(new Error('Rewarded ad cancelled'), { code: 'REWARDED_AD_CANCELLED' });
    }
    const item = { type: 'coins', amount: 10 };
    setTimeout(() => {
      this.emit(e.dismissed);
      if (spec.rewardBased && this.rewardAfterDismiss && e.rewarded) setTimeout(() => this.emit(e.rewarded!, item), 5);
      if (this.duplicateCallbacks) {
        this.emit(e.dismissed);
        if (e.rewarded) this.emit(e.rewarded, item);
        this.emit(e.failedToShow, { code: 0, message: 'late duplicate' });
      }
    }, 5);
    if (spec.rewardBased) {
      if (this.rewardAfterDismiss) return new Promise<never>(() => undefined);
      if (e.rewarded) this.emit(e.rewarded, item);
      return item;
    }
    return undefined;
  }

  prepareRewardVideoAd(o: AdMobLoadOptions) { return this.prepare('rewarded', 'prepareRewardVideoAd', o); }
  showRewardVideoAd(o?: { adId?: string }) { return this.present('rewarded', 'showRewardVideoAd', o) as Promise<{ type: string; amount: number }>; }
  prepareInterstitial(o: AdMobLoadOptions) { return this.prepare('interstitial', 'prepareInterstitial', o); }
  showInterstitial(o?: { adId?: string }) { return this.present('interstitial', 'showInterstitial', o) as Promise<void>; }
  prepareRewardInterstitialAd(o: AdMobLoadOptions) { return this.prepare('rewarded_interstitial', 'prepareRewardInterstitialAd', o); }
  showRewardInterstitialAd(o?: { adId?: string }) { return this.present('rewarded_interstitial', 'showRewardInterstitialAd', o) as Promise<{ type: string; amount: number }>; }
  loadAppOpen(o: { adId: string }) { return this.prepare('app_open', 'loadAppOpen', o); }
  showAppOpen(o?: { adId?: string }) { return this.present('app_open', 'showAppOpen', o) as Promise<void>; }

  async showBanner(o: AdMobBannerOptions) {
    this.log('showBanner', o);
    if (this.bannerOutcome === 'reject') throw new Error('Activity unavailable');
    this.bannerVisible = true;
    const outcome = this.bannerOutcome;
    setTimeout(() => {
      if (outcome === 'ok') this.emit(BANNER_EVENTS.loaded);
      else if (outcome === 'no_fill') this.emit(BANNER_EVENTS.failedToLoad, { code: 3, message: 'No fill.' });
      else if (outcome === 'error') this.emit(BANNER_EVENTS.failedToLoad, { code: 0, message: 'Internal error' });
    }, 1);
  }

  async removeBanner() { this.log('removeBanner'); this.bannerVisible = false; }

  async addListener(eventName: string, listenerFunc: (data: unknown) => void) {
    const set = this.listeners.get(eventName) ?? new Set<Listener>();
    set.add(listenerFunc);
    this.listeners.set(eventName, set);
    return { remove: async () => { set.delete(listenerFunc); } };
  }

  async requestConsentInfo(options?: unknown) { this.log('requestConsentInfo', options); return { ...this.consentInfo }; }
  async showConsentForm() { this.log('showConsentForm'); this.consentInfo = { ...this.consentAfterForm }; return { ...this.consentInfo }; }
  async showPrivacyOptionsForm() { this.log('showPrivacyOptionsForm'); }
  async trackingAuthorizationStatus() { return { status: this.att }; }
  async requestTrackingAuthorization() { this.log('requestTrackingAuthorization'); this.att = this.attAnswer; }
}
