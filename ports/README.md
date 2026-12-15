# Ports

Ports of the Universal Monetization engines to other languages. The TypeScript packages are the
reference; a port is correct when it reproduces `schemas/conformance/*.json`.

| Port | What | Check |
| --- | --- | --- |
| [`dart/`](dart) | Policy engine in pure Dart (Flutter-ready, no dependencies) | `cd ports/dart && dart run bin/conformance.dart` |
| [`dotnet/`](dotnet) | Policy engine in C# 9 / .NET Standard 2.1 (Unity 2021.2+) | `cd ports/dotnet && dotnet run --project Brilliance.Monetization.Policy.Conformance` |

Status: both pass all 239 policy vectors (CI job `ports`). Not ported yet: the frequency controller
(`frequency-vectors.json` is ready for it), the core lifecycle, storage, consent and ad providers. Neither
is published or run inside Flutter or the Unity editor, so neither is a usable SDK on its own yet.

Rules for a port:

- Same decision for every vector; `reason` text is free. Never edit the vectors to make a port pass —
  regenerate them only from the TypeScript engine (`pnpm conformance:sync`) after an intended change.
- Keep the safety floor (hard-blocked contexts, child and consent rules) compiled in, as in
  `packages/config-schema/src/safety.ts`.
- No I/O, clock or state in the policy engine; callers pass frequency and new-user results in.
