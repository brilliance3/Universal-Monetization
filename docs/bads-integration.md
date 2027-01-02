# BADS 연동

Universal Monetization은 BADS(Brilliance App Development System)의 **수익화 계층**입니다. 다른 BADS 도구와는 **CLI·JSON 보고서·스키마 파일로만** 연동하며 패키지 의존성을 만들지 않습니다(spec: "공통 레포 간 직접적인 강한 의존성을 만들지 않는다").

## 조사 방법과 범위

2026-12-14에 아래 저장소를 **읽기 전용**으로 내려받아 README, CLAUDE.md, CLI 명세, 패키지 구조, 스키마를 확인했습니다. 어떤 저장소도 수정하지 않았습니다.

| spec의 이름 | 실제 저장소 | CLI | 확인한 커밋 |
| --- | --- | --- | --- |
| app-strategist | brilliance3/app-strategist | `bas` | 516ea1d |
| app-architect | brilliance3/app-architect | `barch` | a40be3c |
| app-foundation | brilliance3/app-foundation | `baf` | df2f924 |
| app-publisher | brilliance3/app-publisher | `bap` | 6c6714f |
| design-system | brilliance3/design-system | (플러그인) | 60323a8 |
| universal-i18n | brilliance3/universal-i18n | `universal-i18n` | d634b84 |
| brilliance3-cost-optimizer | **brilliance3/cost-optimizer** | `bco` | f620cfe |
| brilliance3-app-auditor | **brilliance3/app-auditor** | `baa` | aa2510f |

> spec의 `brilliance3-cost-optimizer`, `brilliance3-app-auditor`라는 이름의 저장소는 없습니다. 실제 이름은 `cost-optimizer`, `app-auditor`이며 패키지 이름은 `brilliance-cost-optimizer`, `brilliance-app-auditor`입니다.

## 채택한 공통 규약 (확인됨)

| 규약 | 내용 | 적용 위치 |
| --- | --- | --- |
| 종료 코드 | 0 정상 · 1 위반 · 2 오류 · 3 근거 없음 | `packages/cli/src/io.ts` |
| `--format json` | stdout에는 JSON만 | 모든 `bum` 명령 |
| 보고서 envelope | `schemaVersion`, `reportType`, `tool{name,version}`, `generatedAt`, `project`, `status`, `summary`, `findings`, `limitations` | `schemas/report.schema.json` |
| 상태 어휘 | `pass` · `warning` · `fail` … | 보고서 `status` |
| 구현 상태 정직성 | 미구현 명령은 종료 코드 2 + "not implemented yet" | `bum migrate --apply` |
| 증거 부족 | 사람이 확인하지 않은 기기 검증은 종료 코드 3 | `bum test` (`monetization-device-test` 보고서) |
| 로컬 우선 | 네트워크·유료 API 호출 없음 | `bum` 전체 |

## 연동 지점

### cost-optimizer (`bco`) → `bum simulate` ✅ 구현·테스트

- 읽는 파일: `.cost/reports/latest.json`
- 읽는 필드: `tool.name === "brilliance-cost-optimizer"`, `schemaVersion` 1.x, `cost.monthlyCurrent`(number), `cost.currency`, `cost.basis`(unknown/assumed/measured/fixture), `generatedAt`. `cost-optimizer/schemas/report.schema.json`(f620cfe)에서 확인했습니다.
- `monthlyCurrent`가 null이면 종료 코드 3(근거 없음). 다른 도구의 보고서는 거부합니다.
- 역방향(bco가 수익 데이터를 읽는 것)은 없습니다.
- Phase 4: `bum report`도 같은 보고서를 읽고, `cost.monthlyOptimized`(숫자일 때)로 "절감 적용 시 충당률"을 함께 계산합니다. 광고를 늘리기 전에 비용 절감을 먼저 보라는 원칙(spec §24) 때문입니다. `monthlyOptimized`/`monthlySavings`는 `cost-optimizer/schemas/report.schema.json`의 `cost` 필수 필드(null 허용)로 확인했습니다.

### cost-optimizer (`bco`) → `bum economics` ✅ 구현·테스트 (Phase 11)

- 같은 보고서의 `cost.simulation`에서 **AI 항목 전체**(토큰, 음성, 이미지, 영상 등)를 읽어 사용자당 AI 원가를 계산합니다. 헤드라인 `cost.monthlyCurrent`는 첫 시나리오(기본 DAU 100) 값이라 실제 사용자 수로 나누면 틀리므로, `--dau`로 시나리오를 지정해야 합니다. 보고서도 같은 DAU로 만듭니다: `bco check --dau 300`.
- 읽는 필드: `cost.simulation.{basis, isFixturePricing, currency, usageCoverage, scenarios[].dau, scenarios[].levels.base.current.lines[]}`, 각 항목의 `label`·`category`·`priceRef`·`cost`·`status`. AI 항목은 `category`가 `ai`인 것. `category`가 없는 옛 보고서는 토큰 항목만 알아봅니다(`/input-token`·`/output-token`, `(input tokens)`·`(output tokens)`).
- 종료 코드 3: `cost.simulation`이 없음, fixture 가격, basis 미상, 해당 DAU 시나리오 없음, AI 항목 가격 미상, bco가 측정 사용량을 불완전하다고 표시함(`usageCoverage.complete`가 true가 아님).
- 검증: 실제 bco 0.6.0 출력(`tests/fixtures/cost-optimizer/check-0.6.0.json`)으로 `tests/contract/bads-consumers.test.ts`가 확인하고, AI 합계가 bco 자신의 합계와 같습니다.
- **주의**: cost-optimizer 보고서 스키마 1.0.0은 `cost.simulation`이 있다는 것만 정하고 안의 형식은 정하지 않습니다. 형식이 바뀌면 깨질 수 있습니다. 스키마에 AI 소계를 넣는 것(예: 1.1.0)은 cost-optimizer 쪽 제안이며 수행하지 않았습니다.

### AppPilot → `bum economics` 🟡 입력 형식 구현·테스트, 교차 실행 안 함 (Phase 11)

- 읽는 파일: AppPilot 관리 API `GET /admin/v1/metrics` 응답(`MetricsResult`)을 저장한 JSON. `snapshot.{appId, asOf, values}`, `values`의 11개 키(`totalUsers, dau, wau, mau, newUsers, reportsReceived, reportsOpen, errors, aiCalls, estimatedCostUsd, revenueUsd`)는 모두 number 또는 null이어야 합니다(`apppilot/docs/admin-api/metrics.response.schema.json`, 미병합 브랜치 `claude/apppilot-ai-platform-572imm` fe54052 기준).
- null은 "수집 안 함"으로 보고 0으로 바꾸지 않습니다. MAU가 null이면 `--users` 없이는 종료 코드 3.
- `revenueUsd`는 총수익, `estimatedCostUsd`는 AI 원가 추정(비AI 비용 포함 가능), `aiCalls`는 호출 1회 = 1단위로 간주하며 보고서 limitations에 적습니다. API를 직접 호출하지 않습니다(인증정보 불필요).
- 역방향: AppPilot의 `packages/bads-reports`는 `KNOWN_TOOL_NAMES`에 `brilliance-universal-monetization`이 없어 `bum` 보고서를 인식하지 못합니다. 추가는 AppPilot 저장소 변경이므로 제안만 합니다. AppPilot은 bco 보고서를 `^1.0.0`으로만 받으므로, bco 스키마를 올리면 AppPilot도 함께 맞춰야 합니다.

### app-auditor (`baa`) ← `bum audit` 🟡 형식만 확인, 자동 연동 없음

- baa에는 외부 플러그인 실행 기능이 없습니다. 외부 결과는 `.audit/manual-evidence.json` 항목(`target: "check:<id>"`, `status: pass|fail`, `type: "external-report"`, `verifiedBy`, `verifiedAt`, 선택 `commit`/`expiresAt`)으로만 넣을 수 있습니다(`app-auditor/src/core/evidence/manual.ts`, aa2510f).
- baa 규칙 `PRIV-007`(광고·분석 SDK가 있는데 tracking 동의 없음)은 `bum audit` UM012와 같은 위험을 봅니다. baa는 `react-native-google-mobile-ads` 등 **광고 SDK 패키지 이름**으로 감지하므로, AdMob Adapter를 설치한 앱(`@capacitor-community/admob` 포함, 예: `examples/capacitor-game`)부터 PRIV-007이 적용됩니다. 동의 흐름은 `createAdMobConsentAdapter` 사용으로 충족합니다(교차 실행 검증은 아직 안 함).
- 현재 `bum`은 manual-evidence 파일을 쓰지 않습니다. 사람이 `reports/monetization-audit.json`을 확인한 뒤 직접 기록하는 것이 baa의 원칙(사람이 검증)과 맞습니다.

### app-publisher (`bap`) 🟡 영향만 확인

- bap 규칙 `PLAY-007`(Ads declaration, `checker: ads-declaration`)은 광고 SDK(`@capacitor-community/admob`, `react-native-google-mobile-ads`, `expo-ads-admob`)가 설치되어 있는데 `app.hasAds === false`이면 실패합니다. Universal Monetization 자체(Mock만 사용)는 감지되지 않으므로, **AdMob Adapter를 설치한 앱은 `hasAds: true` 선언**이 필요합니다(Phase 2부터 해당, bap와 교차 실행 검증은 아직 안 함).
- `PLAY-008`(대상 연령·아동 정책)은 `privacy.audience`와 일치해야 합니다(수동 확인).

### app-architect (`barch`) ⬜ 미등록

- `data/integrations/modules.json`이 공통 모듈 레지스트리입니다(현재: app-strategist, design-system, universal-i18n, cost-optimizer, app-auditor, review2fix, apppilot, app-foundation, app-publisher). Universal Monetization은 **아직 등록되어 있지 않습니다**. 등록은 app-architect 저장소의 변경이므로 이 작업 범위에서 하지 않았습니다.
- 등록 시 제안 값: `id: universal-monetization`, `kind: runtime-package` + CLI `bum`, `runtimeDependency: true`, `installation: optional`, `projectMarkers: ["monetization.config.json"]`.

### app-foundation (`baf`) ⬜ 연동 없음 (설계상 호환)

- baf의 구현 모듈은 core·settings·offline·motion·haptics·audio·display·game-feedback·sharing(experimental)이며, `legal`(동의 기록), `subscription`(구매·복원·권한), `analytics`(동의 기반)는 **planned**입니다.
- 향후 연결: baf `subscription` → `EntitlementSource`, baf `legal` → `ConsentAdapter` 상태 공급, baf `audio` → `onAdStart`/`onAdEnd`에서 일시정지. 모두 앱 코드에서 연결하며 패키지 의존성은 만들지 않습니다.

### universal-i18n 🟡 카탈로그 제공, 앱이 복사해 사용

- SDK는 사용자에게 보이는 문자열을 만들지 않습니다(버튼·동의 화면은 앱 UI). Phase 9부터 `i18n/catalogs/{en,ko}`에 universal-i18n 형식(`<lang>/<ns>.json`, 중첩 키, `{x}` 자리표시자)의 카탈로그 두 개를 둡니다: `monetization`(보상 결과, 차단 코드별 안내, 광고 표시, 개인정보 설정), `monetizationPayment`(광고 제거 구매·복원 — 앱의 `critical` 네임스페이스에 추가).
- 앱은 파일을 자기 `locales/catalogs/<lang>/`로 복사하거나 키를 병합합니다. 패키지 의존성·자동 동기화는 없습니다. 차단 결정은 `unavailableMessageKey(decision)`(config-schema, core 재수출)로 키를 얻습니다.
- 문구는 원어민·법률 검토를 받지 않았으므로 `draft`로 등록해 universal-i18n의 결제 문구 검토 게이트를 거치게 합니다. 형식 일치는 `tests/contract/i18n.test.ts`가 검사합니다(universal-i18n 저장소 d634b84 기준, 그 저장소의 검사기로 실행하지는 않음).

### app-strategist (`bas`) · design-system ⬜ 연동 없음

- bas는 비즈니스 모델(무료·광고·프리미엄·일회성 구매)이 미정이면 가정으로 기록합니다. 그 결정이 Preset 선택의 입력이 될 수 있지만 현재 기계적 연동은 없습니다.
- design-system에는 casual-game 프로파일 등 화면 가이드가 있으며, 보상형 버튼·광고 고지 UI 패턴은 앞으로 그쪽 스킬에 추가하는 것이 자연스럽습니다(제안, 미수행).

### BADS Orchestrator → `bum audit` ✅ 소비자 계약 테스트 (BUM-01)

2026-12-30에 BADS-Orchestrator(`claude/pensive-fermat-jpqf9r`, `73330df`)를 읽기 전용으로 확인했습니다. 수정하지 않았습니다.

- **고정 버전:** `bads.tools.lock.json`이 universal-monetization **0.6.0 / `02029ef`(태그 `v0.6.0`)**, 허용 명령 `audit`만 고정합니다. 이 레포의 `main`·태그·`packages/cli/package.json`도 0.6.0이라 버전 차이는 없습니다. README가 v0.5.0으로 적혀 있던 것이 유일한 불일치였고 0.6.0으로 고쳤습니다.
- **읽는 것:** `bum audit --root . --format json --no-save`, 종료 코드 0·1만 허용, `reportType === "monetization-audit"`, `findings[].{id,severity,title,file,remediation,message}`. `error`는 차단(high), `warning`은 medium입니다.
- **AppPilot 연결(Orchestrator의 `packages/apppilot`):** `tool.name === "brilliance-universal-monetization"`의 `monetization-revenue-report`에서 `summary.{monthlyNetRevenue,currency,revenueBasis,revenueSource,monthlyCost,costBasis}`를 읽습니다.
- 위 두 가지를 그대로 옮긴 계약 테스트: `tests/contract/bads-consumers.test.ts`. 실패하면 소비자가 깨진다는 뜻이므로, 테스트를 고치지 말고 새 보고서 종류나 major 버전으로 냅니다.
- 다음 버전을 Orchestrator가 쓰려면 Orchestrator 쪽에서 lock을 갱신하는 별도 PR이 필요합니다(이 레포에서 하지 않음).

### BADS 전달용 증거 → `bum evidence` ✅ 구현·테스트, BO가 경고로 실행 (BUM-06)

- `reports/monetization-evidence.json`(native 보고서, `reportType: monetization-evidence`)과 `reports/monetization-evidence.bads.json`(envelope: `schemaVersion "1.0"`, `kind "bads.report"`, `projectId`, `runId`, `targetCommit`, `dirty`, `producer`, `mode`, `status`, `sections`, `evidence[]` SHA-256, `limitations`, `generatedAt`)을 씁니다.
- 영역: `policy`(정적 감사), `consent`(DEV-002·003·008·012), `entitlement`(DEV-010, IAP-001~011; 결제 시트 IAP-011과 권한 반영 IAP-002를 따로 기록), `device`(전체 체크리스트), `provider`(감지만, 실제 계정은 항상 not-run).
- 기록되지 않은 항목은 `not-run`, 일부만 기록되면 `unknown`이며 둘 다 통과가 아닙니다(종료 코드 3). 실패 기록이 있으면 `fail`(종료 코드 1).
- 기기 기록의 자유 메모(`notes`)는 개인정보가 들어갈 수 있어 내보내지 않습니다. 로컬 절대 경로도 넣지 않습니다.
- 소비자: BO PR #5(병합 `51a09b0`)가 `audit` 다음 단계로 실행하고 결과를 **경고로만** 보여 줍니다(소유자 결정). 판정은 `audit`만 정하고, not-run/unknown은 그대로 표시되며 통과로 세지 않습니다.

### 인앱 결제 수익 → `bum revenue-export` ✅ 구현·픽스처 테스트, 실데이터 미확인 (BUM-04)

- 입력: `@brilliance/monetization-ssv`의 `handleRevenueCatWebhook`이 기록한 이벤트(또는 RevenueCat 웹훅 본문 배열·JSON Lines). API 호출 없음.
- 같은 `event.id`의 재전송과 같은 `transaction_id`의 중복 청구·환불은 한 번만 셉니다. `SANDBOX`는 수익에서 빠지고 개수만 보고합니다.
- 통화별 gross/refunded는 `actual`(스토어 청구가, RevenueCat 보고값, 세금 포함 가능), 스토어 수수료·net·USD 환산은 `estimate`, 정산(payout)은 언제나 `unknown`. 값이 없으면 0이 아니라 `null`/`unknown`.
- 국가·월별 분해. `bum simulate`의 모의 수익은 여기에 들어오지 않습니다.
- 보고서: `monetization-revenue-export`. AppPilot·Cost Optimizer에는 `bum report --iap-export`로 넘깁니다. 환불 뒤 월 순수익이 `monetization-revenue-report`의 `monthlyIapRevenue`에 들어가고, 환불액·국가·월별 분해는 `data.iap`에 들어갑니다(아래 수익 관리 문서). BO가 읽는 요약 필드는 그대로입니다.

### 실험 제안 → `bum experiment` ✅ 구현·테스트 (BUM-05)

- 가설·주요 지표·가드레일·중단 조건·대상 비율(≤50%)·기간(7~60일)·비용 상한을 담은 제안서. `requiresOwnerApproval: true`, `applied: false`로 고정. Remote Config에 게시하지 않습니다.
- 거부: 알 수 없는 키(가격·구독 상품은 스토어 설정이라 대상 아님), 출시 설정에서 꺼진 광고 형식 켜기(`true`든 `1`이든, 심사 뒤 숨은 기능), 신규 사용자 보호 끄기·낮추기, 안전 한도 밖 값.
- 광고 노출을 늘리는 실험은 `publisherCheck.expandsAdLoad: true`로 표시하고 App Publisher 정책 확인과 소유자 승인을 요구합니다.
- 게시 뒤 `bum experiment --readback remoteconfig.json --proposal … --condition …`로 테스트 그룹의 조건 값과, 나머지 사용자의 기본값이 실험 전 값 그대로인지 대조합니다(불일치 종료 코드 1).

### BO 잠금 현황과 버전 차이 (2026-12-31 확인)

| 항목 | 값 |
| --- | --- |
| BO가 고정한 버전 | **0.11.1** / `ea869c7806879640681418cefa339e91905486db` / 태그 `v0.11.1` (BO PR #45, 병합 `196f2eb`) |
| `entry` / `entrySha256` | `packages/cli/dist/bin.js` / `8983dc15d97dfe899003e2df68333e4939be3f4460b9c742803ab8d1aa9dfaae` |
| `builtDigest` (20개 `packages/*/dist`) | `d097edd6ec4e458f245ab8dc05814d1a1e3d152f65800e821b9cd910c9ab42ca` |
| 이전 고정 | 0.7.0 `ad896cb`(BO #2) → 0.7.0 `5885c42`(BO 다른 세션, 버전 PR 전 커밋) → 0.8.0 `d088e1f`(BO #9) → 0.9.0 `46c088c`(BO #24) → 0.10.0 `0125db6`(BO #32) → 0.11.0 `d667b78`(BO #41) → 0.11.1 `ea869c7`(BO #45) |
| 설치 단계 | `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm -r --filter ./packages/** run build` |
| 허용 명령 | `audit evidence` (BO PR #5 병합 `51a09b0`; evidence는 경고만) |
| 이 레포 최신 버전 | **0.11.1** = BO 고정 버전. 후보 검사(BO `95e818e`) 68/68 `compatible`. 상세는 [BADS_HANDOFF.md](BADS_HANDOFF.md) |

BO가 전에 쓰던 0.6.0(`02029ef`)과 0.7.0의 차이:

| 영역 | 0.6.0 | 0.7.0 | BO 영향 |
| --- | --- | --- | --- |
| `bum audit` 출력 | `monetization-audit`, findings `{id,severity,title,file,remediation,message}` | 같음(필드 추가만) | 없음. 계약 테스트로 고정 |
| `bum report` 요약 | `monthlyNetRevenue,currency,revenueBasis,revenueSource,monthlyCost,costBasis` | 같음 | 없음 |
| `bum evidence` | 없음 | 새 명령(종료 코드 0·1·3, `monetization-evidence` + envelope) | BO PR #5가 경고 전용 단계로 연결 |
| `bum revenue-export`·`bum experiment` | 없음 | 새 명령 | BO는 허용하지 않음 |
| `bum test` 체크리스트 | DEV-001~012 | + IAP-001~010 | 없음(BO는 `test`를 부르지 않음) |
| 권한(`setAccount`, 웹훅 기록) | 없음 | 추가 | 없음(라이브러리 기능) |

BO 쪽 후보 검사(`node scripts/candidate.mjs universal-monetization <0.7.0 클론> --tools <잠긴 도구>`)는 현재 잠금과 후보 모두 22 pass / 0 fail / 0 skipped, 판정 `compatible`이었습니다. 이 레포에서 그 계약을 고정하는 테스트:

- `tests/contract/bads-consumers.test.ts`: BO 어댑터가 읽는 `bum audit`·`bum evidence`(PR #5)·`bum report` 필드와 종료 코드.
- `tests/contract/bads-handoff.test.ts`: `docs/BADS_HANDOFF.md`의 기계용 블록(버전·명령·단계·보고서 종류·종료 코드)이 코드와 맞는지.
- `tests/integration/evidence.test.ts`: `evidence` 영역별 상태와 not-run/unknown 처리.

0.8.0(아래 변경 포함)은 BO PR #9로 잠겼습니다(후보 검사 38/38 `compatible`, BO 전체 검사 통과). 그 뒤 0.9.0(웹 결제 기록 WEB-IAP-001~004)이 BO PR #24로 잠겼습니다(40/40 `compatible`). 이어서 0.10.0(웹 동의 기록 WEB-CMP-001~007)이 BO PR #32로(60/60 `compatible`), 0.11.0(웹 광고가 있는 사이트의 웹 평가)이 BO PR #41로(65/65 `compatible`), 0.11.1(사이트 코드의 웹 광고 태그 감지)이 BO PR #45로 잠겼습니다(68/68 `compatible`). 값과 절차는 [BADS_HANDOFF.md](BADS_HANDOFF.md) 5·7·8절에 있습니다.

- `bum report --iap-export`
- 웹 결제 권한(`createRevenueCatWebEntitlementSource`)
- IAP-011

### BO 잠금 갱신 절차

BO 저장소의 별도 PR로 합니다. 이 레포에서는 하지 않습니다(BO를 고치지 않는다는 원칙).

1. BO의 `scripts/lock.mjs` 표에서 `universal-monetization` 줄을 고칩니다. `audit`만 쓸 거면 그대로 두고, 증거 전달까지 쓸 거면 `allowedCommands`·`capabilities`에 `evidence`를 더합니다. `revenue-export`는 AppPilot 쪽 소비자가 생길 때 더합니다.
2. `universal-monetization` 클론을 `v0.7.0`(커밋 `ad896cb5d734d1837109c006c244acf30e7a42bc`)으로 체크아웃하고, `pnpm install --frozen-lockfile --ignore-scripts && pnpm -r --filter ./packages/** run build`를 실행합니다.
3. BO에서 `node scripts/lock.mjs <클론 디렉터리>`로 `bads.tools.lock.json`을 다시 만듭니다. `entrySha256`·`builtDigest`는 스크립트가 계산합니다. 손으로 넣지 않습니다.
4. BO 계약 테스트를 돌리고 잠금 diff를 검토합니다. `evidence`를 허용했다면 BO 어댑터에 `monetization-evidence` 정규화와 종료 코드 3(=not-run, 통과 아님) 처리가 필요합니다. `audit` 계약은 이 레포의 `tests/contract/bads-consumers.test.ts`가, `evidence` 출력은 `tests/integration/evidence.test.ts`가 고정합니다.

## 하지 않은 것

- 어떤 BADS 저장소에도 커밋·PR을 만들지 않았습니다.
- 위에서 "확인"이라고 쓴 것 외의 기능(예: 각 도구의 원격 서비스, 대시보드)은 가정하지 않았습니다.
