import { AdMob } from '@capacitor-community/admob';
import { Capacitor } from '@capacitor/core';
import { createMockProvider, createMonetization, type MonetizationConfigInput } from '@brilliance/monetization';
import { createAdMobConsentAdapter, createAdMobProvider } from '@brilliance/monetization-adapter-admob';
import config from '../monetization.config.json';

/**
 * Adapter wiring — the only file that touches the ad SDK (`bum audit` UM001).
 * - Android / iOS: AdMob through the policy engine, Google UMP consent, ATT on iOS.
 * - Web (vite dev/preview): the AdMob plugin has no web ads, so a mock provider is used
 *   and consent is asked by the app's own demo dialog.
 * Test mode is always on: Google demo ad units only, whatever is configured.
 */
const platform = Capacitor.getPlatform();
export const isNative = platform === 'android' || platform === 'ios';

export const monetization = createMonetization({
  appId: 'example-capacitor-game',
  config: config as MonetizationConfigInput,
  provider: isNative ? createAdMobProvider({ plugin: AdMob, platform }) : createMockProvider(),
  ...(isNative ? { consent: createAdMobConsentAdapter({ plugin: AdMob, platform }) } : {}),
  testMode: true,
  onAdStart: () => document.body.classList.add('ad-playing'), // mute audio, pause timers
  onAdEnd: () => document.body.classList.remove('ad-playing'),
});
