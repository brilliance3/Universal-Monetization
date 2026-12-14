# AGENTS.md

AI 코딩 에이전트(Claude Code, Codex 등)를 위한 안내입니다. 규칙의 원본은 [CLAUDE.md](CLAUDE.md)이며, 이 파일은 요약입니다.

- Setup: `pnpm install` (Node ≥ 20, pnpm 10)
- Gate: `pnpm verify` — 반드시 통과해야 합니다. 예제/React 변경 시 `pnpm build && pnpm test:e2e`.
- Never: 테스트 skip/삭제, 커버리지 임계값 하향, 안전 하한선 완화, 앱 코드에서 광고 SDK 직접 호출, 실제 광고 요청, 비밀정보 커밋.
- Layout: `packages/*` (엔진·어댑터·core·react·cli), `schemas/` (공통 계약), `presets/` (생성물 — `tools/scripts/presets.source.mjs`를 수정), `tests/{unit,integration,contract,e2e}`.
- Docs to keep in sync: `docs/implementation-plan.md`의 구현 상태 표.
