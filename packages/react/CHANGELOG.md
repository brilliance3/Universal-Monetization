# @brilliance/monetization-react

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
