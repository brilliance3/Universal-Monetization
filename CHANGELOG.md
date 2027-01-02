# Changelog

이 프로젝트는 [Semantic Versioning](https://semver.org/)과 [Changesets](https://github.com/changesets/changesets)를 사용합니다.

## 0.11.1 — 2027-01-01

Packages: cli at 0.11.1; adapter-revenuecat and revenue-engine stay at 0.8.0, the rest at 0.7.0 (linked). Release commit `ea869c7`. Package changelogs have the details.

### Fixed
- `bum test` and `bum evidence` also find the AdSense or GPT tag when the site loads it from another HTML page or from its code, not only from `index.html`. Tests, fixtures and build output do not count. `bum detect` and `bum audit` are unchanged.

### BADS
- Tag `v0.11.1` on `ea869c7`. The BADS Orchestrator locks 0.11.1 (BO PR #45, merge `196f2eb`); its candidate check was `compatible` (68/68, present lock 0.11.0 also 68/68).

## 0.11.0 — 2027-01-01

Packages: cli at 0.11.0; adapter-revenuecat and revenue-engine stay at 0.8.0, the rest at 0.7.0 (linked). Release commit `d667b78`. Package changelogs have the details.

### Changed
- `bum test` and `bum evidence` evaluate the web when the project shows web ads (the AdSense or GPT tag in `index.html`, or the Brilliance AdSense/GPT adapters), not only when it sells on the web. A site with web ads and no RevenueCat Web Billing is checked on WEB-CMP-001..007 and no longer asked for WEB-IAP (also with `--platform web`); its entitlement section stays not-run. The consent checks always apply once the web is evaluated, and with neither web ads nor web purchases `--platform web` still asks for every web check. `bum detect` and `bum audit` are unchanged.

### BADS
- Tag `v0.11.0` on `d667b78`. The BADS Orchestrator locks 0.11.0 (BO PR #41, merge `ac72f6c`); its candidate check was `compatible` (65/65, present lock 0.10.0 also 65/65).

## 0.10.0 — 2026-12-31

Packages: cli at 0.10.0; adapter-revenuecat and revenue-engine stay at 0.8.0, the rest at 0.7.0 (linked). Release commit `0125db6`. Package changelogs have the details.

### Added
- Web consent checks: `bum test --record <id> --platform web` records WEB-CMP-001..007 against the real IAB TCF CMP (no ad request before the decision, accept, reject, partial consent, withdrawal, outside the EEA, real TCData matching the adapter). `bum evidence` counts them in the consent section; it passes only when all seven passed. The fake CMP of the automated tests never counts.

### BADS
- Tag `v0.10.0` on `0125db6`. The BADS Orchestrator locks 0.10.0 (BO PR #32, merge `b6fc78d`); its candidate check was `compatible` (60/60, present lock 0.9.0 also 60/60).

## 0.9.0 — 2026-12-31

Packages: cli at 0.9.0; adapter-revenuecat and revenue-engine stay at 0.8.0, the rest at 0.7.0 (linked). Release commit `46c088c`. Package changelogs have the details.

### Added
- Web purchase checks: `bum test --record <id> --platform web` records WEB-IAP-001 (web payment sheet) apart from WEB-IAP-002 (entitlement applied), plus WEB-IAP-003 (same entitlement in the mobile app) and WEB-IAP-004 (account switch). `bum evidence` counts them in the entitlement section; the web sheet alone never passes it. Web is evaluated only with `--platform web` or `@revenuecat/purchases-js`.

### Fixed
- The `docs/BADS_HANDOFF.md` contract test no longer fails the version PR: the block names the locked release, which may be older than the code.

### BADS
- Tag `v0.9.0` on `46c088c`. The BADS Orchestrator locks 0.9.0 (BO PR #24, merge `d68f9bb`); its candidate check was `compatible` (40/40, present lock 0.8.0 also 40/40).

## 0.8.0 — 2026-12-31

Packages: cli, adapter-revenuecat and revenue-engine at 0.8.0; the rest stay at 0.7.0 (linked). Release commit `d088e1f`. Package changelogs have the details.

### Added
- `createRevenueCatWebEntitlementSource` for the RevenueCat Web SDK (`@revenuecat/purchases-js`, optional peer), with the same entitlement mapping as iOS and Android.
- `bum report --iap-export`: IAP revenue from a saved `bum revenue-export` report. It adds the monthly net after refunds (store fee estimated), plus refunds, countries and months. No currency conversion; an empty export is unknown, never 0.
- Device check IAP-011 (store payment sheet), recorded apart from IAP-002 (entitlement applied).
- `docs/BADS_HANDOFF.md` with a machine-readable `bads-handoff` block for the BADS Orchestrator, checked by `tests/contract/bads-handoff.test.ts`.

### Fixed
- `bum economics --cost-report` reads real cost-optimizer reports (`cost.simulation`) and counts every AI cost line.

### BADS
- Tag `v0.8.0` on `d088e1f`. The BADS Orchestrator locks 0.8.0 (BO PR #9, merge `d57800c`); its candidate check was `compatible` (38/38 against the Orchestrator's current adapter).

## 0.7.0 — 2026-12-30

- BUM-01–06: `bum evidence` (+ `bads.report` envelope), `bum revenue-export`, `bum experiment`, `setAccount` for account switches, RevenueCat webhook handler, IAP-001–010 device checks, and consumer contract tests for the BADS Orchestrator. Tag `v0.7.0` (`ad896cb`). The Orchestrator locks this version (BO PR #2) and runs `audit` and `evidence` (BO PR #5).

## Unreleased — Phase 14 (lessons from six shipped apps)

### Changed
- The consent notice (Google UMP form, then Apple ATT) now waits for the first ad instead of the app start (`consentTiming: 'first_ad'`, the new default; `'app_start'` keeps the old behaviour). Until then no ad SDK starts and nothing is requested or preloaded; `check()` answers as if the user agreed so ad entry points stay visible; a rewarded ad the user taps shows after the notice; the first interstitial that is due is replaced by the notice once. Applies to consent adapters with `promptsUser: true` (the AdMob adapter on iOS/Android); web CMP readers are read at start as before. Source: docs/release-lessons.md #H, gravity_tetris #52.

### Added
- `checkRemoveAdsOffer()` in `adapter-revenuecat`: a development check that the store currently offers the remove-ads product, with the store-side causes to check when it does not (App Review 2.1/5.6). Docs: Remote Config and build switches that turn ads or purchases on and off are an App Review risk (5.6). Source: docs/release-lessons.md #I, #J, #O.
- Regression tests for thenable Capacitor plugin proxies (docs/release-lessons.md #G).
- `Monetization.isConsentPending()`, `Monetization.requestConsent()`, `ConsentAdapter.promptsUser`, device check DEV-012.

## Unreleased — Phase 13

### Added
- Dart (`AiUsageMeter` in `ports/dart/lib/usage.dart`) and C# (`Usage.AiUsageMeter`) ports of the storage-backed AI usage meter, using the reference's stored JSON and checked against the reference's own meter test cases. Not connected to the Dart/C# session; not run inside Flutter or the Unity editor; not published.

### Fixed
- The Dart usage-state parser accepted a state without `dataSharingConsent`, which the reference rejects.
- The "a failed grant is not persisted" test could not tell a write from no write; it now moves the clock first.

## Unreleased — Phase 12

### Added
- AI usage conformance vectors (`schemas/conformance/usage-vectors.json`, 22 scenarios generated from the usage-engine) and Dart (`ports/dart/lib/usage.dart`) and C# (`UsageEngine`) ports of its pure functions, passing every scenario. Not run inside Flutter or the Unity editor; not published.

## Unreleased — Phase 11 (AI apps and casual games)

### Added
- New package `@brilliance/monetization-usage-engine` and config section `ai`: AI usage tiers keyed by entitlement, daily and monthly quotas, rewarded top-ups (free tier only, only when the policy allows a rewarded ad, granted after server verification, capped per day), purchased credits that never expire, and a data-sharing consent gate. The core exposes it as `monetization.ai`. The `ai-service` preset turns it on (free: 20 a day / 300 a month; `ai_plus`: 300 / 5000; 3 units per ad, 3 ads a day).
- Entitlement expiry: `Entitlements.expirations` and `adsRemovedExpiresAt`, dropped only after expiry plus an offline grace period (default 3 days, `entitlementGraceMs`). `EntitlementSource.subscribe` delivers push updates; the RevenueCat source maps `expirationDate` and uses `addCustomerInfoUpdateListener` when the plugin has it.
- `computeUnitEconomics()` (revenue-engine): ARPU, AI cost per user, margin, AI cost share, per-tier margins and the free tier's worst-case AI cost. Recommendations only lower cost (bound or lower the free quota, run cost-optimizer, review a tier's price), never add ads. `parseAppPilotMetrics()` reads AppPilot `GET /admin/v1/metrics` output; `aiCostFromCostOptimizerSimulation()` sums the AI token lines of a cost-optimizer simulation for a named DAU.
- `bum economics` and report type `monetization-unit-economics`. Exit code 3 when users, revenue or AI cost cannot be established.
- `adTestMode({ isProductionBuild, liveAdsEnabled })`: live ads only for a production build with an explicit live-ads flag. Both examples use it (`VITE_LIVE_ADS`).
- `ageSignalFromRange()`: maps an age range (Apple Declared Age Range, Play Age Signals, a neutral age screen) to `AgeSignal`, conservatively.
- `bum audit` UM013 (purchase code without a restore call, App Store 3.1.1) and UM014 (AI usage enabled without data-sharing consent, App Store 5.1.2(i)).
- `docs/store-policies.md`: current App Store, Google Play, AdMob and child-protection rules mapped to the defaults, each marked by how it was verified.

### Not verified
- No real store purchase, RevenueCat listener, AppPilot instance or cost-optimizer run was exercised; inputs are tested against fixtures in the documented formats. Google Play and AdMob policy items were read from search summaries only.

## Unreleased — Phase 10

### Added
- `ports/flutter_admob` (Flutter, not published): `AdMobProvider` (rewarded and interstitial, on `google_mobile_ads` 9.x) and `UmpConsentAdapter` (UMP form, then the app's ATT prompt on iOS, privacy options) for the Dart session port. Tested with a fake backend only (CI job `flutter`); not run in a Flutter app, on a device or with an AdMob account.
- Dart `Monetization.preload` and C# `Preload`: the TypeScript core's policy-gated preload. Session vectors are now format version 2 (`preload` steps, 27 scenarios, 208 steps).

### Changed
- `examples/capacitor-game` picks its ad stack per platform from one build (`selectAdStack`): AdMob + UMP on Android/iOS, AdSense H5 + TCF CMP on the web when `VITE_ADSENSE_CLIENT` is set, mock ads otherwise. Verified in a browser with Google requests blocked; not run against a real AdSense account or CMP.

## Unreleased — Phase 9

### Added
- New package `@brilliance/monetization-adapter-tcf`: a `ConsentAdapter` for web pages with an IAB TCF v2.2 CMP (`__tcfapi`). Ads need purpose 1 consent, purposes 2, 7, 9 and 10 and Google (vendor 755) by consent or legitimate interest; personalised ads also need consent for purposes 3 and 4. Later decisions and withdrawals reach the SDK through `onChange`; optional `showPrivacyOptions`. Limited ads are not used. Tested against a fake CMP only.
- Message catalogs `i18n/catalogs/{en,ko}` (`monetization`, `monetizationPayment`) in the universal-i18n layout, and `unavailableMessageKey()`, `retryMinutes()`, `MESSAGE_NAMESPACES` in config-schema (re-exported by the core). Not reviewed by native speakers or lawyers.
- Session conformance vectors (`schemas/conformance/session-vectors.json`, 25 scenarios, 190 steps) generated from the core with the Mock Provider.
- Ports: the core ad flow (`Monetization`: initialisation, consent gating, lazy provider start and retry, readiness, circuit breaker, show results, impression counting, reward settlement) in Dart (`ports/dart/lib/session.dart`) and C# (`Session.cs`), passing every session scenario. Not run inside Flutter or the Unity editor; no real ad SDK provider; not published.

### Not implemented
- Flutter plugin / Unity package wrapping a real ad SDK; remote config, banners, house ads and SSV in the ports; a real CMP run.

## Unreleased — Phase 8

### Added
- Ports: the frequency controller in Dart (`ports/dart/lib/frequency.dart`) and C# (`FrequencyController` in `ports/dotnet`), passing all 17 frequency scenarios. Same stored JSON as the TypeScript controller; newer-version state and unknown fields are kept, corrupt data starts fresh, storage errors are ignored. Not run inside Flutter or the Unity editor; not published.

### Not implemented
- Core lifecycle, consent and ad providers in Dart/C#.

## Phase 7 (versioned 0.3.0, not published)

### Added
- Banners: `showBanner()` / `hideBanner()` / `isBannerVisible()` in the core and `show('banner')`. The SDK re-checks the policy on every context, config and state change and takes the banner down by itself (gameplay, payment, sign-in, multiplayer, consent withdrawn, ad removal, kill switch), then places it again when allowed while the app still wants it. Providers serve banners only if they implement the new optional `hide(format)` (`PERSISTENT_FORMATS`).
- AdMob adapter: banners (`showBanner` / `removeBanner`, Google demo banner units in test mode, adaptive bottom banner by default). React: `useBanner()`. Not verified on devices.
- New package `@brilliance/monetization-adapter-gpt`: Google Publisher Tag (Ad Manager) rewarded slots, opt-in game manual interstitials and banners. Test mode requests only app-supplied test ad units. Not run against gpt.js or an Ad Manager network.
- `bum migrate --apply`: marks every direct ad-SDK call with a `TODO(bum-migrate UM001)` comment (clean git tree only, idempotent); the plan now lists every call in a flagged file, not just the first.
- Frequency-controller conformance vectors (`schemas/conformance/frequency-vectors.json`).
- Ports: Dart (`ports/dart`) and C# / .NET Standard 2.1 (`ports/dotnet`) policy engines passing all 239 policy vectors; CI job `ports`. Policy engine only.
- `pnpm release:preflight` (read-only npm registry check), `docs/release.md`, `docs/verification-checklist.md`, `bum test` check DEV-011 (banner).

### Not implemented
- Frequency controller, core and providers in Dart/C#; Flutter and Unity packages; native ads; StoreKit / Play Billing without RevenueCat; web CMP.

## Phase 6 (versioned 0.2.0, not published)

### Added
- New package `@brilliance/monetization-house-ads`: house-ad catalog validation (`schemas/house-ad-catalog.schema.json`), eligibility (dates, locale, platform, context, child-safe), weighted selection that avoids repeating the last item, and a rolling 24-hour per-item cap that survives clock rollback. Re-exported by the core.
- React: `useCrossPromotion({ catalog })` — a house ad only when the policy allows `house_ad`, hidden for premium users if configured, child-safe items only for restricted audiences; `onClick()` records the click and returns the URL.
- New package `@brilliance/monetization-adapter-adsense`: web rewarded and interstitial ads through the AdSense H5 Games Ad Placement API. Test mode by default, script loaded only after consent, non-personalised requests unless allowed, child-directed requests refused. Not run against Google's script or an AdSense account.
- New package `@brilliance/monetization-adapter-revenuecat`: an `EntitlementSource` from RevenueCat (`@revenuecat/purchases-capacitor` v15) and `entitlementsFromCustomerInfo()`. Not verified with store purchases.
- Policy conformance vectors (`schemas/conformance/policy-vectors.json`, 239 vectors, `pnpm conformance:sync`) for ports to other languages; `docs/cross-platform.md` with React Native setup (not tested in React Native).
- `bum audit` / `bum detect`: AdSense and Google Publisher Tag scripts are detected; direct `adBreak(`, `adsbygoogle.push(` and `googletag.display(` calls are UM001.

### Security
- Reward transaction ids and AdMob SSV `verificationRef` no longer fall back to `Math.random()` (found by CodeQL, `js/insecure-randomness`). New `secureRandomId()` in config-schema uses Web Crypto only. Without Web Crypto the AdMob adapter sends no SSV reference, so the reward stays pending instead of relying on a guessable key, and transaction ids use a time-and-sequence id that is unique but not secret.

### Not implemented
- Flutter and Unity bindings, Google Publisher Tag slots, StoreKit / Play Billing without RevenueCat, frequency-controller conformance vectors.

## Phase 5 (unreleased)

### Added
- CLI: `bum update [--apply]` compares the project's SDK packages, config schema and Remote Config template with this CLI's release set (no registry query, no installs; `--apply` migrates the config file only). Report type `monetization-update`, finding ids `UPD-xxx`.
- config-schema: `migrateConfig()` and `CONFIG_MIGRATIONS` (versioning contract: additive within a major).
- Release tooling: `pnpm versions:sync` / `versions:check` (generated `SDK_VERSION` and `TOOL_VERSION`), `pnpm release:version`, `tools/scripts/check-pack.mjs` (`pnpm pack:check`), run in CI and before publishing.
- READMEs for the 11 packages that lacked one (found by the pack check).

### Changed
- Frequency state and reward ledger written by a newer SDK version are read and preserved instead of being discarded, so downgrading the SDK no longer resets limits or deletes pending verifications.
- `bum integrate` pins the SDK range from the release set instead of a hard-coded version.

## Phase 4 (unreleased)

### Added
- revenue-engine: parsers for AdMob API network reports, BigQuery `ad_impression` rows and normalised revenue files; `summarizeRevenue()` (by format, eCPM, 30-day estimate); `bigQueryAdRevenueSql()`. The AdMob response shape was not checked against a live account.
- `parseCostOptimizerReport()` also returns `monthlyOptimized` and `monthlySavings`.
- CLI: `bum report` (local export files + operating cost → `monetization-revenue-report`; `--print-sql`), `bum optimize` (reduction-only Remote Config proposal, manual actions and approval items → `monetization-optimization`; never applied).
- Report types `monetization-revenue-report` and `monetization-optimization` in `report.schema.json`.
- Coverage threshold for revenue-engine.

## Phase 3 (unreleased)

### Added
- `@brilliance/monetization-adapter-firebase`: Remote Config source (Firebase JS SDK or `@capacitor-firebase/remote-config`; app-bundled defaults ignored) and a PII-free Firebase Analytics forwarder. Not verified against a real Firebase project.
- `@brilliance/monetization-ssv`: AdMob server-side verification for Node (signature, key cache, timestamp, ad-unit allowlist, duplicate callbacks, verdict lookup). Not verified against live AdMob callbacks.
- `examples/firebase-functions`: `admobSsv` and `rewardVerdict` HTTPS functions with a Firestore store. Not deployed.
- AdMob adapter `ssv` option: a random `verificationRef` is sent as SSV `custom_data`; `showRewarded()` returns it (`RewardedShowResult.verificationRef`), and the reward ledger stores it (`findByVerificationRef`).
- `AdResult.verificationRef` in `provider.schema.json`.
- `remoteValuesFromConfig()` and `REMOTE_KEY_TYPES` in config-schema.
- CLI: `bum remote-config` writes a Remote Config template matching the current config (never publishes).

## Phase 2 (unreleased)

### Added
- `@brilliance/monetization-adapter-admob`: AdMob provider for `@capacitor-community/admob` v9 (rewarded, interstitial, rewarded interstitial, app open) and a Google UMP + iOS ATT consent adapter. Test mode forces Google demo ad units. Not yet verified on devices.
- Provider contract test kit (`tests/contract/provider-kit.ts`), run against the mock and AdMob adapters.
- `ConsentAdapter.showPrivacyOptions()`, `ConsentState.privacyOptionsRequired`, and `ConsentGatherOptions.underAgeOfConsent`. Core `showPrivacyOptions()`. React `useAdConsent().showPrivacyOptions` / `privacyOptionsRequired`.
- React `useRewardedAd` / `useInterstitialAd` preload automatically when allowed (`preload: false` to opt out).
- CLI:
  - `bum integrate --apply` (clean git tree only, diff shown first).
  - `bum migrate` (read-only plan; `--apply` not implemented).
  - `bum test` (device checklist; human-recorded evidence; exit 3 when missing).
- Report types `monetization-migration-plan` and `monetization-device-test`. Finding ids may be `DEV-xxx`.
- `examples/capacitor-game` with a generated Android project, plus a manual Android build workflow (not yet run).

### Changed
- Core split into modules (`monetization.ts` 817 → 494 lines). No behaviour change, except for the fixes below.
- Providers receive `requestOptions` at initialisation (child-directed / under-age tags).
- `bum audit` recognises `create*ConsentAdapter` as a consent flow (UM012).

### Fixed
- `preload()` now passes privacy request options to the provider and skips suspended providers.

## 0.1.0 — Phase 1 (unreleased)

### Added
- Core SDK `@brilliance/monetization`: `createMonetization`, `initialize`, `setContext`, `check`, `canShow`, `show`, `showInterstitial`, `showRewarded`, `preload`, `recordSessionCompleted`, `setConsent`, `setAge`, `setOnline`, `getEntitlements`, `setEntitlements`, `restorePurchases`, `getPolicy`, `getDiagnostics`, `setEnabled`, `refreshRemoteConfig`, `confirmRewardVerification`, `on`, `dispose`.
- 7단계 Policy Engine, Context Engine, Frequency Controller, Reward Ledger, Revenue Engine(충당률·권고).
- 안전 하한선, Remote Config 키 매핑(spec §11.1)과 우선순위 해석(spec §11.2), Kill Switch.
- 7개 서비스 유형 Preset, JSON Schema 5종(config, policy, event, provider, report).
- Mock Provider, 저장소 어댑터, React 바인딩.
- `bum` CLI: detect, init, validate, audit, doctor, simulate, integrate(dry run), disable.
- Claude Code Skill `universal-monetization`.
- React 예제 게임과 Playwright e2e.
