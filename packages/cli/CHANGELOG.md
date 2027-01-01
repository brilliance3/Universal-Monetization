# @brilliance/monetization-cli

## 0.11.1

### Patch Changes

- 9236718: `bum test` and `bum evidence` also find the AdSense or GPT tag when the site loads it from another HTML page or from its code, not only from `index.html`. Tests, fixtures and build output do not count. `bum detect` and `bum audit` are unchanged.

## 0.11.0

### Minor Changes

- eaf118a: `bum test` and `bum evidence` now evaluate the web when the project shows web ads (the AdSense or GPT tag, or the Brilliance AdSense/GPT adapters), not only when it sells on the web. A site with web ads but no RevenueCat Web Billing is checked on the web consent checks (WEB-CMP-001..007) and no longer asked for the web purchase checks (WEB-IAP), which also applies with `--platform web`; its entitlement section stays not-run and says why. The consent checks always apply once the web is evaluated, and with neither web ads nor web purchases `--platform web` still asks for every web check.

## 0.10.0

### Minor Changes

- 44c3f9a: Web consent checks: `bum test --record <id> --platform web` records WEB-CMP-001..007 (the real IAB TCF CMP: no ad request before the decision, accept, reject, partial consent, withdrawal, outside the EEA, real TCData matching the adapter). `bum evidence` counts them in the consent section, so a web project's consent is no longer always not-run; it passes only when all seven passed. The fake CMP of the automated tests never counts.

## 0.9.0

### Minor Changes

- 6d23382: Web purchase checks: `bum test --record <id> --platform web` records WEB-IAP-001 (the RevenueCat Web Billing sheet) apart from WEB-IAP-002 (the entitlement applied), plus WEB-IAP-003 (same entitlement in the mobile app) and WEB-IAP-004 (account switch). `bum evidence` counts them in the entitlement section; the web sheet alone never passes it. Web is evaluated when `--platform web` is given or the project uses `@revenuecat/purchases-js`; other projects keep their platforms. `bum detect` lists RevenueCat (Web). The web has no consent device check yet, so web consent stays not-run.

## 0.8.0

### Minor Changes

- 2972751: Web entitlements: `createRevenueCatWebEntitlementSource` reads the RevenueCat Web SDK (`@revenuecat/purchases-js`, optional peer) with the same entitlement mapping as iOS and Android; `expirationDate` may now be a `Date`. `bum report --iap-export` takes IAP revenue from a saved `bum revenue-export` report: monthly net after refunds (store fee estimated), refunds, countries and months in `data.iap`; never converts currencies and never reads an empty export as 0. New device check IAP-011 records the store payment sheet apart from IAP-002 (entitlement applied); the entitlement evidence section now needs both.

### Patch Changes

- 60d3811: `bum economics --cost-report` reads real cost-optimizer reports. It looked for a top-level `simulation`, but reports keep it in `cost.simulation`, so every real report was refused. It now also counts all AI lines (speech, images, video and other units, not only tokens) and refuses measured usage that cost-optimizer marks as incomplete, instead of understating the AI cost.
- Updated dependencies [60d3811]
  - @brilliance/monetization-revenue-engine@0.8.0

## 0.7.0

### Minor Changes

- 3cc34a3: `bum evidence`: consent, entitlement, device and provider evidence for BADS (native `monetization-evidence` report plus a `bads.report` envelope with input SHA-256). Unrecorded checks are not-run (exit 3), never a pass. The `bum test` checklist now includes IAP-001…IAP-010; a payment sheet alone passes none of them. Consumer contract tests pin what the BADS Orchestrator and AppPilot read from `bum audit` and `bum report`.
- 347bf59: `bum revenue-export`: IAP revenue from RevenueCat webhook events — deduped by event and transaction id, SANDBOX excluded, every figure labelled actual/estimate/unknown (missing values stay null, never 0). `bum experiment`: experiment proposals with guardrails and stop conditions that are never applied; refuses price keys, turning on formats the shipped config has off, and values outside the safety limits; `--readback` compares a published Remote Config template.

### Patch Changes

- Updated dependencies [0b2ea50]
- Updated dependencies [347bf59]
  - @brilliance/monetization-config-schema@0.7.0
  - @brilliance/monetization-revenue-engine@0.7.0

## 0.6.0

### Minor Changes

- bcd9430: Ask for consent (UMP + ATT) right before the first ad instead of at app start. New default `consentTiming: 'first_ad'`; `'app_start'` keeps the previous behaviour. Adds `isConsentPending()`, `requestConsent()`, `ConsentAdapter.promptsUser` and device check DEV-012. Source: docs/release-lessons.md #H.

### Patch Changes

- Updated dependencies [bcd9430]
  - @brilliance/monetization-config-schema@0.6.0

## 0.5.0

### Minor Changes

- 7d94d48: AI apps: usage tiers with daily and monthly quotas, rewarded top-ups and purchased credits (new `@brilliance/monetization-usage-engine`, config `ai`, `monetization.ai`); subscription expiry with offline grace and push updates (RevenueCat listener); per-user AI cost versus revenue (`computeUnitEconomics`, `bum economics` reading AppPilot metrics and cost-optimizer AI lines); `adTestMode()` and `ageSignalFromRange()`; audit rules UM013 (no purchase restore) and UM014 (AI data sharing without consent).

### Patch Changes

- Updated dependencies [7d94d48]
  - @brilliance/monetization-config-schema@0.5.0
  - @brilliance/monetization-revenue-engine@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [f8393bd]
  - @brilliance/monetization-config-schema@0.4.0

## 0.3.0

### Minor Changes

- f3c3558: Banners driven by the policy engine (core `showBanner`/`hideBanner`, optional provider `hide()`, AdMob banners, React `useBanner`), the Google Publisher Tag web adapter, `bum migrate --apply`, frequency conformance vectors and a read-only registry preflight.

### Patch Changes

- Updated dependencies [f3c3558]
  - @brilliance/monetization-config-schema@0.3.0

## 0.2.0

### Minor Changes

- 0b32ed4: Phase 2:
  - AdMob (Capacitor) provider and UMP/ATT consent adapter, test ads only.
  - Privacy options form support in the SDK and React bindings.
  - Automatic preload in the ad hooks.
  - `bum integrate --apply`, `bum migrate` and `bum test`.
- cbba1fc: Phase 3:
  - Firebase Remote Config source and PII-free Analytics forwarding.
  - AdMob server-side verification (SSV) package and verification references from the AdMob adapter.
  - `bum remote-config` template generator.
- 6194dfd: Phase 4:
  - Revenue export parsers (AdMob network report, BigQuery rows) and summaries.
  - `bum report` and `bum optimize` (proposals only; nothing is applied).
- 89d4c55: Phase 5:
  - `bum update` and config schema migration (`migrateConfig`).
  - Stored state from a newer SDK version is kept instead of reset.
  - Generated version constants and a package tarball check; READMEs for every package.
- 76907d0: Phase 6:
  - House-ad catalog engine and `useCrossPromotion`.
  - Web ads through the AdSense H5 Ad Placement API (test mode by default).
  - RevenueCat entitlement source for in-app purchases.
  - `bum audit` detects direct web ad calls.

### Patch Changes

- Updated dependencies [0b32ed4]
- Updated dependencies [cbba1fc]
- Updated dependencies [6194dfd]
- Updated dependencies [89d4c55]
  - @brilliance/monetization-config-schema@0.2.0
  - @brilliance/monetization-revenue-engine@0.2.0
