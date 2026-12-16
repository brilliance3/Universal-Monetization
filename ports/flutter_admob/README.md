# brilliance_monetization_admob (Flutter)

Status: 🟡 **code and automated tests only.** This package has not run in a Flutter app, on a device or
with an AdMob account, and it is not published (`publish_to: none`). The checks in
[`docs/verification-checklist.md`](../../docs/verification-checklist.md) must pass on real devices before it
counts as done.

An AdMob provider and a UMP consent adapter for the Dart session port
([`../dart`](../dart)), built on [`google_mobile_ads`](https://pub.dev/packages/google_mobile_ads) 9.x.
Every ad request goes through the policy engine in `Monetization`. Apps never call the provider or
`google_mobile_ads` directly.

| Part | What it does |
| --- | --- |
| `AdMobProvider` | `MonetizationProvider` for **rewarded** and **interstitial** ads on Android and iOS. Test mode always uses Google's demo ad units. Ads are non-personalised unless the policy allows personalisation. A non-personalised ad may serve a personalised request, never the reverse. Every load has a timeout (an ad that arrives late is released). No fill is reported as `no_fill`. Rewards are settled with a short grace period after dismissal. |
| `UmpConsentAdapter` | `ConsentAdapter` using Google's UMP SDK. It refreshes consent info and shows the form when required. On iOS it then asks for App Tracking Transparency (through a callback the app supplies), but only once ads may be requested and the user is not under the age of consent. `showPrivacyOptions()` opens the privacy options form. On web and desktop, consent is `unknown`, so no third-party ads are requested. |
| `GoogleMobileAdsBackend` | The only file that imports `google_mobile_ads`. Tests use a fake backend instead, so they make no ad requests. |

Not included: banners, app open and native ads, server-side reward verification, paid-event revenue,
remote config, Unity.

## Use

```dart
import 'package:brilliance_monetization_admob/brilliance_monetization_admob.dart';
import 'package:brilliance_monetization_policy/session.dart';
import 'package:flutter/foundation.dart';

final platform = defaultTargetPlatform.name.toLowerCase(); // 'android' | 'ios'
final backend = GoogleMobileAdsBackend(platform: platform);

final monetization = Monetization(
  appId: 'my-game',
  config: SessionConfig.fromJson(presetJson), // e.g. presets/casual-game.json
  provider: AdMobProvider(
    backend: backend,
    platform: platform,
    // Production only (testMode: false). In test mode the demo units are used whatever is set here.
    adUnits: const {'rewarded': '<your rewarded unit>', 'interstitial': '<your interstitial unit>'},
  ),
  consent: UmpConsentAdapter(
    backend: backend,
    platform: platform,
    tracking: TrackingAuthorization(
      status: () async => '...', // from app_tracking_transparency: not_determined | authorized | denied | restricted
      request: () async => '...',
    ),
  ),
  age: 'adult', // from your own age screen; 'child' turns all third-party ads off
  testMode: true,
);

await monetization.initialize();
monetization.setContext('game_completed');
await monetization.preload('interstitial'); // policy-gated: no load before consent, in unsafe contexts or for children
final r = await monetization.show('interstitial');
```

Preload through `monetization.preload(...)`, never `provider.preload(...)`: only the session checks
consent, age, context and entitlements before the SDK is touched.

## Native setup (per app)

- **Android** `AndroidManifest.xml`: add the `com.google.android.gms.ads.APPLICATION_ID` meta-data. Use
  Google's sample app id `ca-app-pub-3940256099942544~3347511713` while testing.
- **iOS** `Info.plist`: add `GADApplicationIdentifier` (sample: `ca-app-pub-3940256099942544~1458002511`),
  `NSUserTrackingUsageDescription` and the `SKAdNetworkItems` listed in Google's documentation.
- Configure the GDPR and US-state messages in the AdMob console (Privacy & messaging). Without a published
  message, UMP reports no form.

Never put production app or ad unit ids in the repository or in test runs.

## Check

```sh
cd ports/flutter_admob
flutter pub get
flutter analyze --fatal-infos
flutter test   # fake backend only: no network, no ads
```
