# Message catalogs

Text an app can show around ads and the "remove ads" purchase, in the
[universal-i18n](https://github.com/brilliance3/universal-i18n) catalog layout
(`<lang>/<namespace>.json`, nested keys, `{x}` placeholders). The SDK itself shows no text: buttons,
consent screens and purchase screens are your UI. These catalogs give that UI a consistent wording.

| Namespace | Keys | |
| --- | --- | --- |
| `monetization` | `rewarded.*`, `unavailable.<DecisionCode>`, `unavailable.retryIn`, `label.*`, `privacy.*` | ads, reward results, why an ad is unavailable, privacy settings entry |
| `monetizationPayment` | `removeAds.*`, `restore.*` | purchase text: add it to your `critical` namespaces |

Languages: `en` (source) and `ko`. Both were written by the authors of this SDK and have not been reviewed
by a native speaker or a lawyer: register them as `draft` (or `source` for your app's source language), so
universal-i18n keeps the payment namespace behind its review gate.

## Use

1. Copy `catalogs/<lang>/*.json` into your app's `locales/catalogs/<lang>/` (or merge the keys into your own
   namespaces) and list the namespaces in `universal-i18n.config.json`; add `monetizationPayment` to
   `critical`.
2. Explain a blocked ad with the decision's code; never with `reason` (that is for logs):

```ts
import { retryMinutes, unavailableMessageKey } from '@brilliance/monetization';

const decision = await monetization.canShow('rewarded');
const key = unavailableMessageKey(decision); // e.g. 'unavailable.COOLDOWN_ACTIVE', null when allowed
if (key) {
  const minutes = retryMinutes(decision);
  toast(t(`monetization:${key}`) + (minutes ? ' ' + t('monetization:unavailable.retryIn', { minutes }) : ''));
}
```

Prefer hiding a rewarded button over explaining why it is disabled when the reason is a protection
(`CHILD_PROTECTION`, `NEW_USER_PROTECTION`, `PREMIUM_USER`, `ADS_DISABLED`): `useRewardedAd()` already
returns `available: false` for those.

`tests/contract/i18n.test.ts` keeps the catalogs honest: same keys and placeholders in every language, a
message for every decision code, Korean text actually translated, no purchase text in the ads namespace,
and protection messages that do not say why they apply (age, new user).
