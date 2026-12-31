# @brilliance/monetization-adapter-tcf

Web consent for Universal Monetization. It reads the user's choice from the Consent Management
Platform (CMP) on the page through the IAB TCF v2.2 API (`window.__tcfapi`) and turns it into the
SDK's `ConsentState`. The policy engine then blocks every third-party ad until consent allows it.

Use it with the web ad adapters (`-adapter-adsense`, `-adapter-gpt`) on pages that serve users in the
EEA, the UK or Switzerland. The adapter never shows a form; your CMP does (for example Google's
Privacy & messaging, or any Google-certified CMP).

```ts
import { createMonetization } from '@brilliance/monetization';
import { createTcfConsentAdapter } from '@brilliance/monetization-adapter-tcf';

let monetization: ReturnType<typeof createMonetization>;
const consent = createTcfConsentAdapter({
  // A later choice in the CMP (accept, reject, withdraw) reaches the SDK:
  onChange: (state) => monetization.setConsent(state),
  // Optional: lets `monetization.showPrivacyOptions()` open your CMP's settings.
  openPrivacyOptions: () => (window as any).googlefc?.showRevocationMessage(),
});
monetization = createMonetization({ appId: 'my-web-game', preset: 'casual-game', provider, consent });
```

## How consent maps to ads

| TCF signal | `ConsentState` | Ads |
| --- | --- | --- |
| `gdprApplies: false` | `not_required` | allowed (non-personalised) |
| Purpose 1 consent, purposes 2, 7, 9, 10 consent or legitimate interest, Google (vendor 755) consent or legitimate interest | `obtained` | allowed |
| …plus consent for purposes 3 and 4 | `obtained`, `personalizedAdsAllowed: true` | personalised if your preset allows it |
| Anything less after the user decided | `denied` | none |
| Form shown, no decision yet | `required` | none until `onChange` reports a decision |
| No CMP within `cmpLoadTimeoutMs`, CMP error, no answer | `unknown` | none |

Google can serve "limited ads" without purpose 1 consent; this adapter does not use them. Without
purpose 1 consent there are no third-party ads.

## Options

| Option | Default | |
| --- | --- | --- |
| `window` | `globalThis` | Where `__tcfapi` lives (tests, iframes) |
| `cmpLoadTimeoutMs` | 2000 | How long to wait for the CMP stub to appear |
| `userDecisionWaitMs` | 8000 | How long `gather()` waits while the form is open. Keep it below the core's `timeouts.consentMs` (10 s) |
| `onChange` | — | Called on every user decision (`useractioncomplete`) |
| `openPrivacyOptions` | — | Opens the CMP's settings; enables `showPrivacyOptions()` |
| `privacyOptionsWaitMs` | 50000 | How long `showPrivacyOptions()` waits for a new choice |

## Status

🟡 Tested against a fake CMP that implements `addEventListener` / `removeEventListener` as the TCF v2.2
specification describes, and through the core (no ad request before consent, withdrawal stops ads).
The TCData fields and Google's purpose requirements follow the IAB and Google documentation as
remembered at the time of writing. **Not run against a real CMP or Google's ad scripts.** See
`docs/verification-checklist.md` (WEB-CMP-001..007), recorded with
`bum test --record WEB-CMP-001 --platform web …` and counted by `bum evidence` in the consent section.
