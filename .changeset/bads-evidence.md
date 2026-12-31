---
"@brilliance/monetization-cli": minor
---

`bum evidence`: consent, entitlement, device and provider evidence for BADS (native `monetization-evidence` report plus a `bads.report` envelope with input SHA-256). Unrecorded checks are not-run (exit 3), never a pass. The `bum test` checklist now includes IAP-001…IAP-010; a payment sheet alone passes none of them. Consumer contract tests pin what the BADS Orchestrator and AppPilot read from `bum audit` and `bum report`.
