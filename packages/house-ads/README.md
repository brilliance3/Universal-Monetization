# @brilliance/monetization-house-ads

House ads: promotions for the developer's own apps, products and features (the `house_ad` format).
First-party only — no third-party code, no network calls, no identifiers.

- `validateCatalog(json)` — checks a catalog against the rules in `schemas/house-ad-catalog.schema.json` (https links or in-app paths only, length limits, known contexts, RFC 3339 dates, no unknown fields).
- `selectHouseAd(catalog, selection, random?)` — filters by context, dates, locale, platform, owned products (`hideIfOwned`), audience (`childSafe` only under child-directed or under-age treatment) and per-item daily caps, then picks by weight, avoiding the last item shown.
- `HouseAdRotation` — local impression/click history (rolling 24 h, clock-rollback safe) for rotation and caps.

Whether a house ad may appear at all is still decided by the policy engine first. In React use
`useCrossPromotion({ catalog, rotation })` from `@brilliance/monetization-react`; everything is
re-exported from `@brilliance/monetization`.

This is an engine package: pure TypeScript, no React, Firebase, Capacitor, Node or DOM dependency. MIT licence.
