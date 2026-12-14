import { getPreset, type MonetizationConfig, type PresetId } from '@brilliance/monetization-config-schema';
import type { PolicyInput } from '@brilliance/monetization-policy-engine';

/** A PolicyInput where every check passes for a rewarded ad on the home screen. */
export function passingInput(overrides: Partial<PolicyInput> = {}, preset: PresetId = 'casual-game'): PolicyInput {
  const config: MonetizationConfig = getPreset(preset);
  config.formats.interstitial = true;
  return {
    format: 'rewarded',
    context: 'home',
    config,
    killSwitch: false,
    runtimeEnabled: true,
    consent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: true },
    age: 'adult',
    entitlements: { adsRemoved: false, products: [], source: 'default' },
    newUser: { ok: true },
    frequency: { ok: true },
    adShowing: false,
    online: true,
    provider: { available: true, suspended: false, supports: true, ready: true },
    testMode: true,
    ...overrides,
  };
}
