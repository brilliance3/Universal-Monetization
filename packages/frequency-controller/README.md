# @brilliance/monetization-frequency-controller

Persistent frequency limits counted on impressions: rolling 24 h daily caps, per-session caps, cooldowns, a shared budget for full-screen forced formats and new-user protection. State survives restarts and resists clock rollback. Stored state from a newer SDK version is read without resetting limits.

This is an engine package: pure TypeScript, no React, Firebase, Capacitor, Node or DOM dependency.

Part of [Brilliance Universal Monetization](https://github.com/brilliance3/universal-monetization) — a user-experience-first ad and cost-recovery SDK. Most apps should depend on `@brilliance/monetization` (which re-exports the engines) rather than on this package directly.

No runtime third-party dependencies. MIT licence.
