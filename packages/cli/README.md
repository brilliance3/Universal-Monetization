# @brilliance/monetization-cli

`bum` — the Universal Monetization CLI: detect, init, validate, audit, doctor, simulate, integrate, migrate, test, remote-config, report, optimize, update, disable. Local-first: reads and writes project files only; no ad, store, Firebase or reporting API is called.

Exit codes: 0 ok · 1 policy violation · 2 usage/internal error (including not-implemented) · 3 missing evidence. `--format json` prints only JSON. Reports use the BADS envelope (`schemas/report.schema.json`).

```bash
npx @brilliance/monetization-cli detect
npx @brilliance/monetization-cli audit --strict
```

Part of [Brilliance Universal Monetization](https://github.com/brilliance3/universal-monetization) — a user-experience-first ad and cost-recovery SDK. Most apps should depend on `@brilliance/monetization` (which re-exports the engines) rather than on this package directly.

No runtime third-party dependencies. MIT licence.
