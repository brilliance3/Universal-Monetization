import { HouseAdRotation, adTestMode, createMockProvider, createMonetization, createWebStorage, validateCatalog, type AdRequest, type HouseAdCatalog, type MockOutcome, type MonetizationConfigInput } from '@brilliance/monetization';
// Created with `bum init --preset casual-game`; validated at runtime (invalid → ads off, app unaffected).
import config from '../monetization.config.json';
import houseAds from '../house-ads.json';

/**
 * Mock-ad presenter: the mock provider asks the UI to render a fake full-screen ad and
 * waits for the player to finish or close it. No network request is ever made.
 */
type Pending = { request: AdRequest; resolve: (o: MockOutcome) => void };
let pending: Pending | null = null;
const listeners = new Set<() => void>();
export const mockAdOverlay = {
  get current() { return pending; },
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  finish(outcome: MockOutcome) { const p = pending; pending = null; listeners.forEach((l) => l()); p?.resolve(outcome); },
};

export const monetization = createMonetization({
  appId: 'example-react-game',
  config: config as MonetizationConfigInput,
  provider: createMockProvider({
    presenter: (request) => new Promise<MockOutcome>((resolve) => { pending = { request, resolve }; listeners.forEach((l) => l()); }),
  }),
  // Test ads unless this is a production build AND VITE_LIVE_ADS=true was set on purpose.
  testMode: adTestMode({ isProductionBuild: import.meta.env.PROD, liveAdsEnabled: import.meta.env.VITE_LIVE_ADS === 'true' }),
  onAdStart: () => document.body.classList.add('ad-playing'),   // e.g. mute audio, pause timers
  onAdEnd: () => document.body.classList.remove('ad-playing'),  // always called, even on failure
});

/** Own promotions (house ads). An invalid catalog simply shows nothing. */
const checked = validateCatalog(houseAds);
export const houseAdCatalog: HouseAdCatalog | null = checked.ok ? checked.catalog! : null;
export const houseAdRotation = new HouseAdRotation({ storage: createWebStorage(), storageKey: 'example-react-game:house-ads' });
void houseAdRotation.load();
