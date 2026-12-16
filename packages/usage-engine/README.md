# @brilliance/monetization-usage-engine

AI usage tiers and quotas for AI apps: a free tier and paid tiers unlocked by entitlements, daily and monthly quotas, rewarded-ad top-ups (granted only after server-side verification) and purchased credits that never expire (App Store Review Guideline 3.1.1). It also records the user's permission to send content to a third-party AI provider (guideline 5.1.2(i)).

The pure functions (`evaluateAiUsage`, `consumeAiUsage`, `grantAiUnits`, `resolveAiTier`) run the same on the client and on your server. **Enforce quotas on the server**: the client `AiUsageMeter` can be reset by reinstalling the app, so it only drives the UI and skips calls the server would refuse.

This is an engine package: pure TypeScript, no React, Firebase, Capacitor, Node or DOM dependency.

Part of [Brilliance Universal Monetization](https://github.com/brilliance3/universal-monetization) — a user-experience-first ad and cost-recovery SDK. Most apps should depend on `@brilliance/monetization` (which re-exports the engines) rather than on this package directly.

No runtime third-party dependencies. MIT licence.
