---
"@brilliance/monetization-cli": minor
---

`bum test` and `bum evidence` now evaluate the web when the project shows web ads (the AdSense or GPT tag, or the Brilliance AdSense/GPT adapters), not only when it sells on the web. A site with web ads but no RevenueCat Web Billing is checked on the web consent checks (WEB-CMP-001..007) and no longer asked for the web purchase checks (WEB-IAP), which also applies with `--platform web`; its entitlement section stays not-run and says why. The consent checks always apply once the web is evaluated, and with neither web ads nor web purchases `--platform web` still asks for every web check.
