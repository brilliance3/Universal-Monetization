# @brilliance/monetization-adapter-revenuecat

In-app purchase entitlements for Universal Monetization from **RevenueCat**
(`@revenuecat/purchases-capacitor` v15). A user who bought "remove ads" sees no forced ads;
`restorePurchases()` goes through RevenueCat.

```ts
import { Purchases } from '@revenuecat/purchases-capacitor';
import { createMonetization } from '@brilliance/monetization';
import { createRevenueCatEntitlementSource, entitlementsFromCustomerInfo } from '@brilliance/monetization-adapter-revenuecat';

// The app configures RevenueCat itself, with its *public* SDK key (never a secret API key).
await Purchases.configure({ apiKey: PUBLIC_REVENUECAT_SDK_KEY });

export const monetization = createMonetization({
  appId: 'com.example.game',
  preset: 'casual-game',
  provider,
  entitlementSource: createRevenueCatEntitlementSource({ plugin: Purchases, removeAdsEntitlements: ['no_ads', 'premium'] }),
});

// After the app's own purchase flow:
const { customerInfo } = await Purchases.purchasePackage({ aPackage });
await monetization.setEntitlements(entitlementsFromCustomerInfo(customerInfo, { removeAdsEntitlements: ['no_ads', 'premium'] }));
```

| Topic | Behaviour |
| --- | --- |
| Mapping | `products` = ids of the **active** entitlements (sorted); `adsRemoved` = any of `removeAdsEntitlements` is active; `source: 'store'`. Inactive entries never grant anything. |
| When it runs | The core calls `getEntitlements()` on `initialize()` while online, and `restore()` from `restorePurchases()`, each under a timeout and a try/catch. |
| Failures | A plugin error or a malformed `CustomerInfo` throws inside the source; the core keeps the last cached entitlements, so a paying user stays ad-free offline. SDK methods never reject. |
| Scope | No purchase flow, paywall, `configure()` or API key handling: the app owns those. No runtime dependency on RevenueCat (structural types; the plugin is an optional peer). |
| Rewarded ads | Unaffected: `adsRemoved` stops forced formats only, as the policy engine defines. |

## Status

- ✅ Unit tests with a fake plugin, and an SDK integration test (remove-ads blocks interstitials; offline keeps the cache).
- ✅ Compile-time contract against the real `@revenuecat/purchases-capacitor@15.2.0` types (`PurchasesPlugin`, `CustomerInfo`).
- ⬜ **Not verified with a RevenueCat project, App Store / Google Play sandbox purchases, or a device.** Check a
  sandbox purchase and a restore on each store before release.
- ⬜ Other IAP sources (StoreKit/Play Billing directly, server-verified receipts): not implemented.

MIT licence. No runtime dependencies.
