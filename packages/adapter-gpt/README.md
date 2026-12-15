# @brilliance/monetization-adapter-gpt

Web ads through **Google Publisher Tag (Google Ad Manager)** as a Universal Monetization provider:
`rewarded`, an opt-in `interstitial` (game manual interstitial) and `banner`. Every ad is requested only after
the policy engine allowed it.

```ts
import { createMonetization } from '@brilliance/monetization';
import { createGptProvider } from '@brilliance/monetization-adapter-gpt';

export const monetization = createMonetization({
  appId: 'example-web-game',
  preset: 'casual-game',
  provider: createGptProvider({
    // Test mode (the default) requests only these. Use test units from your own network.
    testAdUnits: { rewarded: '/1234567/test/rewarded', banner: '/1234567/test/banner' },
    // Production units (public ad unit paths), by placement id or format. Ignored in test mode.
    adUnits: { rewarded: '/1234567/game/rewarded', banner: '/1234567/game/banner' },
    banner: { divId: 'ad-banner', sizes: [[320, 50]] }, // a container your layout reserves
  }),
});
```

| Topic | Behaviour |
| --- | --- |
| Loading | `gpt.js` is added only when the core initialises the provider, i.e. after consent. |
| Test mode | GPT has no test flag. In test mode only `testAdUnits` are requested; a format without a test unit is `unsupported`, so a production unit is never requested from a development build. |
| Privacy | `setPrivacySettings({ nonPersonalizedAds, childDirectedTreatment, underAgeOfConsent })` from the policy's request options at start-up and before every ad. |
| Rewarded | `defineOutOfPageSlot(unit, REWARDED)`. The user already chose to watch, so `makeRewardedVisible()` is called on `rewardedSlotReady`. `rewardedSlotGranted` → reward; `rewardedSlotClosed` ends it (`completed` or `dismissed`). `slotRenderEnded` with `isEmpty` → `no_fill`. A slot GPT refuses for this page or device (`null`) → `unsupported`. Each slot is destroyed afterwards. |
| Interstitial | Only with `gameManualInterstitial: true` — a limited-access Ad Manager format the game triggers itself, so the policy decides *when*. GPT's regular web interstitial is shown by GPT on navigation and cannot be gated by the policy engine, so it is not used. |
| Banner | `defineSlot(unit, sizes, divId)` + `display()`. Resolves on `slotRenderEnded` (`isEmpty` → `no_fill`, slot removed). `hide('banner')` / `destroy()` call `destroySlots`. The core takes the banner down whenever the policy stops allowing it. Refresh is not used. |
| Failures | Blocked script or no command-queue run within `readyTimeoutMs` (10 s) → `initialize()` rejects (the core records the provider as failed). No end of an ad within `maxShowMs` (110 s) → `failed`. `show()` never rejects. |
| Consent (CMP) | Web consent (Google-certified CMP / TCF) is not part of this adapter. Pass the CMP result to `setConsent()`. |

Calling `googletag.display()` or `googletag.defineOutOfPageSlot()` anywhere else in app code is flagged by
`bum audit` (UM001).

## Status

- ✅ Unit tests and the shared provider contract kit against a fake `googletag` that follows GPT's command
  queue and event order; a compile-time contract test against `@types/google-publisher-tag`.
- 🟡 Not run against Google's `gpt.js` or a real Ad Manager network. Game manual interstitials need Google
  to enable the format for the network. Check every format in a browser with test units before release.

MIT licence. No runtime dependencies.
