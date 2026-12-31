---
"@brilliance/monetization-cli": minor
---

Web consent checks: `bum test --record <id> --platform web` records WEB-CMP-001..007 (the real IAB TCF CMP: no ad request before the decision, accept, reject, partial consent, withdrawal, outside the EEA, real TCData matching the adapter). `bum evidence` counts them in the consent section, so a web project's consent is no longer always not-run; it passes only when all seven passed. The fake CMP of the automated tests never counts.
