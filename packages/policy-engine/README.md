# @brilliance/monetization-policy-engine

The 7-step ad decision as pure functions (`evaluatePolicy`): global enablement → privacy & age → purchases → context & placement → new-user protection → concurrency & frequency → provider state. Also builds privacy request options (non-personalised, child-directed, under age of consent, test mode).

This is an engine package: pure TypeScript, no React, Firebase, Capacitor, Node or DOM dependency.

Part of [Brilliance Universal Monetization](https://github.com/brilliance3/universal-monetization) — a user-experience-first ad and cost-recovery SDK. Most apps should depend on `@brilliance/monetization` (which re-exports the engines) rather than on this package directly.

No runtime third-party dependencies. MIT licence.
