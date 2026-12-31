# @brilliance/monetization-adapter-admob

## 0.7.0

### Patch Changes

- Updated dependencies [0b2ea50]
  - @brilliance/monetization-config-schema@0.7.0

## 0.6.0

### Minor Changes

- bcd9430: Ask for consent (UMP + ATT) right before the first ad instead of at app start. New default `consentTiming: 'first_ad'`; `'app_start'` keeps the previous behaviour. Adds `isConsentPending()`, `requestConsent()`, `ConsentAdapter.promptsUser` and device check DEV-012. Source: docs/release-lessons.md #H.

### Patch Changes

- Updated dependencies [bcd9430]
  - @brilliance/monetization-config-schema@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [7d94d48]
  - @brilliance/monetization-config-schema@0.5.0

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

### Patch Changes

- Updated dependencies [0b32ed4]
- Updated dependencies [cbba1fc]
- Updated dependencies [89d4c55]
  - @brilliance/monetization-config-schema@0.2.0
