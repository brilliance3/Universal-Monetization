# @brilliance/monetization-adapter-adsense

Web ads for HTML5 games: a Universal Monetization provider for the Google AdSense **H5 Games Ads
(Ad Placement API)** — `rewarded` and `interstitial`, each one policy-approved `adBreak()`.

```ts
import { createMonetization } from '@brilliance/monetization';
import { createAdSenseH5Provider } from '@brilliance/monetization-adapter-adsense';

export const monetization = createMonetization({
  appId: 'example-web-game',
  preset: 'casual-game',
  provider: createAdSenseH5Provider({ client: 'ca-pub-0000000000000000' }), // public publisher id
  // testMode defaults to true → data-adbreak-test="on" (test ads only)
});
```

| Topic | Behaviour |
| --- | --- |
| Loading | `adsbygoogle.js` is added only when the core initialises the provider, i.e. after consent. Not before. |
| Test mode | `data-adbreak-test="on"` on the script tag whenever `testMode` is true. |
| Personalisation | `adsbygoogle.requestNonPersonalizedAds = 1` unless the policy allows personalised ads. |
| Children | Requests with child-directed treatment are refused (`unsupported`): this API has no documented child-directed flag, so the adapter does not guess. The policy already blocks third-party ads for child audiences. |
| Rewarded | `type: 'reward'`; the user already chose to watch, so `beforeReward` calls `showAdFn()` at once. `adViewed` → reward, `adDismissed` → no reward. |
| Interstitial | `type: 'next'` by default (`interstitialType`). The policy decides *when*; the API may still decline (`frequencyCapped`, `notReady` → `no_fill`). |
| Failures | `error`/`invalid` → `failed`; no `adBreakDone` within `maxShowMs` (110 s) → `failed`. `show()` never rejects. |
| Consent (CMP) | Web consent (Google-certified CMP / TCF) is not part of this adapter. Pass the CMP result to `setConsent()`. |

Calling `adBreak()` or `adsbygoogle.push()` anywhere else in app code is flagged by `bum audit` (UM001).

## Status

- ✅ Unit tests and the shared provider contract kit against a fake Ad Placement runtime.
- 🟡 The callback names, `breakStatus` values and script attributes follow Google's documentation as
  recalled; they were **not** run against Google's script or an AdSense account. Check in a browser with
  `data-adbreak-test="on"` before relying on it.
- Google Publisher Tag (GPT) slots: see `@brilliance/monetization-adapter-gpt`.

MIT licence. No runtime dependencies.
