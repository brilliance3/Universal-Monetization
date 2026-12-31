# @brilliance/monetization

## 0.7.0

### Minor Changes

- 0b2ea50: Account-bound entitlements: `setAccount(key | null)` binds cached entitlements to the signed-in account, so another account's purchase never applies, online or offline. New optional `Entitlements.accountKey`. A fetch or restore that started before an account change is dropped, and unattributed push updates are ignored until the source has answered for the new account; the same account's cache survives `setAccount` before `initialize`. Apps that never call `setAccount` are unchanged. `@brilliance/monetization-ssv` adds `handleRevenueCatWebhook` (Authorization check, idempotent record per event id, SANDBOX kept apart).

### Patch Changes

- Updated dependencies [0b2ea50]
  - @brilliance/monetization-config-schema@0.7.0
  - @brilliance/monetization-adapter-mock@0.7.0
  - @brilliance/monetization-adapter-storage@0.7.0
  - @brilliance/monetization-context-engine@0.7.0
  - @brilliance/monetization-frequency-controller@0.7.0
  - @brilliance/monetization-house-ads@0.7.0
  - @brilliance/monetization-policy-engine@0.7.0
  - @brilliance/monetization-reward-engine@0.7.0
  - @brilliance/monetization-usage-engine@0.7.0

## 0.6.0

### Minor Changes

- bcd9430: Ask for consent (UMP + ATT) right before the first ad instead of at app start. New default `consentTiming: 'first_ad'`; `'app_start'` keeps the previous behaviour. Adds `isConsentPending()`, `requestConsent()`, `ConsentAdapter.promptsUser` and device check DEV-012. Source: docs/release-lessons.md #H.

### Patch Changes

- Updated dependencies [bcd9430]
  - @brilliance/monetization-config-schema@0.6.0
  - @brilliance/monetization-adapter-mock@0.6.0
  - @brilliance/monetization-adapter-storage@0.6.0
  - @brilliance/monetization-context-engine@0.6.0
  - @brilliance/monetization-frequency-controller@0.6.0
  - @brilliance/monetization-house-ads@0.6.0
  - @brilliance/monetization-policy-engine@0.6.0
  - @brilliance/monetization-reward-engine@0.6.0
  - @brilliance/monetization-usage-engine@0.6.0

## 0.5.0

### Minor Changes

- 7d94d48: AI apps: usage tiers with daily and monthly quotas, rewarded top-ups and purchased credits (new `@brilliance/monetization-usage-engine`, config `ai`, `monetization.ai`); subscription expiry with offline grace and push updates (RevenueCat listener); per-user AI cost versus revenue (`computeUnitEconomics`, `bum economics` reading AppPilot metrics and cost-optimizer AI lines); `adTestMode()` and `ageSignalFromRange()`; audit rules UM013 (no purchase restore) and UM014 (AI data sharing without consent).

### Patch Changes

- Updated dependencies [7d94d48]
  - @brilliance/monetization-config-schema@0.5.0
  - @brilliance/monetization-usage-engine@0.5.0
  - @brilliance/monetization-adapter-mock@0.5.0
  - @brilliance/monetization-adapter-storage@0.5.0
  - @brilliance/monetization-context-engine@0.5.0
  - @brilliance/monetization-frequency-controller@0.5.0
  - @brilliance/monetization-house-ads@0.5.0
  - @brilliance/monetization-policy-engine@0.5.0
  - @brilliance/monetization-reward-engine@0.5.0

## 0.4.0

### Minor Changes

- f8393bd: Web consent through an IAB TCF v2.2 CMP (new `@brilliance/monetization-adapter-tcf`), and message helpers `unavailableMessageKey()`, `retryMinutes()` and `MESSAGE_NAMESPACES` for the new `i18n/` catalogs (config-schema, re-exported by the core).

### Patch Changes

- Updated dependencies [f8393bd]
  - @brilliance/monetization-config-schema@0.4.0
  - @brilliance/monetization-adapter-mock@0.4.0
  - @brilliance/monetization-adapter-storage@0.4.0
  - @brilliance/monetization-context-engine@0.4.0
  - @brilliance/monetization-frequency-controller@0.4.0
  - @brilliance/monetization-house-ads@0.4.0
  - @brilliance/monetization-policy-engine@0.4.0
  - @brilliance/monetization-reward-engine@0.4.0

## 0.3.0

### Minor Changes

- f3c3558: Banners driven by the policy engine (core `showBanner`/`hideBanner`, optional provider `hide()`, AdMob banners, React `useBanner`), the Google Publisher Tag web adapter, `bum migrate --apply`, frequency conformance vectors and a read-only registry preflight.

### Patch Changes

- Updated dependencies [f3c3558]
  - @brilliance/monetization-config-schema@0.3.0
  - @brilliance/monetization-adapter-mock@0.3.0
  - @brilliance/monetization-adapter-storage@0.3.0
  - @brilliance/monetization-context-engine@0.3.0
  - @brilliance/monetization-frequency-controller@0.3.0
  - @brilliance/monetization-house-ads@0.3.0
  - @brilliance/monetization-policy-engine@0.3.0
  - @brilliance/monetization-reward-engine@0.3.0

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
- Updated dependencies [89d4c55]
- Updated dependencies [76907d0]
  - @brilliance/monetization-config-schema@0.2.0
  - @brilliance/monetization-reward-engine@0.2.0
  - @brilliance/monetization-frequency-controller@0.2.0
  - @brilliance/monetization-adapter-mock@0.2.0
  - @brilliance/monetization-adapter-storage@0.2.0
  - @brilliance/monetization-context-engine@0.2.0
  - @brilliance/monetization-policy-engine@0.2.0
  - @brilliance/monetization-house-ads@0.2.0
