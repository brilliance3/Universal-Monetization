# @brilliance/monetization-revenue-engine

Cost-recovery calculation (`computeCostRecovery`), deterministic policy recommendations over 7- and 30-day windows (`recommendPolicy`; increases always need approval), cost-optimizer report parsing, and revenue export parsing/summaries (AdMob API network report, BigQuery `ad_impression` rows). No I/O and no API calls.

This is an engine package: pure TypeScript, no React, Firebase, Capacitor, Node or DOM dependency.

Part of [Brilliance Universal Monetization](https://github.com/brilliance3/universal-monetization) — a user-experience-first ad and cost-recovery SDK. Most apps should depend on `@brilliance/monetization` (which re-exports the engines) rather than on this package directly.

No runtime third-party dependencies. MIT licence.
