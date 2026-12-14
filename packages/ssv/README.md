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

## Status

- ✅ Unit-tested with locally generated P-256 keys and an end-to-end test through the SDK core.
- 🟡 The callback format and key file format follow Google's documentation as recalled; they were **not** checked against
  live AdMob callbacks or the live key file (no network access to Google in the development environment, no AdMob account).
