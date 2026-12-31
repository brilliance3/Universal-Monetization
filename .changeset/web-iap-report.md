---
"@brilliance/monetization-adapter-revenuecat": minor
"@brilliance/monetization-cli": minor
---

Web entitlements: `createRevenueCatWebEntitlementSource` reads the RevenueCat Web SDK (`@revenuecat/purchases-js`, optional peer) with the same entitlement mapping as iOS and Android; `expirationDate` may now be a `Date`. `bum report --iap-export` takes IAP revenue from a saved `bum revenue-export` report: monthly net after refunds (store fee estimated), refunds, countries and months in `data.iap`; never converts currencies and never reads an empty export as 0. New device check IAP-011 records the store payment sheet apart from IAP-002 (entitlement applied); the entitlement evidence section now needs both.
