# @brilliance/monetization-config-schema

Shared contract of Universal Monetization: TypeScript types, a built-in config validator (results match `schemas/monetization.schema.json`), the fixed safety floor, the service-type presets, the Remote Config key mapping (`REMOTE_KEYS`, `parseRemoteValues`, `remoteValuesFromConfig`) and `resolveConfig` (preset → local config → remote values, safety floor last).

This is an engine package: pure TypeScript, no React, Firebase, Capacitor, Node or DOM dependency.

Part of [Brilliance Universal Monetization](https://github.com/brilliance3/universal-monetization) — a user-experience-first ad and cost-recovery SDK. Most apps should depend on `@brilliance/monetization` (which re-exports the engines) rather than on this package directly.

No runtime third-party dependencies. MIT licence.
