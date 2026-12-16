import { AdMob } from '@capacitor-community/admob';
import { Capacitor } from '@capacitor/core';
import {
  adTestMode,
  createMockProvider,
  createMonetization,
  type ConsentAdapter,
  type MonetizationConfigInput,
  type MonetizationProvider,
} from '@brilliance/monetization';
import { createAdMobConsentAdapter, createAdMobProvider } from '@brilliance/monetization-adapter-admob';
import { createAdSenseH5Provider } from '@brilliance/monetization-adapter-adsense';
import { createTcfConsentAdapter } from '@brilliance/monetization-adapter-tcf';
import config from '../monetization.config.json';
import { selectAdStack } from './ad-stack';

/**
 * Adapter wiring — the only file that touches an ad SDK (`bum audit` UM001).
 * One build, three platforms: `selectAdStack` picks AdMob on Android/iOS and AdSense on the web
 * (mock ads when no AdSense client id is configured). Every request still goes through the same
 * policy engine and frequency limits. Test ads (Google demo ad units on AdMob, `data-adbreak-test="on"`
 * on AdSense) unless the build is a production build AND `VITE_LIVE_ADS=true` was set explicitly,
 * which only the store-release pipeline should do.
 */
export const adStack = selectAdStack({
  platform: Capacitor.getPlatform(),
  adsenseClient: import.meta.env.VITE_ADSENSE_CLIENT,
});

/** Assigned below; the TCF adapter forwards later CMP decisions (accept, reject, withdraw) to it. */
const ref: { current?: ReturnType<typeof createMonetization> } = {};

function adapters(): { provider: MonetizationProvider; consent?: ConsentAdapter } {
  switch (adStack.ads) {
    case 'admob': {
      const platform = adStack.platform!;
      return { provider: createAdMobProvider({ plugin: AdMob, platform }), consent: createAdMobConsentAdapter({ plugin: AdMob, platform }) };
    }
    case 'adsense':
      return {
        provider: createAdSenseH5Provider({ client: adStack.adsenseClient! }),
        consent: createTcfConsentAdapter({
          onChange: (state) => ref.current?.setConsent(state),
          // Google's CMP (Privacy & messaging) exposes its settings through googlefc when it is on the page.
          openPrivacyOptions: () => (globalThis as { googlefc?: { showRevocationMessage?: () => void } }).googlefc?.showRevocationMessage?.(),
        }),
      };
    default:
      return { provider: createMockProvider() };
  }
}

export const monetization = createMonetization({
  appId: 'example-capacitor-game',
  config: config as MonetizationConfigInput,
  ...adapters(),
  testMode: adTestMode({ isProductionBuild: import.meta.env.PROD, liveAdsEnabled: import.meta.env.VITE_LIVE_ADS === 'true' }),
  onAdStart: () => document.body.classList.add('ad-playing'), // mute audio, pause timers
  onAdEnd: () => document.body.classList.remove('ad-playing'),
});
ref.current = monetization;
