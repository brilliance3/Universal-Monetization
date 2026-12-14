# Firebase Functions example: AdMob server-side verification (SSV)

Two HTTPS functions built on `@brilliance/monetization-ssv`:

| Function | Called by | Does |
| --- | --- | --- |
| `admobSsv` | AdMob, after a rewarded ad completes | Verifies the ECDSA signature with Google's published keys, checks the timestamp and (optionally) the ad unit, stores the callback once per AdMob transaction id |
| `rewardVerdict` | The app, with `?ref=<verificationRef>` | Returns `{ verified: true }` once the signed callback has been recorded, otherwise `{ verified: null }` |

Flow:
1. The app creates `createAdMobProvider({ …, ssv: {} })`.
2. For a reward with `requiresServerVerification: true`, `showRewarded()` returns `rewardOutcome: 'pending_verification'` and a `verificationRef`.
3. The app polls `rewardVerdict`.
4. When the verdict is `{ verified: true }`, the app calls `monetization.confirmRewardVerification(transactionId, true)`. That call grants the reward at most once.

For rewards with real server cost (AI credits, shared items), credit the account **on the server** from the stored record. Use the `user_id` you sent as a pseudonymous account id. Do not trust the client for this.

## Status

- ✅ Type-checked in this repository.
- ✅ The handler logic is unit-tested with locally generated keys (`tests/unit/ssv.test.ts`).
- ⬜ **Not deployed**, and not tested against real AdMob callbacks or Google's live key file. Deployment needs:
  - a Firebase project chosen by the owner
  - the Blaze plan (the function fetches Google's keys)
  - the SSV callback URL set in the AdMob console for each rewarded ad unit

```bash
pnpm --filter @brilliance/example-firebase-functions build
firebase deploy --only functions,firestore:rules   # owner's project, after review
```

Set `ADMOB_SSV_AD_UNITS` (comma-separated public ad unit ids) to accept callbacks only from your own ad units.
