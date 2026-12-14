# @brilliance/monetization

The SDK entry point. `createMonetization({ appId, preset, provider, consent, remoteConfig })` returns an object whose `show*()` methods ask the policy engine first, apply frequency limits, guard provider calls with timeouts and a circuit breaker, and never reject.

```ts
import { createMonetization } from '@brilliance/monetization';
import { createMockProvider } from '@brilliance/monetization-adapter-mock';

const monetization = createMonetization({ appId: 'com.example.app', preset: 'casual-game', provider: createMockProvider() });
await monetization.initialize();
monetization.setContext('level_completed');
const result = await monetization.showRewarded({ placement: 'extra_life', reward: { type: 'life', amount: 1 } });
```

See `docs/integration-guide.md` in the repository.

Part of [Brilliance Universal Monetization](https://github.com/brilliance3/universal-monetization) — a user-experience-first ad and cost-recovery SDK. Most apps should depend on `@brilliance/monetization` (which re-exports the engines) rather than on this package directly.

No runtime third-party dependencies. MIT licence.
