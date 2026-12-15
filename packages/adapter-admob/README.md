# @brilliance/monetization-adapter-admob

Google AdMob provider and UMP + ATT consent adapter for Capacitor apps, built on
[`@capacitor-community/admob`](https://github.com/capacitor-community/admob) v9 (optional peer dependency;
you pass the plugin object in, so this package has no runtime dependencies).

The adapter never decides *whether* an ad is shown — every request goes through the
Universal Monetization policy engine first.

```ts
import { AdMob } from '@capacitor-community/admob';
import { Capacitor } from '@capacitor/core';
import { createMonetization } from '@brilliance/monetization';
import { createAdMobConsentAdapter, createAdMobProvider } from '@brilliance/monetization-adapter-admob';

const platform = Capacitor.getPlatform();
export const monetization = createMonetization({
  appId: 'com.example.game',
  preset: 'casual-game',
  provider: createAdMobProvider({ plugin: AdMob, platform }),
  consent: createAdMobConsentAdapter({ plugin: AdMob, platform }),
  // testMode defaults to true: Google demo ad units are used whatever you configure.
});
```

Put this in a file the audit treats as adapter wiring (e.g. `monetization.provider.ts`)
so app code only talks to the SDK (`bum audit` UM001).

## Behaviour

| Topic | Behaviour |
| --- | --- |
| Test mode | Always Google demo ad units (`ADMOB_TEST_AD_UNITS`) and `isTesting: true`; production unit ids are ignored. App open has no `isTesting` flag, so the demo unit is what keeps it safe. |
| Production units | `adUnits` option or `providerConfig.adUnits`, keyed by placement id (wins) or format. A format with no unit is reported as unsupported. Public ids only. |
| Formats | `rewarded`, `interstitial`, `rewarded_interstitial`, `app_open`, `banner`. Native: not supported. |
| Banner | `showBanner` with `ADMOB_TEST_BANNER_UNITS` in test mode, `ADAPTIVE_BANNER` at `BOTTOM_CENTER` by default (`banner: { position, size, margin }`). Resolves `completed` on `bannerAdLoaded`; on `bannerAdFailedToLoad`, a rejected call or `loadTimeoutMs` the view is removed and `no_fill`/`failed` is returned. `hide('banner')` and `destroy()` call `removeBanner()`. Refresh impressions are not counted toward frequency limits and banner revenue (`bannerAdPaid`) is not reported yet. |
| Personalisation | `npa: true` unless the policy's request options allow personalised ads. A preloaded personalised ad is discarded if consent is withdrawn before it is shown. |
| Completion | Taken from the SDK's *dismissed* event, not from the `show*()` promise. A rewarded ad closed early is `dismissed` with no reward. A late reward callback (up to `rewardGraceMs`, 500 ms) still counts. |
| Impressions | Counted on the *showed* or *impression* event (Android only emits the latter when paid-event data exists). Impression revenue (micros, currency, precision) is passed through when reported. |
| No fill | Reported as `no_fill`, not as a provider failure. |
| Timeouts | Load: `loadTimeoutMs` (15 s). Show: `maxShowMs` (110 s), below the core's own 120 s guard. |
| Load on demand | Rewarded ads only (user-initiated); forced formats must be preloaded. Disable with `loadOnDemand: false`. |
| SDK start | `initialize()` sets `initializeForTesting`, test devices (test mode only), and the child-directed / under-age tags from the policy's request options. The core defers it until consent allows ads. |
| Consent | UMP `requestConsentInfo` → consent form when required → on iOS, ATT prompt only if undetermined, ads may be requested and the user is not under the age of consent. `showPrivacyOptions()` opens the UMP privacy options form. On the web build consent is `unknown`. |

## Not verified here

Tested only with an in-memory fake of the plugin that reproduces its documented promise
and event order, plus a type check against the real v9 plugin. Real ad delivery, banner layout (safe-area insets, overlap with app controls), the UMP
form, ATT prompts and both native platforms need device testing (`bum test`) before
release. Whether calling `initialize()` again updates the child/under-age tags is not
verified: set the age signal before the SDK starts.
