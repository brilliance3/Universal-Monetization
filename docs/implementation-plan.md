# 구현 계획과 현황

상태 표기: ✅ 구현 + 자동 테스트로 검증 · 🟡 일부 구현 또는 자동 검증만으로는 완료 판단 불가 · ⬜ 미구현

> "자동 테스트 통과"는 **Mock Provider 기준**입니다. 실제 광고 공급자 계정과 네이티브 실기기가 필요한 항목은 자동 테스트 결과만으로 완료 처리하지 않습니다.

## Phase 1 — Core SDK (현재)

| # | 산출물 (spec §23.4) | 상태 | 근거 |
| --- | --- | --- | --- |
| 1 | Core SDK | ✅ | `packages/core`, `tests/integration/sdk.test.ts` (48) |
| 2 | Policy Engine | ✅ | `packages/policy-engine`, `tests/unit/policy-engine.test.ts` (47), 커버리지 100% |
| 3 | Context Engine | ✅ | `packages/context-engine`, 커버리지 100% |
| 4 | Frequency Controller | ✅ | `packages/frequency-controller`, 커버리지 99.1/97.5/100/100 |
| 5 | Mock Provider | ✅ | `packages/adapter-mock` |
| 6 | 서비스 유형별 Preset | ✅ | `presets/*.json` 7종, 계약 테스트로 JSON = 내장 Preset 확인 |
| 7 | JSON Schema | ✅ | `schemas/*.json` 5종, `tests/contract` (32) |
| 8 | 기본 CLI | 🟡 | detect·init·validate·audit·doctor·simulate·disable ✅, integrate는 dry run만, report·optimize·test·migrate·update ⬜(종료 코드 2) |
| 9 | Claude Code Skill | ✅ | `skills/universal-monetization` (문서 산출물, 실행 테스트 대상 아님) |
| 10 | 단위·통합 테스트 | ✅ | vitest 248개 + Playwright 10개 (`reports/test-report.json`) |
| 11 | React 예제 | ✅ | `examples/react-game`, Mock Provider 사용 |
| 12 | GitHub Actions CI | 🟡 | 워크플로 작성 완료. **GitHub에서 아직 실행되지 않음**(첫 push 후 확인 필요) |
| 13 | README·CLAUDE.md·개발/통합 문서 | ✅ | |

### Phase 1 범위 밖 (명시적 미구현)

| 항목 | 상태 | 비고 |
| --- | --- | --- |
| AdMob / AdSense / 기타 실제 광고 공급자 Adapter | ⬜ | Phase 2 |
| Google UMP 동의 Adapter, iOS ATT | ⬜ | `ConsentAdapter` 계약만 존재. 앱이 `setConsent()`로 직접 상태 전달 가능 |
| Capacitor / React Native / Flutter / Unity / 네이티브 바인딩 | ⬜ | |
| 인앱결제(Google Play Billing, StoreKit) | ⬜ | `EntitlementSource` 계약과 `restorePurchases()` 위임만 존재 |
| Firebase Remote Config / Analytics / Functions Adapter | ⬜ | `RemoteConfigSource` 계약 + 키 매핑(§11.1)만 존재 |
| 서버 측 보상 검증(SSV) 엔드포인트 | ⬜ | 클라이언트 원장의 `pending_verification` → `confirmRewardVerification()`만 구현 |
| 자체 홍보(House Ad / Cross Promotion) 콘텐츠·`useCrossPromotion` | 🟡 | `house_ad` 형식의 정책 처리만 구현. 예제는 앱 자체 UI로 표시 |
| 수익 수집·대시보드(`bum report`) | ⬜ | `revenue-engine`은 계산·권고만 |
| 웹 광고(AdSense, GPT) 정책 매핑 | ⬜ | |
| 다국어 동의·IAP 문자열 | ⬜ | universal-i18n 카탈로그 연동은 Phase 2 이후 |

## Phase 2 — 공급자·동의·플랫폼 (제안)

**목표:** Capacitor 기반 Android/iOS 앱에서 AdMob 보상형 광고를 **테스트 광고 ID로** 정책 엔진을 통과해 표시하고, Google UMP·ATT 동의가 정책 단계 2에 실제로 연결되는 것.

| 작업 | 패키지 (신규는 ★) | 완료 조건 |
| --- | --- | --- |
| 2.1 core 리팩터링: 공급자 레지스트리·원격 설정 로더 분리 | core | 동작 변경 없음, 기존 테스트 그대로 통과, monetization.ts < 500줄 |
| 2.2 AdMob Capacitor Adapter (rewarded, interstitial, 이후 banner) | ★ adapter-admob-capacitor | Mock 대체 시 계약 테스트(`provider.schema.json`) 통과. testMode에서 Google 테스트 ad unit 강제. 운영 ID는 빌드 설정에서만 주입 |
| 2.3 Google UMP + ATT ConsentAdapter | ★ adapter-consent-ump | `canRequestAds` 전에는 SDK 초기화·요청 0회(네트워크 감시 테스트). ATT는 동의와 별도 상태로 기록 |
| 2.4 Provider 계약 테스트 키트 | tests/contract | 모든 Adapter가 공유하는 행동 테스트(타임아웃, 중복 콜백, 보상 이벤트 순서) |
| 2.5 `bum integrate --apply` (Capacitor + React) | cli | 변경 전 diff 표시, git 깨끗할 때만 적용, 되돌리기 안내. 예제 프로젝트 사본에서 e2e |
| 2.6 `bum migrate` (직접 AdMob 호출 → SDK) | cli | UM001 발견 지점에 대한 수정 계획 생성(자동 수정은 dry run 기본) |
| 2.7 `bum test` (기기 검증 체크리스트 + 테스트 광고 실행) | cli | 실기기 결과는 `missing evidence`(종료 코드 3)로 남기고, 사람이 확인한 결과만 증거로 기록 |
| 2.8 Capacitor 예제 앱 | ★ examples/capacitor-game | Android 에뮬레이터 빌드는 CI, 실기기 검증은 수동 체크리스트 |

**사용자 승인·자격 증명이 필요한 것 (자동 진행 안 함)**
- AdMob 계정, 앱 등록, 운영 Ad Unit 생성
- UMP 메시지(GDPR·US 주법) 게시 — AdMob 콘솔 작업
- 실기기(Android/iOS) 테스트와 앱 스토어 심사 제출
- `app-ads.txt` 게시 도메인

**Phase 2에서 하지 않는 것:** 미디에이션, 배너 자동 새로고침 튜닝, 수익 최적화 자동화.

## Phase 3 이후 (개요)

| Phase | 내용 |
| --- | --- |
| 3 | Firebase: Remote Config Adapter, Analytics 이벤트 매핑(PII 없는 스키마 유지), Cloud Functions 보상 서버 검증(SSV), 계정 단위 빈도 상한(선택) |
| 4 | 수익·운영비 보고: AdMob Reporting/BigQuery 수집, cost-optimizer 보고서 결합, `bum report`, `bum optimize`(권고만, 확대는 승인 필요) |
| 5 | 배포·업데이트: changesets 릴리스, `bum update`, 스키마 버전 마이그레이션 |
| 6 | 확장: 웹 광고(AdSense/GPT), React Native·Flutter·Unity 바인딩, House Ad 카탈로그·`useCrossPromotion`, 인앱결제 Adapter |

## 운영 단계 롤아웃 (spec §24 권장)

1. 보상형 + 자체 홍보만 (모든 Preset 기본값)
2. 운영비 충당률·리텐션 측정 (최소 7일·30일 창, 30일 노출 1,000회 이상)
3. 충당률 100% 미만이면 비용 절감 먼저 검토 → 그래도 부족하면 관리자 승인 후 전면 광고를 Remote Config로 제한적으로 활성화
4. 충당률이 목표(130%)를 넘으면 강제 광고를 줄임
