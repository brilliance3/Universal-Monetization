---
name: universal-monetization
description: Add, review or tune ads/monetization in a game, app or web service with Brilliance Universal Monetization (bum CLI + @brilliance/monetization SDK), protecting user experience first. Use when asked to add rewarded/interstitial ads, monetize an app, cover operating costs with ads, audit ad placement or ad-related privacy (consent, children), or migrate direct AdMob calls behind a policy engine.
---

# Universal Monetization

목표는 **이용자 경험을 지키면서 운영비를 충당하는 최소한의 광고**입니다. 수익 극대화를 요청받아도 아래 안전 규칙은 바꾸지 않습니다.

## 절대 규칙

- 게임 진행·실시간 멀티플레이·화면 미러링·결제·로그인·백그라운드 중 광고 금지. 이 규칙을 끄는 코드를 쓰지 않는다.
- 아동 대상 앱/아동 사용자에게 서드파티 광고 금지. 동의 확인 전 서드파티 광고 요청·SDK 초기화 금지.
- 앱 코드에서 광고 SDK를 직접 호출하지 않는다. 모든 광고는 `monetization.show*()`를 거친다.
- 개발·테스트는 Mock Provider 또는 Google 테스트 광고 ID만. 실제 광고를 요청하거나 클릭하지 않는다.
- 운영 ad unit ID·서버 키·서비스 계정을 코드에 넣지 않는다. 계정 생성·운영 배포는 사용자 승인 후에만.
- 광고 확대(전면 광고 활성화, 빈도 증가)는 사용자에게 근거를 보여 주고 승인을 받은 뒤에만.
- 구현되지 않은 것(IAP Adapter, 계정 단위 빈도 상한 등)을 동작한다고 말하지 않는다. AdMob/UMP/ATT·Firebase·SSV는 구현됐지만 실기기·실제 계정 검증 전이라고 알린다.

## 작업 흐름

1. **감지** — `bum detect --format json`. 플랫폼·프레임워크·광고/IAP/동의 SDK·추천 Preset 확인. → `references/platform-detection.md`
2. **검수(현재 상태)** — `bum audit`. UM001(직접 호출), UM003(비밀정보)이 있으면 먼저 보고. → `references/audit-checklist.md`
3. **Preset 결정** — 서비스 유형과 대상 연령을 사용자에게 확인. 아동 포함 여부는 추측하지 않는다. → `references/policy-presets.md`
4. **설정** — `bum init --preset <id>` → 필요한 값만 덮어쓰기 → `bum validate`(종료 코드 0).
5. **통합** — `bum integrate`로 계획·diff 확인 → 사용자 확인 후 깨끗한 git 트리에서 `bum integrate --apply`(또는 수동 변경). 기존 직접 광고 호출은 `bum migrate` 계획대로 옮긴다. → `references/integration-workflow.md`
   - SDK 생성(`testMode`는 빌드 환경에서 유도), `initialize()`
   - 앱 상태 → `setContext()`, 판/작업 완료 → `recordSessionCompleted()`
   - 동의 → Capacitor는 `createAdMobConsentAdapter`(UMP/ATT), 그 외(웹 CMP 포함) `setConsent()`. 연령 → `setAge()`, 구매 → RevenueCat이면 `createRevenueCatEntitlementSource`, 아니면 `setEntitlements()`
   - 웹 게임 광고 → `createAdSenseH5Provider`. 자체 홍보 → `useCrossPromotion({ catalog })`
   - 보상형 버튼은 `check('rewarded').allowed`일 때만 표시, 보상은 `onReward`에서만
   - `onAdStart`/`onAdEnd`로 오디오·타이머 정지/재개
   - AI 앱 → `ai` 설정 + `monetization.ai`(동의·쿼터·보상형 충전). 서버에서도 usage-engine으로 한도 집행. → `docs/integration-guide.md` §5b
   - `testMode`는 `adTestMode({ isProductionBuild, liveAdsEnabled })`로, 연령은 OS 신호를 `ageSignalFromRange()`로 변환
6. **검증** — 앱 테스트를 Mock Provider로 실행, gameplay 중 광고 없음 확인, `bum audit` 재실행. → `references/advertising-safety.md`
7. **운영비** — 사용자가 수익·비용 수치를 주면 `bum simulate`. 권고는 보고만 하고 자동 적용하지 않는다. → `references/revenue-optimization.md`
8. **보고** — 변경 파일, 검증 결과(자동/수동 구분), 남은 수동 확인(`bum test` 체크리스트, 스토어 선언, UMP 메시지)을 정리. `bum test`의 기기 결과는 사람이 확인한 것만 기록한다.

## 명령 요약

| 명령 | 용도 | 상태 |
| --- | --- | --- |
| `bum detect` | 환경 감지 | 구현 |
| `bum init --preset <id>` | 설정 생성 | 구현 |
| `bum validate` | 설정 검증 | 구현 |
| `bum audit [--strict]` | 정책·보안 검수 | 구현 |
| `bum doctor` | 설정 진단 | 구현 |
| `bum simulate` | 운영비 충당률 | 구현 |
| `bum integrate [--apply]` | 통합 계획 + diff, 적용(깨끗한 git 트리만) | 구현 |
| `bum migrate [--apply]` | 직접 광고 호출(UM001) 교체 계획, `--apply`는 각 위치에 표시(깨끗한 git 트리만) | 구현 |
| `bum test [--record …]` | 실기기 체크리스트·증거 기록 | 구현(증거 없으면 종료 코드 3) |
| `bum remote-config` | Firebase Remote Config 템플릿(현재 설정과 같은 값) | 구현(파일만 생성, 게시하지 않음) |
| `bum disable --apply` | 광고 끄기 | 구현 |
| `bum report` | 수익 내보내기 파일(AdMob API 응답·BigQuery 결과) + 운영비(cost-optimizer) → 충당률 보고서 | 구현(로컬 파일만 읽음, API 호출 없음) |
| `bum economics` | 사용자당 AI 원가 대비 수익(AppPilot 지표·cost-optimizer simulation 입력) | 구현(로컬 파일만, 권고는 비용 절감 방향만) |
| `bum optimize --metrics …` | 권고 → Remote Config 감소 변경안 | 구현(적용·게시하지 않음, 확대는 승인 항목으로만) |
| `bum update [--apply]` | 이 CLI 버전 대비 SDK 패키지·설정 스키마·Remote Config 템플릿 점검 | 구현(레지스트리 조회·패키지 설치 없음, `--apply`는 설정 마이그레이션만) |

종료 코드: 0 정상 · 1 위반 · 2 오류/미구현 · 3 근거 없음. 자동화에서는 `--format json`을 사용한다.
