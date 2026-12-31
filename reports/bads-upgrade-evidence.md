# BADS 연동 업그레이드 — 수용 기준 증거 보고서 (BUM-01~06)

- 대상: `brilliance3/universal-monetization`, 브랜치 `claude/bads-bum-contract`, 기준 main `02029ef` (v0.6.0)
- 근거 문서: `11_universal_monetization_BADS_Integration_Upgrade_Spec_v1.0.md`, `00_BADS_Ecosystem_Upgrade_Master_Spec_v1.0.md`
- BADS Orchestrator(BO): `bads-orchestrator` `73330df`을 읽기 전용으로 조사. **BO는 수정하지 않았습니다.**
- 상태 표기: pass / fail / blocked / unknown / not-run / skipped. 모드: actual(이 환경에서 실제 실행) / fixture(픽스처·가짜 객체) / not-run.

## 1. 기준선 매트릭스 (변경 전, `02029ef`)

| 항목 | 기준선 | 근거 |
| --- | --- | --- |
| 패키지 버전 · 태그 · BO 잠금 | 0.6.0 · v0.6.0 · 0.6.0/`02029ef` 일치 | `bum --version`, `bads.tools.lock.json` |
| README 버전 표기 | **v0.5.0 (불일치)** | README 상태 줄 |
| BO가 실행하는 명령 | `bum audit --root . --format json --no-save`, 종료 0/1 | BO `packages/adapters/src/native.ts`, `allowedCommands: ["audit"]` |
| AppPilot이 읽는 보고서 | `monetization-revenue-report`의 `summary.monthlyNetRevenue` 등 | BO `packages/apppilot/src/reports.ts` |
| 계정별 권한 | 없음(기기 단위 캐시) | `packages/core/src/entitlements.ts` |
| 서버 쪽 결제 기록 | 없음(AdMob SSV만) | `packages/ssv` |
| 검증 수익 내보내기 | 광고 수익만(`bum report`), 인앱 결제 없음 | `packages/revenue-engine` |
| 실험 제안 | 감소 방향 `bum optimize`만 | `packages/cli/src/commands/optimize.ts` |
| BADS 전달용 증거 | 없음 | — |
| 실기기 체크리스트 | DEV-001~012 (결제 항목 없음) | `device-test.ts` |

## 2. 결정 기록 (ADR 요약)

1. **BO 계약은 소비자 테스트로 고정한다.** BO 코드를 의존성으로 가져오지 않고, BO 어댑터의 정규화와 AppPilot의 읽기를 테스트에 재현했다(BO 커밋 명시). BO 쪽 변경(새 명령 허용, 새 보고서 읽기)은 별도 BO PR의 몫이다.
2. **권한은 계정에 묶는다(선택).** `setAccount`를 부르지 않는 앱은 그대로다. 부르면 다른 계정의 캐시 권한은 적용되지 않고, 표시가 없는 예전 캐시는 안전하게 버린다(대가: 오프라인 프리미엄이 다음 온라인 확인까지 사라질 수 있음).
3. **늦은 응답은 시점으로 거른다.** 계정이 바뀌면 세대 번호를 올려, 그 전에 시작된 조회·복원 응답을 버린다. 새 계정에 대한 출처의 첫 응답 전까지는 계정 표시 없는 푸시도 무시한다. RevenueCat `originalAppUserId`를 계정 키로 쓰는 방안은 별칭(anonymous → logIn)에서 최초 id가 남아 잘못된 계정을 가리킬 수 있어 독립 리뷰 뒤 철회했다.
4. **웹훅은 인증 헤더 비교 + 이벤트 id 멱등 기록만 한다.** RevenueCat 웹훅에는 서명이 없다. 앱 권한의 출처는 여전히 RevenueCat `getCustomerInfo`다.
5. **수익 수치는 각각 출처를 단다.** 스토어 청구가 = actual, 환산·수수료·net = estimate, 정산 = unknown. 값이 없으면 `null`이지 0이 아니다. SANDBOX는 수익이 아니다.
6. **실험은 제안서일 뿐이다.** 게시·적용 경로가 없다. 가격, 꺼진 형식 켜기, 신규 사용자 보호 끄기, 안전 한도 밖 값은 거부한다. 노출 증가는 표시하고 BAP 확인과 소유자 승인을 요구한다.
7. **증거 보고서는 미확인을 통과로 만들지 않는다.** 공급자 섹션은 항상 not-run, 결제 시트만으로는 entitlement가 pass가 되지 않는다. 기기 기록의 자유 메모는 내보내지 않는다.

## 3. 수용 기준별 증거

| AC | 판정 | 모드 | 이 환경에서 확인한 것 | 확인하지 못한 것 (not-run) |
| --- | --- | --- | --- | --- |
| BUM-01 버전·계약 | pass | actual | 버전 일치, README 수정, `bum audit` 빈 프로젝트 → `monetization-audit`/pass/종료 0, `tests/contract/bads-consumers.test.ts` 4건 | BO 저장소에서 새 커밋으로 잠금 회귀 실행(BO PR 몫) |
| BUM-02 권한 E2E | **unknown** | fixture | 구매·중복 업데이트·복원·취소·갱신·환불·만료 유예·오프라인·스토어 오류·계정 전환·전환 전에 시작된 조회/복원·`initialize` 전 `setAccount`·늦은 푸시·로그아웃·익명(`entitlement-scenarios` 10건), 웹훅 인증·멱등·400/401/503(`revenuecat-webhook` 4건) | **실제 App Store/Play 영수증 검증, RevenueCat 실계정, 실기기 IAP-001~010 전부 not-run.** 결제 시트 표시는 통과로 치지 않음 |
| BUM-03 동의·UX 정책 | **unknown** | fixture | 동의 없음 → 전 형식 `CONSENT_REQUIRED`·요청 0건, 아동·아동 대상 앱 → `CHILD_PROTECTION`, 동의 연령 미만 → 비개인화+TFUA, 광고 제거 구매자 → 강제 광고 `PREMIUM_USER`·보상형만 선택, 오프라인 → preload/show 0건, 보호 문맥 7종 전면 차단(`policy-matrix` 8건) + 기존 `consent-timing` 14건 | 실기기 DEV-002/005/007/010/012 not-run |
| BUM-04 수익 내보내기 | **unknown** | fixture | 이벤트·거래 중복 제거, SANDBOX 제외, 통화별 gross/환불/수수료/net, USD·국가·월, 누락값·무데이터 unknown, 가격 없는 환불(`transactions` 6건, `revenue-experiment` 중 revenue-export 2건), 보고서 스키마 통과, 사용자 id 미포함 | 실제 RevenueCat 웹훅 데이터, 스토어 정산 대조 not-run. AppPilot 미연결 |
| BUM-05 실험 제안 | pass | actual | 제안서(승인 필요·미적용), 확대 표시, 거부 9종(`1`로 쓴 불리언, 신규 사용자 보호 낮추기 포함), readback은 테스트 그룹 값과 나머지 사용자 기본값을 함께 대조(`revenue-experiment` 중 12건) | 실제 Firebase Remote Config 게시·조건 not-run(소유자 승인 필요) |
| BUM-06 증거 전달 | **unknown** | actual(보고서 생성) | `bum evidence` 보고서 + `bads.report` envelope, 입력 sha256, 메모 미유출·이메일 형태 마스킹, 설정 없으면 policy not-run, `--platform`으로 빠진 플랫폼 표시, 기록 없으면 not-run/종료 3(`evidence` 9건) | BAA/BAP/AppPilot이 이 보고서를 읽는 것 not-run(소비자 미구현) |

BUM-02/03/04/06의 "unknown"은 구현이 없다는 뜻이 아니라, 수용 기준이 요구하는 실기기·실계정 증거가 없다는 뜻입니다.

## 4. 실행한 검증 (이 환경, 2026-12-30)

| 명령 | 결과 |
| --- | --- |
| `pnpm verify` (presets → versions → deps → lint → typecheck → build → test:coverage) | 통과. 48 파일 / 763 테스트(기준선 705). 커버리지 statements 97.92%, branches 93.77%, functions 97.89%, lines 99.24% (독립 리뷰 반영 후) |
| `pnpm pack:check` | 20개 패키지 정상 |
| BO 방식 `bum audit --format json --no-save` (빈 프로젝트) | `monetization-audit`, pass, 종료 0 |
| `bum evidence` (빈 프로젝트) | 종료 3 (not-run) |
| 독립 리뷰 | §6 참조 |

실행하지 않은 것: `pnpm test:e2e`(UI·예제 변경 없음), Dart·C#·Flutter 포트 테스트(포트 코드 변경 없음), 실기기, 실제 RevenueCat·스토어·Firebase·AdMob 계정, BO 저장소에서의 회귀 실행.

## 5. 공개 API·호환성

- 추가만: `Monetization.setAccount`, `Entitlements.accountKey?`, ssv RevenueCat 함수, revenue-engine 거래 함수, CLI `evidence`·`revenue-export`·`experiment`, 보고서 타입 3개, 발견 id 패턴 확장(IAP-/EVD-).
- 기존 동작: `setAccount`를 부르지 않으면 바뀌지 않음(레거시 테스트 포함). 저장 키·Preset·안전 한도 변경 없음.
- changesets: cli·core·config-schema·adapter-revenuecat·ssv·revenue-engine **minor**. 버전 올림·태그·npm 게시는 하지 않음(승인 필요).

## 6. 독립 리뷰

별도 에이전트가 구현 결론 없이 `git diff 02029ef..HEAD`만 받아 검토했습니다(읽기 전용, 실행 확인 포함). 13건 지적, 모두 처리:

| # | 심각도 | 지적 | 처리 |
| --- | --- | --- | --- |
| 1 | 높음 | 전환 전에 시작된 조회·복원·푸시가 새 계정 권한으로 저장됨(실행 확인) | 세대 번호로 늦은 응답 폐기, 새 계정 확인 전 미표시 푸시 무시. 회귀 테스트 |
| 2 | 높음 | 문서대로 `initialize()` 전에 `setAccount` 하면 같은 계정의 오프라인 캐시가 지워짐(IAP-004 위반, 실행 확인) | `setAccount`가 캐시를 먼저 읽고, 캐시 읽기는 한 번만. 순서 무관 테스트 |
| 3 | 중상 | 실험에서 `interstitial_enabled=1`로 꺼진 형식을 켤 수 있음 | SDK와 같은 불리언 해석으로 거부, `formatsTurnedOn` 계산 |
| 4 | 중 | 최소 세션·시간 0으로 신규 사용자 보호를 사실상 끌 수 있음 | 보호를 낮추는 변경 거부 |
| 5 | 중 | readback이 기본값으로 대체 비교해 전체 사용자 게시를 통과시킴 | 조건 값과 기본값(= 실험 전 값)을 따로 대조. 절대 경로 지원 |
| 6 | 중 | 설정이 없어도 policy 섹션 pass | not-run으로 표시 |
| 7 | 중하 | 무데이터일 때 USD 합계가 0 | unknown(null) |
| 8 | 낮음 | 킬스위치 `1`/`0` 방향 오분류 | 불리언 해석 후 비교 |
| 9 | 중 | `originalAppUserId`는 별칭 사용자에서 현재 계정이 아님 | 옵션 철회(#1의 시점 기반 처리로 대체) |
| 10 | 중하 | 다른 계정 캐시 위에 `setEntitlements`가 병합 | 현재 계정 것이 아니면 기본값에서 시작 |
| 11 | 중하 | `--platform`으로 다른 플랫폼이 빠진 사실이 안 보임 | 한계 문구 + envelope `platforms` |
| 12 | 낮음 | 손으로 고친 기록의 이메일이 그대로 나감 | 이메일 형태 마스킹 |
| 13 | 낮음 | 가격 없는 환불 이벤트가 누락됨 | `CUSTOMER_SUPPORT` 취소를 환불로 보고 net unknown |

리뷰에서 문제없다고 본 것: 수익 계산(픽스처 손계산 일치), 웹훅 인증·멱등·상태 코드, `setAccount`를 안 쓰는 앱의 동작, 가격 변경 불가, `--format json`의 stdout.

## 7. 남은 위험

1. 실제 결제·영수증 증거가 전혀 없다. IAP-001~010을 실기기에서 기록하기 전에는 BUM-02를 pass로 볼 수 없다.
2. RevenueCat 웹훅 필드명은 문서 기준이며 실제 전달로 확인하지 않았다.
3. 계정 전환 보호는 앱이 `setAccount`를 부를 때만 작동한다. 새 계정에 대한 출처의 첫 응답 뒤에 도착하는 이전 계정의 푸시는 구분할 수 없다(RevenueCat 로그인을 먼저 하라고 문서화).
4. Dart·C#·Flutter 포트에는 계정 묶음이 없다. 포트는 권한을 캐시하지 않고 앱이 `setAdsRemoved`로 넘기므로 계정 간 누수 경로는 없지만, 로그인 전환 때 값을 다시 넘기는 것은 앱이 해야 한다.
5. BO는 여전히 `audit`만 허용한다. `evidence`·`revenue-export`를 BADS가 쓰려면 BO 잠금·허용 명령 변경 PR이 별도로 필요하다.
6. 수익의 actual은 스토어 청구가이며 세금이 포함될 수 있고, 정산액과 다르다.
