# @brilliance/monetization-context-engine

App-state model for ad decisions: the 21 app contexts, their categories (active / transition / sensitive / inactive), natural-break detection and a foreground-time tracker (`ContextTracker`) that ignores background time and clock rollback.

This is an engine package: pure TypeScript, no React, Firebase, Capacitor, Node or DOM dependency.

Part of [Brilliance Universal Monetization](https://github.com/brilliance3/universal-monetization) — a user-experience-first ad and cost-recovery SDK. Most apps should depend on `@brilliance/monetization` (which re-exports the engines) rather than on this package directly.

No runtime third-party dependencies. MIT licence.
