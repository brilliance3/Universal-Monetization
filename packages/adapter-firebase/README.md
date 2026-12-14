# @brilliance/monetization-adapter-firebase

Firebase Remote Config source and PII-free Firebase Analytics forwarding for Universal Monetization.
Works with the Firebase JS SDK (web) or the `@capacitor-firebase/*` plugins. You pass the SDK
functions or plugin objects in, so this package has no runtime dependencies.

```ts
import { getRemoteConfig, fetchAndActivate, getAll } from 'firebase/remote-config';
import { getAnalytics, logEvent } from 'firebase/analytics';
import { createMonetization } from '@brilliance/monetization';
import {
  createAnalyticsForwarder,
  createRemoteConfigSource,
  fromFirebaseWeb,
  fromFirebaseWebAnalytics,
} from '@brilliance/monetization-adapter-firebase';

const monetization = createMonetization({
  appId: 'com.example.game',
  preset: 'casual-game',
  remoteConfig: createRemoteConfigSource(fromFirebaseWeb(getRemoteConfig(app), { fetchAndActivate, getAll })),
});

monetization.on(
  createAnalyticsForwarder({
    logger: fromFirebaseWebAnalytics(getAnalytics(app), logEvent),
    allowed: () => userAcceptedAnalytics, // your analytics consent, separate from ad consent
  }),
);
```

Capacitor: `fromCapacitorFirebase(FirebaseRemoteConfig)` and `fromCapacitorFirebaseAnalytics(FirebaseAnalytics)`.

## Remote Config

| Topic | Behaviour |
| --- | --- |
| Keys | Only the spec §11.1 keys (`REMOTE_KEYS`) are read. Other parameters in the template are ignored. |
| In-app defaults | Values whose source is `default` / `static` are skipped, so app-bundled Remote Config defaults never override `monetization.config.json`. Pass `includeDefaults: true` to change that. |
| Validation | The core validates the whole payload. One bad value rejects the whole payload, except `monetization_kill_switch`, which is always honoured. |
| Safety | Remote values cannot relax the safety floor (`safety.ts`). They can only tighten limits within it. |
| Failure | A failed fetch rejects; the core keeps the cached or local config and the app keeps working. |

Generate a template that matches your config with `bum remote-config` (writes `remoteconfig.template.json`,
never publishes).

## Analytics

Default event names: `um_initialized`, `um_config_applied`, `um_ad_impression`, `um_ad_end`, `um_reward`,
`um_provider_error`, `um_provider_suspended`. Policy decisions are not sent by default (`eventNames: { decision: 'um_decision' }`
to opt in, or `null` to drop any type).

Only enumerated values are sent: `ad_format`, `app_context`, `decision_code`, `result_status`, `provider_id`, `placement`, `detail`.
Values must match `^[A-Za-z0-9_:.-]{1,100}$`; anything else is dropped. The app id and session id are never sent.
Nothing is sent while `allowed()` returns false. Logger errors are swallowed.

## Status

- ✅ Unit tests and type-level contract tests against `firebase@13` and `@capacitor-firebase/*` types.
- ✅ Integration test through the SDK core (kill switch, safety floor, malformed payload, failed fetch).
- ⬜ Not run against a real Firebase project (none was created).
