# @brilliance/monetization-ssv

## 0.7.0

### Minor Changes

- 0b2ea50: Account-bound entitlements: `setAccount(key | null)` binds cached entitlements to the signed-in account, so another account's purchase never applies, online or offline. New optional `Entitlements.accountKey`. A fetch or restore that started before an account change is dropped, and unattributed push updates are ignored until the source has answered for the new account; the same account's cache survives `setAccount` before `initialize`. Apps that never call `setAccount` are unchanged. `@brilliance/monetization-ssv` adds `handleRevenueCatWebhook` (Authorization check, idempotent record per event id, SANDBOX kept apart).

## 0.2.0

### Minor Changes

- cbba1fc: Phase 3:
  - Firebase Remote Config source and PII-free Analytics forwarding.
  - AdMob server-side verification (SSV) package and verification references from the AdMob adapter.
  - `bum remote-config` template generator.
