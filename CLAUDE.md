# universal-monetization — Claude Code 작업 지침

- 이 레포는 BADS의 수익화 계층이다. 목표는 **수익 극대화가 아니라 이용자 경험 보호 + 운영비 충당**이다. 이 원칙과 충돌하는 변경은 하지 않는다.
- 게이트: `pnpm verify` (presets:check → versions:check → deps:check → lint → typecheck → build → test:coverage). 릴리스 전에는 `pnpm pack:check`도 통과시킨다. 커밋 전 반드시 통과시킨다. UI/예제 변경 시 `pnpm test:e2e`도 실행한다.
- **테스트·커버리지 임계값을 낮추거나 테스트를 skip/삭제하지 않는다.** 정책 엔진·빈도 제어·컨텍스트 엔진은 95% 이상(`vitest.config.ts`).
- 안전 하한선(`packages/config-schema/src/safety.ts`)은 완화하지 않는다. 게임 진행·멀티플레이·미러링·결제·인증·백그라운드 중 광고 금지, 아동 대상 서드파티 광고 금지, 동의 전 서드파티 광고 요청 금지.
- 모든 광고 요청은 Policy Engine을 거친다. 앱/예제 코드에서 광고 SDK를 직접 호출하지 않는다(`bum audit` UM001).
- 엔진 패키지(config-schema, context/frequency/policy/reward/revenue-engine)는 React·Firebase·Capacitor·Node·DOM에 의존하지 않는다(ESLint + `tools/audit/check-deps.mjs`가 강제). 런타임 서드파티 의존성 0개 유지.
- 패키지 간 순환 참조 금지. 새 패키지는 `tools/audit/check-deps.mjs`의 레이어 규칙에 등록한다. 쓰지 않는 패키지를 미리 만들지 않는다.
- 버전 상수(`SDK_VERSION`, `TOOL_VERSION`)는 손으로 고치지 않는다. `pnpm versions:sync`가 package.json에서 생성한다(릴리스는 `pnpm release:version`).
- 저장 상태(빈도·보상 원장)와 설정 스키마는 같은 major 안에서 필드 추가만 한다. 깨지는 변경은 새 저장 키 또는 `CONFIG_MIGRATIONS` 단계가 필요하다.
- Preset 수정은 `tools/scripts/presets.source.mjs`에서 하고 `pnpm presets:sync`로 `presets/*.json`과 생성 TS를 갱신한다.
- `schemas/*.json`은 플랫폼 공통 계약이다. 바꾸면 `tests/contract`와 TS 타입을 함께 맞춘다(계약 테스트가 불일치를 잡는다).
- 정책 엔진 동작을 의도적으로 바꾸면 `pnpm conformance:sync`로 `schemas/conformance/policy-vectors.json`을 갱신하고 차이를 검토한다. 테스트를 통과시키려고 벡터만 재생성하지 않는다.
- SDK 메서드는 reject하지 않는다(생성자의 appId 검증 제외). 외부 호출은 모두 timeout + try/catch.
- 개발·테스트는 Mock Provider 또는 Google 테스트 광고 ID만 사용한다. 실제 광고 요청·클릭 금지. 운영 광고 ID·서비스 계정·API 키를 코드나 보고서에 넣지 않는다.
- 실제 광고 계정·결제 계정·Firebase 프로젝트 생성/배포는 사용자 승인과 인증정보 확보 후에만 한다.
- 미구현 기능을 구현 완료로 표시하지 않는다. 미구현 CLI 명령은 종료 코드 2와 "not implemented yet"을 반환한다. 문서의 상태 표기(✅/🟡/⬜)를 실제와 맞춘다.
- CLI 규약(BADS 공통): 종료 코드 0/1/2/3, `--format json`은 stdout에 JSON만, 보고서 envelope은 `schemas/report.schema.json`.
- BADS 관련 레포(이름이 바뀌어도 id 유지): app-strategist(bas), app-architect(barch), app-foundation(baf), app-publisher(bap), design-system, universal-i18n, cost-optimizer(bco), app-auditor(baa). 연동은 CLI·JSON 보고서·스키마로만 하고 패키지 의존성을 만들지 않는다. 상세: `docs/bads-integration.md`.
