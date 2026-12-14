# @brilliance/monetization-reward-engine

Idempotent reward ledger (`RewardLedger`): one grant per completed rewarded ad, duplicate and late callbacks ignored, crash-recovered transactions marked abandoned, optional server verification (`pending_verification` → `confirmVerified`) with verification references for AdMob SSV.

This is an engine package: pure TypeScript, no React, Firebase, Capacitor, Node or DOM dependency.

Part of [Brilliance Universal Monetization](https://github.com/brilliance3/universal-monetization) — a user-experience-first ad and cost-recovery SDK. Most apps should depend on `@brilliance/monetization` (which re-exports the engines) rather than on this package directly.

No runtime third-party dependencies. MIT licence.
