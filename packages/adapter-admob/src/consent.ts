import type { ConsentAdapter, ConsentGatherOptions, ConsentState } from '@brilliance/monetization-config-schema';
import type { AdMobConsentInfo, AdMobPlatform, AdMobPluginLike } from './plugin.js';

export interface AdMobConsentAdapterOptions {
  /** `AdMob` from `@capacitor-community/admob`. */
  plugin: AdMobPluginLike;
  platform: AdMobPlatform | 'web' | string;
  /**
   * Ask for App Tracking Transparency on iOS after the consent step, when it has not
   * been answered yet and ads may be requested. Default true. Needs
   * `NSUserTrackingUsageDescription` in Info.plist.
   */
  requestTrackingAuthorization?: boolean;
  /** Show the UMP form automatically when consent is required. Default true. */
  showFormIfRequired?: boolean;
  /**
   * Development only: force a geography for UMP testing (1 = EEA, 2 = not EEA, 3 = regulated
   * US state, 4 = other). Only honoured for the devices in `testDeviceIds`.
   */
  debugGeography?: number;
  testDeviceIds?: string[];
}

type AttStatus = NonNullable<ConsentState['attStatus']>;

const STATUS: Record<AdMobConsentInfo['status'], ConsentState['status']> = {
  OBTAINED: 'obtained',
  NOT_REQUIRED: 'not_required',
  REQUIRED: 'required',
  UNKNOWN: 'unknown',
};

const ATT: Record<string, AttStatus> = {
  authorized: 'authorized',
  denied: 'denied',
  restricted: 'restricted',
  notDetermined: 'not_determined',
};

/**
 * Consent adapter backed by Google's User Messaging Platform (through the AdMob
 * Capacitor plugin) and, on iOS, App Tracking Transparency. UMP decides whether a
 * form is needed for the user's region; the GMA SDK then honours the stored TCF/GPP
 * signals itself. ATT is tracked separately and never treated as ad consent.
 */
export function createAdMobConsentAdapter(options: AdMobConsentAdapterOptions): ConsentAdapter {
  const plugin = options.plugin;
  const ios = options.platform === 'ios';
  const native = ios || options.platform === 'android';
  let underAge = false;

  async function attStatus(): Promise<AttStatus> {
    if (!ios) return 'not_applicable';
    const { status } = await plugin.trackingAuthorizationStatus();
    return ATT[status] ?? 'not_determined';
  }

  async function toState(info: AdMobConsentInfo): Promise<ConsentState> {
    return {
      status: STATUS[info.status] ?? 'unknown',
      canRequestAds: info.canRequestAds === true,
      // UMP's canRequestAds already reflects the user's choice; the GMA SDK applies the
      // stored TCF purposes (e.g. limited ads) on top of it.
      personalizedAdsAllowed: info.canRequestAds === true,
      attStatus: await attStatus(),
      privacyOptionsRequired: info.privacyOptionsRequirementStatus === 'REQUIRED',
    };
  }

  function requestInfo(): Promise<AdMobConsentInfo> {
    return plugin.requestConsentInfo({
      tagForUnderAgeOfConsent: underAge,
      ...(options.debugGeography !== undefined ? { debugGeography: options.debugGeography } : {}),
      ...(options.testDeviceIds?.length ? { testDeviceIdentifiers: options.testDeviceIds } : {}),
    });
  }

  const adapter: ConsentAdapter = {
    id: 'admob-ump',
    // The UMP form and the ATT prompt are shown only by the native plugin.
    promptsUser: native,
    async gather(gatherOptions?: ConsentGatherOptions): Promise<ConsentState> {
      if (!native) {
        // No UMP on the web build of the plugin: report unknown so the policy blocks
        // third-party ads where consent is required.
        return { status: 'unknown', canRequestAds: false, personalizedAdsAllowed: false, attStatus: 'not_applicable' };
      }
      underAge = gatherOptions?.underAgeOfConsent === true;
      let info = await requestInfo();
      if (info.status === 'REQUIRED' && info.isConsentFormAvailable && options.showFormIfRequired !== false) {
        info = await plugin.showConsentForm();
      }
      if (ios && options.requestTrackingAuthorization !== false && info.canRequestAds && !underAge) {
        const { status } = await plugin.trackingAuthorizationStatus();
        if (status === 'notDetermined') await plugin.requestTrackingAuthorization();
      }
      return toState(info);
    },
  };

  if (native) {
    adapter.showPrivacyOptions = async (): Promise<ConsentState> => {
      await plugin.showPrivacyOptionsForm();
      return toState(await requestInfo());
    };
  }
  return adapter;
}
