---
"@brilliance/monetization": minor
"@brilliance/monetization-config-schema": minor
"@brilliance/monetization-adapter-revenuecat": minor
"@brilliance/monetization-ssv": minor
---

Account-bound entitlements: `setAccount(key | null)` binds cached entitlements to the signed-in account, so another account's purchase never applies, online or offline. New optional `Entitlements.accountKey`; RevenueCat `accountKeyFromAppUserId` stamps results with `originalAppUserId` so a late update for the previous account is ignored. Apps that never call `setAccount` are unchanged. `@brilliance/monetization-ssv` adds `handleRevenueCatWebhook` (Authorization check, idempotent record per event id, SANDBOX kept apart).
