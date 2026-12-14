# Capacitor example: Tap Rush with AdMob test ads

The React example game, packaged with Capacitor, with real AdMob and Google UMP wiring
through the Universal Monetization policy engine. **Test mode only:** every ad request
uses Google's demo ad units. No production ad unit or account is involved.

| Where it runs | Ads | Consent |
| --- | --- | --- |
| `pnpm dev` / `pnpm preview` (browser) | Mock provider (the AdMob plugin has no web ads) | The app's demo dialog |
| Android / iOS | `@brilliance/monetization-adapter-admob` with Google demo units | Google UMP, then ATT on iOS |

All ad wiring is in [`src/monetization.provider.ts`](src/monetization.provider.ts). The rest of
the app only reports its state (`useAppContext`) and offers an opt-in rewarded button
(`useRewardedAd`), so `bum audit --strict` passes.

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
| Ads, UMP form and ATT on a device | ⬜ not verified. Run the checklist with `bum test --list`, record results with `bum test --record …`. |

Before any release: register your own AdMob app, create ad units, publish the UMP
messages in the AdMob console and complete `bum test` on real devices. All of these need
the account owner's approval and are out of scope for this example.
