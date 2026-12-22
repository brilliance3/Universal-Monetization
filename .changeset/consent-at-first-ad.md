---
"@brilliance/monetization": minor
"@brilliance/monetization-config-schema": minor
"@brilliance/monetization-adapter-admob": minor
"@brilliance/monetization-cli": minor
---

Ask for consent (UMP + ATT) right before the first ad instead of at app start. New default `consentTiming: 'first_ad'`; `'app_start'` keeps the previous behaviour. Adds `isConsentPending()`, `requestConsent()`, `ConsentAdapter.promptsUser` and device check DEV-012. Source: docs/release-lessons.md #H.
