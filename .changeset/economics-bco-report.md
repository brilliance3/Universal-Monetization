---
"@brilliance/monetization-revenue-engine": patch
"@brilliance/monetization-cli": patch
---

`bum economics --cost-report` reads real cost-optimizer reports. It looked for a top-level `simulation`, but reports keep it in `cost.simulation`, so every real report was refused. It now also counts all AI lines (speech, images, video and other units, not only tokens) and refuses measured usage that cost-optimizer marks as incomplete, instead of understating the AI cost.
