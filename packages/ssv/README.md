# @brilliance/monetization-ssv

Server-side verification (SSV) of AdMob rewarded-ad callbacks, for Node ≥ 20 (`node:crypto`, global `fetch`).
No runtime dependencies. Framework-neutral: see `examples/firebase-functions` for Cloud Functions wiring.

```ts
import { createGoogleKeyProvider, handleAdMobSsv, verdictFor } from '@brilliance/monetization-ssv';

const keys = createGoogleKeyProvider({ fetch });
// AdMob callback: pass the raw query string, unchanged.
const { status, outcome } = await handleAdMobSsv(rawQuery, { keys, store, allowedAdUnits });
// App polling: GET ?ref=<verificationRef>
const verdict = await verdictFor(store, ref); // { verified: true, rewardItem, rewardAmount } | { verified: null }
```

| Step | Behaviour |
| --- | --- |
| Signature | ECDSA P-256 / SHA-256 over the query up to `&signature=`, keys from `ADMOB_VERIFIER_KEYS_URL` |
| Keys | Cached 24 h. An unknown `key_id` triggers a refresh (at most once a minute). A failed refresh keeps the old keys. Fetch timeout 5 s. |
| Freshness | `timestamp` must be within `maxAgeMs` (1 h) of now |
| Ad units | Optional allowlist (`allowedAdUnits`) |
| Duplicates | `SsvStore.putIfAbsent` per AdMob `transaction_id`: a retried callback is `duplicate`, not a second reward |
| Responses | 200 recorded / duplicate / empty (console test ping), 403 rejected, 503 when keys or store are unavailable (AdMob retries) |

The client links a reward to its callback through `custom_data`: the AdMob adapter (`ssv: {}` option) puts a random
`verificationRef` there and `showRewarded()` returns it. Do not put personal data in `user_id` or `custom_data`.

## RevenueCat webhooks

```ts
import { handleRevenueCatWebhook } from '@brilliance/monetization-ssv';
// authorization: the value set in the RevenueCat dashboard, read from a secret store (never in the client bundle).
const { status, outcome } = await handleRevenueCatWebhook(req.headers.authorization, rawBody, { authorization, store });
```

| Step | Behaviour |
| --- | --- |
| Authentication | The `Authorization` header must equal the configured value (constant-time compare). RevenueCat does not sign webhooks. |
| Validation | `event.id`, `event.type`, `event.environment` (`SANDBOX` or `PRODUCTION`) required, else 400 |
| Duplicates | `RevenueCatEventStore.putIfAbsent` per `event.id`: a retried delivery is `duplicate` |
| Responses | 200 recorded / duplicate, 401 bad Authorization, 400 malformed, 503 store unavailable (RevenueCat retries) |

The stored records (`event` kept as sent) feed `bum revenue-export`. Entitlements in the app still come from RevenueCat
(`getCustomerInfo`), not from this record. Field names follow RevenueCat's webhook documentation; checked with fixtures only.

## Status

- ✅ Unit-tested with locally generated P-256 keys and an end-to-end test through the SDK core.
- 🟡 RevenueCat webhook handling is tested with fixtures only; no live webhook delivery was received.
- 🟡 The callback format and key file format follow Google's documentation as recalled; they were **not** checked against
  live AdMob callbacks or the live key file (no network access to Google in the development environment, no AdMob account).
