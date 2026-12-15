# @brilliance/monetization-config-schema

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
