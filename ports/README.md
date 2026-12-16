# Ports

Ports of the Universal Monetization engines to other languages. The TypeScript packages are the
reference; a port is correct when it reproduces `schemas/conformance/*.json`.

| Port | What | Check |
| --- | --- | --- |
| [`dart/`](dart) | Policy engine, frequency controller and core ad flow (`Monetization`) in pure Dart (Flutter-ready, no dependencies) | `cd ports/dart && dart run bin/conformance.dart` |
| [`flutter_admob/`](flutter_admob) | AdMob rewarded/interstitial `MonetizationProvider` and UMP/ATT `ConsentAdapter` for the Dart session, on `google_mobile_ads` 🟡 | `cd ports/flutter_admob && flutter test` |
| [`dotnet/`](dotnet) | Policy engine, frequency controller and core ad flow (`Monetization`) in C# 9 / .NET Standard 2.1 (Unity 2021.2+) | `cd ports/dotnet && dotnet run --project Brilliance.Monetization.Policy.Conformance` |

Status: both pass all 239 policy vectors, all 17 frequency scenarios (40 checks), stored-state checks
and all 27 session scenarios (208 steps) (CI job `ports`). The frequency controllers store the same JSON
as the TypeScript one; the app supplies the storage. The session (`Monetization`) ports the core ad flow:
initialisation and consent gating, lazy provider start with retry, readiness, circuit breaker, showing,
impression counting, reward settlement and policy-gated `preload`, with a `MockProvider`. Not ported: remote config, config
validation and merging (pass a full config such as `presets/*.json`), banners, house ads, server-side
reward verification and persisted entitlements. [`flutter_admob/`](flutter_admob) is a Flutter AdMob provider and UMP consent adapter for the Dart session
(tested with a fake backend only, CI job `flutter`). There is no Unity ad SDK provider. Nothing here is
published or has run in a Flutter app, on a device or in the Unity editor.

Rules for a port:

- Same decision for every vector; `reason` text is free. Never edit the vectors to make a port pass —
  regenerate them only from the TypeScript engine (`pnpm conformance:sync`) after an intended change.
- Keep the safety floor (hard-blocked contexts, child and consent rules) compiled in, as in
  `packages/config-schema/src/safety.ts`.
- No I/O, clock or state in the policy engine; callers pass frequency and new-user results in.
- The frequency controller takes its clock and storage from the caller, never throws on storage errors,
  and keeps fields it does not know when it writes state back.
- The session never throws (except for a missing app id), times out every provider call, and starts no
  provider before consent allows it, for children, while ads are off or after ads were removed.
