# @brilliance/monetization-react

## 0.7.0

### Patch Changes

- Updated dependencies [0b2ea50]
  - @brilliance/monetization@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [bcd9430]
  - @brilliance/monetization@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [7d94d48]
  - @brilliance/monetization@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [f8393bd]
  - @brilliance/monetization@0.4.0

## 0.3.0

### Minor Changes

- f3c3558: Banners driven by the policy engine (core `showBanner`/`hideBanner`, optional provider `hide()`, AdMob banners, React `useBanner`), the Google Publisher Tag web adapter, `bum migrate --apply`, frequency conformance vectors and a read-only registry preflight.

### Patch Changes

- Updated dependencies [f3c3558]
  - @brilliance/monetization@0.3.0

## 0.2.0

### Minor Changes

- 0b32ed4: Phase 2:
  - AdMob (Capacitor) provider and UMP/ATT consent adapter, test ads only.
  - Privacy options form support in the SDK and React bindings.
  - Automatic preload in the ad hooks.
  - `bum integrate --apply`, `bum migrate` and `bum test`.
- 76907d0: Phase 6:
  - House-ad catalog engine and `useCrossPromotion`.
  - Web ads through the AdSense H5 Ad Placement API (test mode by default).
  - RevenueCat entitlement source for in-app purchases.
  - `bum audit` detects direct web ad calls.

### Patch Changes

- 89d4c55: Phase 5:
  - `bum update` and config schema migration (`migrateConfig`).
  - Stored state from a newer SDK version is kept instead of reset.
  - Generated version constants and a package tarball check; READMEs for every package.
- Updated dependencies [0b32ed4]
- Updated dependencies [cbba1fc]
- Updated dependencies [89d4c55]
- Updated dependencies [76907d0]
  - @brilliance/monetization@0.2.0
