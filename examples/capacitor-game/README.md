# Capacitor example: Tap Rush on web, Android and iOS

The React example game, packaged with Capacitor. One build picks its ad network per platform:
AdMob in the apps and AdSense H5 Games Ads on the web, both through the same Universal
Monetization policy engine and frequency limits. **Test mode only:** Google demo ad units on
AdMob and `data-adbreak-test="on"` on AdSense. No production ad unit or account is involved.

| Where it runs | Ads | Consent |
| --- | --- | --- |
| Android / iOS | `@brilliance/monetization-adapter-admob` with Google demo units | Google UMP, then ATT on iOS |
| Browser, `VITE_ADSENSE_CLIENT` set | `@brilliance/monetization-adapter-adsense` (test ads) | The page's TCF v2.2 CMP via `@brilliance/monetization-adapter-tcf` |
| Browser, no client id (default) | Mock provider, no network | The app's demo dialog |

The choice is made by [`src/ad-stack.ts`](src/ad-stack.ts) (`selectAdStack`, a pure function with
unit tests in `tests/unit/example-ad-stack.test.ts`) from `Capacitor.getPlatform()` and the build
variable `VITE_ADSENSE_CLIENT`. A value that is not `ca-pub-` plus 16 digits falls back to mock ads
instead of sending requests under a wrong id. All ad wiring is in
[`src/monetization.provider.ts`](src/monetization.provider.ts); the rest of the app only reports its
state (`useAppContext`) and offers an opt-in rewarded button (`useRewardedAd`), so
`bum audit --strict` passes. The diagnostics panel shows which stack is active.

## Web with AdSense test ads

```bash
cp .env.example .env.local        # set VITE_ADSENSE_CLIENT=ca-pub-… (your public publisher id)
pnpm build && pnpm preview
```

- The page needs a TCF v2.2 CMP (for example Google's Privacy & messaging for your AdSense site).
  Without one, or before the user decides, consent stays `unknown`/`required`: `adsbygoogle.js` is not
  even loaded and the rewarded button is hidden.
- A later choice in the CMP (accept, reject, withdraw) reaches the SDK through the adapter's `onChange`.
- AdSense H5 Games Ads needs an approved AdSense account and site. Web rewarded inventory is smaller
  than in apps; when there is no ad the button simply stays hidden.

## Run on Android

Needs Node ≥ 24 for the Capacitor 9 CLI, JDK 21 and the Android SDK.

```bash
pnpm install && pnpm build                 # from the repository root
cd examples/capacitor-game
pnpm build && npx cap sync android
npx cap run android                         # or open android/ in Android Studio
```

The Android project is committed. `AndroidManifest.xml` holds the AdMob app id meta-data,
set in `res/values/strings.xml` to Google's sample app id for development.

## iOS

Not generated yet. Run `npx cap add ios` on a Mac. Then add to `Info.plist`:
- `GADApplicationIdentifier`: Google's sample app id for development
- `NSUserTrackingUsageDescription`: your ATT purpose text
- the `SKAdNetworkItems` list from the plugin README

## What has been verified

| Check | Status |
| --- | --- |
| Web build (`vite build`), type check, `bum audit --strict` | ✅ verified locally (also added to the CI `verify` job) |
| Android project generation (`cap add android`, plugin detected) | ✅ verified locally |
| Android Gradle build | ⬜ not run. There was no Android SDK in the development environment. The manual workflow `android-example.yml` has not been run yet. |
| Platform selection (`selectAdStack`) | ✅ unit tests |
| Browser, both web modes (Playwright, every Google request blocked) | ✅ verified locally: no id → mock, no Google request; id without CMP or before a decision → `adsbygoogle.js` not added; after CMP consent → added once with `data-adbreak-test="on"` and the client id; script unavailable → rewarded hidden (`PROVIDER_NOT_READY`), no error |
| AdSense with a real account, Google's script and a real CMP | ⬜ not verified (checklist WEB-AS-*, WEB-CMP-*) |
| Ads, UMP form and ATT on a device | ⬜ not verified. Run the checklist with `bum test --list`, record results with `bum test --record …`. |

Before any release: register your own AdMob app, create ad units, publish the UMP
messages in the AdMob console and complete `bum test` on real devices. All of these need
the account owner's approval and are out of scope for this example.
