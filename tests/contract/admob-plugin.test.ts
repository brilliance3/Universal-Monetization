import { describe, expect, it } from 'vitest';
import {
  AdMob,
  AdmobConsentStatus,
  AppOpenAdPluginEvents,
  InterstitialAdPluginEvents,
  RewardAdPluginEvents,
  RewardInterstitialAdPluginEvents,
  type AdMobPlugin,
} from '@capacitor-community/admob';
import { FORMAT_SPECS, type AdMobPluginLike, createAdMobConsentAdapter, createAdMobProvider } from '@brilliance/monetization-adapter-admob';

// Compile-time contract: the real plugin object can be passed where the adapter expects it.
const asLike = (p: AdMobPlugin): AdMobPluginLike => p;

describe('contract: @capacitor-community/admob v9', () => {
  it('the real plugin is accepted by the adapters', () => {
    expect(typeof asLike).toBe('function');
    expect(createAdMobProvider({ plugin: AdMob, platform: 'android' }).id).toBe('admob');
    expect(createAdMobConsentAdapter({ plugin: AdMob, platform: 'android' }).id).toBe('admob-ump');
  });

  it('event names match the plugin enums', () => {
    const map = [
      ['rewarded', RewardAdPluginEvents, ['Showed', 'Dismissed', 'FailedToShow', 'AdImpression', 'Rewarded']],
      ['interstitial', InterstitialAdPluginEvents, ['Showed', 'Dismissed', 'FailedToShow', 'AdImpression']],
      ['rewarded_interstitial', RewardInterstitialAdPluginEvents, ['Showed', 'Dismissed', 'FailedToShow', 'AdImpression', 'Rewarded']],
      ['app_open', AppOpenAdPluginEvents, ['Opened', 'Closed', 'FailedToShow', 'AdImpression']],
    ] as const;
    for (const [format, enumObj, keys] of map) {
      const e = FORMAT_SPECS[format].events;
      const ours = [e.showed, e.dismissed, e.failedToShow, e.impression, ...(e.rewarded ? [e.rewarded] : [])];
      expect(ours, format).toEqual(keys.map((k) => (enumObj as Record<string, string>)[k]));
    }
  });

  it('consent statuses match the plugin enum', () => {
    expect(Object.values(AdmobConsentStatus).sort()).toEqual(['NOT_REQUIRED', 'OBTAINED', 'REQUIRED', 'UNKNOWN']);
  });
});
