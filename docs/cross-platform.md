# Cross-platform support

The policy, frequency, context, reward and house-ad engines are plain TypeScript with no React, DOM, Node,
Capacitor or Firebase dependency. That is what lets them run anywhere JavaScript runs, and what makes a
port to another language checkable.

| Platform | Status | How |
| --- | --- | --- |
| Web (React / plain JS) | ✅ | `@brilliance/monetization` + `-react`; web ads via `-adapter-adsense` or `-adapter-gpt` (🟡 neither run against Google's scripts) |
| Capacitor (iOS/Android) | ✅ code, ⬜ devices | `-adapter-admob`, `-adapter-firebase`, `-adapter-revenuecat`; not verified on real devices or accounts |
| React Native | 🟡 documented, not tested | Same core + React packages; you supply storage, app-state, connectivity and an ad provider (below) |
| Flutter (Dart) | 🟡 policy engine + frequency controller + core ad flow + AI usage tiers | `ports/dart` (pure Dart): passes all 239 policy vectors, 17 frequency scenarios, 27 session scenarios and 22 AI usage scenarios in CI. `ports/flutter_admob`: AdMob rewarded/interstitial provider + UMP/ATT consent adapter on `google_mobile_ads` 🟡 (fake-backend tests in CI; not run in a Flutter app or on a device, not published) |
| Unity (C#) | 🟡 policy engine + frequency controller + core ad flow + AI usage tiers | `ports/dotnet` (`netstandard2.1`, C# 9, Unity 2021.2+): passes all 239 policy vectors, 17 frequency scenarios, 27 session scenarios and 22 AI usage scenarios in CI. No Unity ad SDK provider ⬜; not run inside the Unity editor |

## Conformance vectors (for ports)

`schemas/conformance/policy-vectors.json` holds 239 policy decisions generated from the TypeScript engine:
the full context × format matrix, every preset, every policy step and every decision code the engine returns, privacy/age/consent/ATT
combinations, purchases, and the ordering of checks when several fail at once.

```text
for each vector:
  decision = evaluatePolicy(configs[vector.config] + vector.input)
  assert decision (without reason) == vector.expected
```

- `input.provider` absent means steps 1–6 only (the pre-check `canShow` uses).
- `reason` is human-readable and not compared; everything else is.
- The file's shape is `schemas/conformance/policy-vectors.schema.json`; configs follow `monetization.schema.json`
  and decisions follow `policy.schema.json`.
- `pnpm conformance:sync` rewrites the file after an intended engine change. The contract test
  (`tests/contract/conformance.test.ts`) fails when the file and the engine disagree, so a behaviour change is
  always visible in review, and a port can pin the file version it passes.

Frequency limits are inputs here (`frequency`, `newUser`): a port must also reproduce the frequency
controller's rules (`docs/advertising-policy.md`). Those are pinned by
`schemas/conformance/frequency-vectors.json`: 17 step-based scenarios (impressions, sessions, usage,
restarts on the same storage, clock jumps backwards and forwards, pruning) that start a fresh device at
`startMs` and assert every `check` / `checkNewUser` result (`reason` not compared). Shape:
`frequency-vectors.schema.json`. Both ports implement the frequency controller and pass every scenario.

The core ad flow is pinned by `schemas/conformance/session-vectors.json` (format version 2): 27 scenarios
(208 steps) run through the TypeScript core with the Mock Provider (initialisation, consent arriving or
withdrawn, children, ad removal, offline, provider not ready / unsupported / failing to start, circuit
breaker, rewarded and interstitial results, usage credited per observation, and `preload`, which loads
nothing that consent, age, context or entitlements would block). Each observing step records the decision code, show status,
reward outcome or the provider calls made since the last `calls` step, including the privacy flags sent
with them. Shape: `session-vectors.schema.json`. The contract test also asserts that no scenario calls the
provider before consent, for a child or while ads are off.

The AI usage engine (tiers, quotas, rewarded top-ups, purchased credits) is pinned by
`schemas/conformance/usage-vectors.json`: 22 scenarios that thread one usage state through the pure
functions (`resolveAiTier`, `evaluateAiUsage`, `consumeAiUsage`, `grantAiUnits`), recording each decision,
grant outcome and the full state after every change. They cover consent, disabled AI, daily and monthly
quotas, tier resolution (including unlimited tiers), top-ups (once per reference, daily cap, bonus ending
with the day, offered on the free tier only), purchased credits that never expire, spend order, overspend,
clock rollback, day-boundary offsets and the 200-reference cap. Shape: `usage-vectors.schema.json`.
The storage-backed meter is ported too (Dart `AiUsageMeter`, C# `Usage.AiUsageMeter`): it stores the
reference's JSON, merges activity from before `load`, keeps fields a newer SDK wrote, starts fresh on
corrupt state, survives failing storage and accepts the server's copy. The runners check it against the
reference's own meter test cases. The core's `monetization.ai` wiring is TypeScript only: the meter is not
connected to the Dart/C# session, so the app calls `grant` after its server has verified a reward. The same functions are meant
to run on the app's server, which must enforce the quota whatever the client does.

## Ports

| Port | Location | Run | Status |
| --- | --- | --- | --- |
| Dart | `ports/dart` (`lib/policy.dart`, `lib/frequency.dart`, `lib/session.dart`, `lib/usage.dart`, no dependencies) | `dart run bin/conformance.dart` | ✅ 239/239 policy vectors · ✅ 17/17 frequency scenarios · ✅ 27/27 session scenarios · ✅ 22/22 AI usage scenarios · ✅ usage meter checks |
| C# | `ports/dotnet` (`Brilliance.Monetization.Policy`, netstandard2.1: `PolicyEngine`, `FrequencyController`, `Session.Monetization`, `Usage.UsageEngine`, `Usage.AiUsageMeter`) | `dotnet run --project Brilliance.Monetization.Policy.Conformance` | ✅ 239/239 policy vectors · ✅ 17/17 frequency scenarios · ✅ 27/27 session scenarios · ✅ 22/22 AI usage scenarios · ✅ usage meter checks |

Both are checked by the `ports` CI job and by a mutation check when they were written (a changed step,
request flag, limit comparison or clock-rollback rule makes the runner fail; for the AI usage engine: top-ups on
paid tiers, ignored consent, clock rollback, spend order, duplicate grants, the day-boundary offset, uncounted
overspend and the reference cap; for the meter: dropped early credits, early consent or unknown fields, old-day
usage merged into today, and a failed grant written to storage). The runners also check stored
state the vectors cannot show: state from a newer SDK keeps its version and unknown fields, corrupt data
starts fresh, and a failing storage never throws. The frequency controllers store the same JSON as the
TypeScript one; storage is the app's (Dart: async `FrequencyStorage`, e.g. SharedPreferences; C#:
synchronous `IFrequencyStorage`, e.g. PlayerPrefs). They are not published (pub.dev / NuGet / UPM) and take no part in the
TypeScript release.

The session ports take the provider and the consent adapter as interfaces (`MonetizationProvider` /
`ConsentAdapter` in Dart, `IMonetizationProvider` / `IConsentAdapter` in C#, Task-based).

`ports/flutter_admob` implements both for Flutter on top of `google_mobile_ads` (rewarded and interstitial,
UMP consent with the app's ATT prompt on iOS). Only `GoogleMobileAdsBackend` imports the plugin; the tests
run the provider and the consent adapter, alone and through `Monetization`, against a fake backend, so CI
makes no ad requests (CI job `flutter`). It has not run in a Flutter app or on a device. See its
[README](../ports/flutter_admob/README.md). A Unity package that wraps a real ad SDK still has to be written.

## React Native

Not tested in a React Native runtime. The packages use only standard JS, so the expected setup is:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { createMonetization } from '@brilliance/monetization';
import { createKeyValueStorage } from '@brilliance/monetization-adapter-storage';

export const monetization = createMonetization({
  appId: 'com.example.game',
  preset: 'casual-game',
  storage: createKeyValueStorage({
    get: (k) => AsyncStorage.getItem(k),
    set: (k, v) => AsyncStorage.setItem(k, v),
    remove: (k) => AsyncStorage.removeItem(k),
  }, 'bum:'),
  provider: myRnAdProvider, // an AdProvider wrapping e.g. react-native-google-mobile-ads; run the provider contract kit on it
  online: true,             // RN has no window online/offline events: drive it from NetInfo below
});

NetInfo.addEventListener((s) => monetization.setOnline(s.isConnected !== false));

let before = 'home';
AppState.addEventListener('change', (state) => {
  if (state === 'active') monetization.setContext(before);
  else { before = monetization.getContext(); monetization.setContext('background'); }
});
```

- `<MonetizationProvider>` and the hooks from `@brilliance/monetization-react` use no DOM APIs.
  `useCrossPromotion().onClick()` returns the URL: open it with `Linking.openURL`.
- No React Native ad provider ships in this repo. Write one against the `AdProvider` contract and run the
  provider contract kit (`tests/contract/provider-kit.ts`) on it. Calling the ad SDK anywhere else is flagged by
  `bum audit` (UM001).
