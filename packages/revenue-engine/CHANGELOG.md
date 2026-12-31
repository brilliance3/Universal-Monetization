# @brilliance/monetization-revenue-engine

## 0.8.0

### Patch Changes

- 60d3811: `bum economics --cost-report` reads real cost-optimizer reports. It looked for a top-level `simulation`, but reports keep it in `cost.simulation`, so every real report was refused. It now also counts all AI lines (speech, images, video and other units, not only tokens) and refuses measured usage that cost-optimizer marks as incomplete, instead of understating the AI cost.

## 0.7.0

### Minor Changes

- 347bf59: `bum revenue-export`: IAP revenue from RevenueCat webhook events — deduped by event and transaction id, SANDBOX excluded, every figure labelled actual/estimate/unknown (missing values stay null, never 0). `bum experiment`: experiment proposals with guardrails and stop conditions that are never applied; refuses price keys, turning on formats the shipped config has off, and values outside the safety limits; `--readback` compares a published Remote Config template.

## 0.5.0

### Minor Changes

- 7d94d48: AI apps: usage tiers with daily and monthly quotas, rewarded top-ups and purchased credits (new `@brilliance/monetization-usage-engine`, config `ai`, `monetization.ai`); subscription expiry with offline grace and push updates (RevenueCat listener); per-user AI cost versus revenue (`computeUnitEconomics`, `bum economics` reading AppPilot metrics and cost-optimizer AI lines); `adTestMode()` and `ageSignalFromRange()`; audit rules UM013 (no purchase restore) and UM014 (AI data sharing without consent).

## 0.2.0

### Minor Changes

- 6194dfd: Phase 4:
  - Revenue export parsers (AdMob network report, BigQuery rows) and summaries.
  - `bum report` and `bum optimize` (proposals only; nothing is applied).

### Patch Changes

- 89d4c55: Phase 5:
  - `bum update` and config schema migration (`migrateConfig`).
  - Stored state from a newer SDK version is kept instead of reset.
  - Generated version constants and a package tarball check; READMEs for every package.
