# Ports

Ports of the Universal Monetization engines to other languages. The TypeScript packages are the
reference; a port is correct when it reproduces `schemas/conformance/*.json`.

| Port | What | Check |
| --- | --- | --- |
| [`dart/`](dart) | Policy engine and frequency controller in pure Dart (Flutter-ready, no dependencies) | `cd ports/dart && dart run bin/conformance.dart` |
| [`dotnet/`](dotnet) | Policy engine and frequency controller in C# 9 / .NET Standard 2.1 (Unity 2021.2+) | `cd ports/dotnet && dotnet run --project Brilliance.Monetization.Policy.Conformance` |

Status: both pass all 239 policy vectors and all 17 frequency scenarios (40 checks), plus stored-state
checks (CI job `ports`). The frequency controllers store the same JSON as the TypeScript one; the app
supplies the storage. Not ported yet: the core lifecycle, consent and ad providers. Neither is published or
run inside Flutter or the Unity editor, so neither is a usable SDK on its own yet.

Rules for a port:

- Same decision for every vector; `reason` text is free. Never edit the vectors to make a port pass —
  regenerate them only from the TypeScript engine (`pnpm conformance:sync`) after an intended change.
- Keep the safety floor (hard-blocked contexts, child and consent rules) compiled in, as in
  `packages/config-schema/src/safety.ts`.
- No I/O, clock or state in the policy engine; callers pass frequency and new-user results in.
- The frequency controller takes its clock and storage from the caller, never throws on storage errors,
  and keeps fields it does not know when it writes state back.
