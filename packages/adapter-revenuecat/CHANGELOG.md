# @brilliance/monetization-adapter-revenuecat

## 0.8.0

### Minor Changes

- 2972751: Web entitlements: `createRevenueCatWebEntitlementSource` reads the RevenueCat Web SDK (`@revenuecat/purchases-js`, optional peer) with the same entitlement mapping as iOS and Android; `expirationDate` may now be a `Date`. `bum report --iap-export` takes IAP revenue from a saved `bum revenue-export` report: monthly net after refunds (store fee estimated), refunds, countries and months in `data.iap`; never converts currencies and never reads an empty export as 0. New device check IAP-011 records the store payment sheet apart from IAP-002 (entitlement applied); the entitlement evidence section now needs both.

## 0.7.0

### Patch Changes

- Updated dependencies [0b2ea50]
  - @brilliance/monetization-config-schema@0.7.0

## 0.6.0

### Minor Changes

- 3661c4a: Add `checkRemoveAdsOffer()`: a development check that RevenueCat currently offers the remove-ads product, returning the store-side causes to check when it does not (App Review 2.1/5.6). Never rejects; reads offerings only. Source: docs/release-lessons.md #I, #J, #O.

### Patch Changes

- Updated dependencies [bcd9430]
  - @brilliance/monetization-config-schema@0.6.0

## 0.5.0

### Minor Changes

- 7d94d48: AI apps: usage tiers with daily and monthly quotas, rewarded top-ups and purchased credits (new `@brilliance/monetization-usage-engine`, config `ai`, `monetization.ai`); subscription expiry with offline grace and push updates (RevenueCat listener); per-user AI cost versus revenue (`computeUnitEconomics`, `bum economics` reading AppPilot metrics and cost-optimizer AI lines); `adTestMode()` and `ageSignalFromRange()`; audit rules UM013 (no purchase restore) and UM014 (AI data sharing without consent).

### Patch Changes

- Updated dependencies [7d94d48]
  - @brilliance/monetization-config-schema@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [f8393bd]
  - @brilliance/monetization-config-schema@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [f3c3558]
  - @brilliance/monetization-config-schema@0.3.0

## 0.2.0

### Minor Changes

- 76907d0: Phase 6:
  - House-ad catalog engine and `useCrossPromotion`.
  - Web ads through the AdSense H5 Ad Placement API (test mode by default).
  - RevenueCat entitlement source for in-app purchases.
  - `bum audit` detects direct web ad calls.

### Patch Changes

- Updated dependencies [0b32ed4]
- Updated dependencies [cbba1fc]
- Updated dependencies [89d4c55]
  - @brilliance/monetization-config-schema@0.2.0
