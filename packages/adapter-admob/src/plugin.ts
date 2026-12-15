import type { AdFormat } from '@brilliance/monetization-config-schema';

/**
 * The subset of `AdMobPlugin` from `@capacitor-community/admob` (v9) that this adapter
 * uses. The app passes the real plugin object (`import { AdMob } from
 * '@capacitor-community/admob'`), so this package has no runtime dependency on it.
 * A contract test checks that the real plugin type is assignable to this interface.
 */
export interface AdMobPluginLike {
  initialize(options?: {
    testingDevices?: string[];
    initializeForTesting?: boolean;
    tagForChildDirectedTreatment?: boolean;
    tagForUnderAgeOfConsent?: boolean;
  }): Promise<void>;

  prepareRewardVideoAd(options: AdMobLoadOptions): Promise<{ adUnitId: string }>;
  showRewardVideoAd(options?: { adId?: string }): Promise<{ type: string; amount: number }>;
  prepareInterstitial(options: AdMobLoadOptions): Promise<{ adUnitId: string }>;
  showInterstitial(options?: { adId?: string }): Promise<void>;
  prepareRewardInterstitialAd(options: AdMobLoadOptions): Promise<{ adUnitId: string }>;
  showRewardInterstitialAd(options?: { adId?: string }): Promise<{ type: string; amount: number }>;
  loadAppOpen(options: { adId: string }): Promise<{ adUnitId: string }>;
  showAppOpen(options?: { adId?: string }): Promise<void>;
  /** Resolves once the banner view is placed; the load result arrives as an event. */
  showBanner(options: AdMobBannerOptions): Promise<void>;
  removeBanner(): Promise<void>;

  // `any`: the plugin declares one overload per event with a specific payload type; the
  // adapter narrows payloads itself. Method syntax keeps the overloads assignable.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addListener(eventName: string, listenerFunc: (data: any) => void): Promise<{ remove: () => Promise<void> }>;

  requestConsentInfo(options?: {
    debugGeography?: number;
    testDeviceIdentifiers?: string[];
    tagForUnderAgeOfConsent?: boolean;
  }): Promise<AdMobConsentInfo>;
  showConsentForm(): Promise<AdMobConsentInfo>;
  showPrivacyOptionsForm(): Promise<void>;
  trackingAuthorizationStatus(): Promise<{ status: 'authorized' | 'denied' | 'notDetermined' | 'restricted' }>;
  requestTrackingAuthorization(): Promise<void>;
}

export interface AdMobLoadOptions {
  adId: string;
  isTesting?: boolean;
  /** Non-personalised ads. */
  npa?: boolean;
  immersiveMode?: boolean;
  /** Server-side verification options (rewarded formats only). */
  ssv?: { userId?: string; customData?: string };
}

/** Mirrors the plugin's `BannerAdSize` enum values. */
export type AdMobBannerSize = 'ADAPTIVE_BANNER' | 'BANNER' | 'FULL_BANNER' | 'LARGE_BANNER' | 'MEDIUM_RECTANGLE' | 'LEADERBOARD' | 'SMART_BANNER';
/** Mirrors the plugin's `BannerAdPosition` enum values. */
export type AdMobBannerPosition = 'TOP_CENTER' | 'CENTER' | 'BOTTOM_CENTER';

export interface AdMobBannerOptions {
  adId: string;
  isTesting?: boolean;
  npa?: boolean;
  adSize?: AdMobBannerSize;
  position?: AdMobBannerPosition;
  /** Margin in density-independent pixels from the anchored edge. */
  margin?: number;
}

export interface AdMobConsentInfo {
  status: 'NOT_REQUIRED' | 'OBTAINED' | 'REQUIRED' | 'UNKNOWN';
  isConsentFormAvailable?: boolean;
  canRequestAds: boolean;
  privacyOptionsRequirementStatus: 'NOT_REQUIRED' | 'REQUIRED' | 'UNKNOWN';
}

export interface AdMobRevenueData {
  adUnitId: string;
  valueMicros: number;
  currencyCode: string;
  /** 0 unknown · 1 estimated · 2 publisher provided · 3 precise */
  precision: number;
}

export type AdMobPlatform = 'android' | 'ios';

/** Full-screen formats this adapter serves (banner is handled separately; native is not supported). */
export type AdMobFormat = Extract<AdFormat, 'rewarded' | 'interstitial' | 'rewarded_interstitial' | 'app_open'>;

interface FormatSpec {
  load: 'prepareRewardVideoAd' | 'prepareInterstitial' | 'prepareRewardInterstitialAd' | 'loadAppOpen';
  show: 'showRewardVideoAd' | 'showInterstitial' | 'showRewardInterstitialAd' | 'showAppOpen';
  /** Ad request supports `isTesting` / `npa`. App open takes only `adId`. */
  requestOptions: boolean;
  /** The show() promise resolves with a reward item (and rejects when closed early). */
  rewardBased: boolean;
  events: { showed: string; dismissed: string; failedToShow: string; impression: string; rewarded?: string };
}

/** Event names mirror the plugin's enums (checked by the contract test). */
export const FORMAT_SPECS: Readonly<Record<AdMobFormat, FormatSpec>> = {
  rewarded: {
    load: 'prepareRewardVideoAd', show: 'showRewardVideoAd', requestOptions: true, rewardBased: true,
    events: { showed: 'onRewardedVideoAdShowed', dismissed: 'onRewardedVideoAdDismissed', failedToShow: 'onRewardedVideoAdFailedToShow', impression: 'onRewardedVideoAdImpression', rewarded: 'onRewardedVideoAdReward' },
  },
  interstitial: {
    load: 'prepareInterstitial', show: 'showInterstitial', requestOptions: true, rewardBased: false,
    events: { showed: 'interstitialAdShowed', dismissed: 'interstitialAdDismissed', failedToShow: 'interstitialAdFailedToShow', impression: 'interstitialAdImpression' },
  },
  rewarded_interstitial: {
    load: 'prepareRewardInterstitialAd', show: 'showRewardInterstitialAd', requestOptions: true, rewardBased: true,
    events: { showed: 'onRewardedInterstitialAdShowed', dismissed: 'onRewardedInterstitialAdDismissed', failedToShow: 'onRewardedInterstitialAdFailedToShow', impression: 'onRewardedInterstitialAdImpression', rewarded: 'onRewardedInterstitialAdReward' },
  },
  app_open: {
    load: 'loadAppOpen', show: 'showAppOpen', requestOptions: false, rewardBased: false,
    events: { showed: 'appOpenAdOpened', dismissed: 'appOpenAdClosed', failedToShow: 'appOpenAdFailedToShow', impression: 'appOpenAdImpression' },
  },
};

/**
 * Google's public demo ad units. They always return test ads and never generate
 * revenue or invalid traffic. Used for every request while `testMode` is on.
 */
export const ADMOB_TEST_AD_UNITS: Readonly<Record<AdMobPlatform, Readonly<Record<AdMobFormat, string>>>> = {
  android: {
    rewarded: 'ca-app-pub-3940256099942544/5224354917',
    interstitial: 'ca-app-pub-3940256099942544/1033173712',
    rewarded_interstitial: 'ca-app-pub-3940256099942544/5354046379',
    app_open: 'ca-app-pub-3940256099942544/9257395921',
  },
  ios: {
    rewarded: 'ca-app-pub-3940256099942544/1712485313',
    interstitial: 'ca-app-pub-3940256099942544/4411468910',
    rewarded_interstitial: 'ca-app-pub-3940256099942544/6978759866',
    app_open: 'ca-app-pub-3940256099942544/5575463023',
  },
};

/** Google's demo banner units (the same ones the plugin itself defaults to). */
export const ADMOB_TEST_BANNER_UNITS: Readonly<Record<AdMobPlatform, string>> = {
  android: 'ca-app-pub-3940256099942544/6300978111',
  ios: 'ca-app-pub-3940256099942544/2934735716',
};

/** Banner load results, from the plugin's `BannerAdPluginEvents` (checked by the contract test). */
export const BANNER_EVENTS = { loaded: 'bannerAdLoaded', failedToLoad: 'bannerAdFailedToLoad' } as const;

export const GOOGLE_TEST_PUBLISHER_ID = 'ca-app-pub-3940256099942544';

/** The plugin rejects early-closed rewarded ads with this code (Android and iOS). */
export const REWARD_CANCELLED_CODE = 'REWARDED_AD_CANCELLED';
