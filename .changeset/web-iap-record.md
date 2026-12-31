---
"@brilliance/monetization-cli": minor
---

Web purchase checks: `bum test --record <id> --platform web` records WEB-IAP-001 (the RevenueCat Web Billing sheet) apart from WEB-IAP-002 (the entitlement applied), plus WEB-IAP-003 (same entitlement in the mobile app) and WEB-IAP-004 (account switch). `bum evidence` counts them in the entitlement section; the web sheet alone never passes it. Web is evaluated when `--platform web` is given or the project uses `@revenuecat/purchases-js`; other projects keep their platforms. `bum detect` lists RevenueCat (Web). The web has no consent device check yet, so web consent stays not-run.
