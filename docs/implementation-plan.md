# 구현 계획과 현황

상태 표기: ✅ 구현 + 자동 테스트로 검증 · 🟡 일부 구현 또는 자동 검증만으로는 완료 판단 불가 · ⬜ 미구현

> "자동 테스트 통과"는 **Mock Provider 기준**입니다. 실제 광고 공급자 계정과 네이티브 실기기가 필요한 항목은 자동 테스트 결과만으로 완료 처리하지 않습니다.

## Phase 1 — Core SDK (완료)

| # | 산출물 (spec §23.4) | 상태 | 근거 |
| --- | --- | --- | --- |
| 1 | Core SDK | ✅ | `packages/core`, `tests/integration/sdk.test.ts` (48) |
| 2 | Policy Engine | ✅ | `packages/policy-engine`, `tests/unit/policy-engine.test.ts` (47), 커버리지 100% |
| 3 | Context Engine | ✅ | `packages/context-engine`, 커버리지 100% |
| 4 | Frequency Controller | ✅ | `packages/frequency-controller`, 커버리지 99.1/97.5/100/100 |
| 5 | Mock Provider | ✅ | `packages/adapter-mock` |
| 6 | 서비스 유형별 Preset | ✅ | `presets/*.json` 7종, 계약 테스트로 JSON = 내장 Preset 확인 |
| 7 | JSON Schema | ✅ | `schemas/*.json` 5종, `tests/contract` (32) |
| 8 | 기본 CLI | ✅ | detect·init·validate·audit·doctor·simulate·disable. (Phase 2에서 integrate --apply·migrate·test 추가, Phase 3에서 remote-config, Phase 4에서 report·optimize, Phase 5에서 update 추가) |
| 9 | Claude Code Skill | ✅ | `skills/universal-monetization` (문서 산출물, 실행 테스트 대상 아님) |
| 10 | 단위·통합 테스트 | ✅ | vitest 248개 + Playwright 10개 (`reports/test-report.json`) |
| 11 | React 예제 | ✅ | `examples/react-game`, Mock Provider 사용 |
| 12 | GitHub Actions CI | ✅ | `ci.yml`·`security.yml`·`release.yml`이 PR과 main에서 실행되고 통과함(PR #1·#5, main). `android-example.yml`(수동)은 아직 실행하지 않음 |
| 13 | README·CLAUDE.md·개발/통합 문서 | ✅ | |

### Phase 1 범위 밖 (명시적 미구현)

| 항목 | 상태 | 비고 |
| --- | --- | --- |
| AdMob / AdSense / 기타 실제 광고 공급자 Adapter | 🟡 | AdMob(Capacitor) Phase 2, AdSense H5(웹) Phase 6, GPT(웹) Phase 7 — 아래 표 참조. 기타 ⬜ |
| Google UMP 동의 Adapter, iOS ATT | 🟡 | Phase 2 구현(Capacitor). 실기기 미검증 |
| Capacitor / React Native / Flutter / Unity / 네이티브 바인딩 | 🟡 | Capacitor는 Adapter + 예제(Phase 2). React Native는 문서화만(Phase 6, 미검증). Flutter(Dart)·Unity(C#)는 정책 엔진(Phase 7)·빈도 제어(Phase 8)·Core 광고 흐름(Phase 9) 포팅 🟡(벡터 전부 통과). Flutter AdMob Provider·UMP 동의(Phase 10) 🟡(가짜 백엔드 테스트만, 기기 미실행). Unity 광고 SDK 바인딩 ⬜ |
| 인앱결제(Google Play Billing, StoreKit) | 🟡 | Phase 6: RevenueCat(Capacitor) `EntitlementSource`. 스토어 직접 연동·실제 구매 미검증 |
| Firebase Remote Config / Analytics / Functions Adapter | 🟡 | Phase 3 구현 — 아래 표 참조. 실제 프로젝트 미검증 |
| 서버 측 보상 검증(SSV) 엔드포인트 | 🟡 | Phase 3 구현(`packages/ssv`, Functions 예제). 배포·실제 콜백 미검증 |
| 자체 홍보(House Ad / Cross Promotion) 콘텐츠·`useCrossPromotion` | ✅ | Phase 6: `packages/house-ads` 카탈로그·순환, `useCrossPromotion`, 예제·E2E |
| 수익 수집·대시보드(`bum report`) | 🟡 | Phase 4: 내보내기 파일 기반 보고서. API 직접 수집·대시보드 UI는 없음 |
| 웹 광고(AdSense, GPT) 정책 매핑 | 🟡 | Phase 6: AdSense H5 Ad Placement API Adapter, Phase 7: GPT Adapter, Phase 9: TCF v2.2 CMP 동의 Adapter(모두 가짜 런타임으로만 검증) |
| 다국어 동의·IAP 문자열 | 🟡 | Phase 9: `i18n/catalogs/{en,ko}` (universal-i18n 형식), 계약 테스트. 원어민·법률 검토 안 됨(`draft`) |

## Phase 2 — 공급자·동의·플랫폼 (구현, 실기기 검증 대기)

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

### Phase 2 현황

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 2.1 core 리팩터링 | ✅ | `monetization.ts` 817 → 494줄. `providers.ts`·`config-state.ts`·`persisted.ts`·`entitlements.ts`·`consent.ts`·`rewards.ts`·`util.ts`로 분리. 기존 테스트 그대로 통과 |
| 2.2 AdMob Capacitor Adapter | 🟡 | `packages/adapter-admob` (계획의 두 패키지 adapter-admob-capacitor·adapter-consent-ump를 **하나로 합침**: 같은 플러그인 하나만 감싸므로). rewarded·interstitial·rewarded_interstitial·app_open·banner(🟡 가짜 플러그인·실제 v9 enum 계약 테스트만, 실기기 미검증). testMode에서 Google 데모 ad unit 강제. 플러그인 동작을 재현한 가짜 플러그인 + 실제 v9 타입·enum 계약 테스트로 검증. **실제 광고 표시·실기기 미검증** |
| 2.3 UMP + ATT ConsentAdapter | 🟡 | `createAdMobConsentAdapter`. `canRequestAds` 전 SDK 초기화·광고 요청 0회를 통합 테스트로 확인(`tests/integration/admob.test.ts`, 가짜 플러그인 호출 기록 기준). 실제 UMP 폼·ATT 프롬프트는 실기기 미검증 |
| 2.4 Provider 계약 테스트 키트 | ✅ | `tests/contract/provider-kit.ts` — 결과 스키마, 상태별 노출·보상, 중복 콜백, 지연 보상, 멈춘 SDK, core 경유 보상 1회. Mock·AdMob 둘 다 통과 |
| 2.5 `bum integrate --apply` | ✅ | 깨끗한 git 트리에서만 적용, 적용 전 diff 표시, 되돌리기 안내. 새 파일·package.json·`<App />` 1곳 감싸기만 수정. 의존성 설치는 하지 않음 |
| 2.6 `bum migrate` | ✅ | UM001 파일의 모든 직접 호출 지점별 교체 계획. `--apply`(Phase 7)는 깨끗한 git 트리에서 각 지점 위에 `TODO(bum-migrate UM001)` 주석만 넣음(멱등). 호출 자체의 자동 재작성은 하지 않음 — 보상 처리·앱 흐름은 사람이 판단 |
| 2.7 `bum test` | ✅ | 기기 체크리스트 10항목, 사람이 기록한 결과만 증거(`monetization.device-evidence.json`), 증거 없으면 종료 코드 3 |
| 2.8 Capacitor 예제 앱 | 🟡 | `examples/capacitor-game`: 플랫폼별 자동 선택(앱 AdMob+UMP, 웹 AdSense+TCF CMP 또는 Mock, `selectAdStack` 단위 테스트, 웹 두 모드 브라우저 확인), 웹 빌드·audit --strict·브라우저 스모크 ✅, Android 프로젝트 생성 ✅. **Gradle 빌드 미실행**(개발 환경에 Android SDK 없음, 수동 워크플로 `android-example.yml` 미실행), iOS 프로젝트 미생성, 실기기 ⬜ |

**사용자 승인·자격 증명이 필요한 것 (자동 진행 안 함)**
- AdMob 계정, 앱 등록, 운영 Ad Unit 생성
- UMP 메시지(GDPR·US 주법) 게시 — AdMob 콘솔 작업
- 실기기(Android/iOS) 테스트와 앱 스토어 심사 제출
- `app-ads.txt` 게시 도메인

**Phase 2에서 하지 않는 것:** 미디에이션, 배너 자동 새로고침 튜닝, 수익 최적화 자동화.

## Phase 3 — Firebase (구현, 실제 프로젝트 검증 대기)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 3.1 Remote Config Adapter | 🟡 | ★ `packages/adapter-firebase` `createRemoteConfigSource` — Firebase JS SDK(`fromFirebaseWeb`)와 `@capacitor-firebase/remote-config`(`fromCapacitorFirebase`). §11.1 키만 읽고, 앱 내장 기본값(`default`/`static`)은 무시. 실제 SDK 타입과 계약 테스트, core 경유 통합 테스트(kill switch, 안전 하한선, 잘못된 페이로드, fetch 실패). **실제 Firebase 프로젝트 미검증** |
| 3.1b `bum remote-config` | ✅ | 현재 설정과 같은 값의 Remote Config 템플릿 파일 생성. 왕복(템플릿 → `parseRemoteValues` → 같은 설정) 테스트. 게시는 하지 않음 |
| 3.2 Analytics 이벤트 매핑 | 🟡 | `createAnalyticsForwarder`: 이벤트 → `um_*` 이벤트, 열거형 파라미터만, 허용 문자 외 값 폐기, 앱 ID·세션 ID 미전송, `allowed()` 동의 게이트. 실제 Firebase 콘솔 수신 미검증 |
| 3.3 보상 서버 검증(SSV) | 🟡 | ★ `packages/ssv`(Node): ECDSA 서명 검증, Google 공개 키 캐시·갱신, 타임스탬프·ad unit 확인, 트랜잭션 중복 제거, 판정 조회. 클라이언트: AdMob `ssv` 옵션이 `custom_data`에 `verificationRef`를 넣고 `showRewarded()`가 반환. `examples/firebase-functions`(Firestore 저장, 타입 검사만). 로컬 생성 키로 단위·종단 테스트. **콜백·키 파일 형식은 기억에 기반, 실제 AdMob 콜백·Google 키 파일과 대조하지 않음. 배포하지 않음** |
| 3.4 계정 단위 빈도 상한 (선택) | ⬜ | 하지 않음. 서버 상태·계정 식별·오프라인 동작 설계가 필요하고, 사용자 보호 목적상 기기 단위 상한으로 충분한지 먼저 판단해야 함 |

**사용자 승인·자격 증명이 필요한 것 (자동 진행 안 함)**
- Firebase 프로젝트 선택·생성, Blaze 요금제, Functions·Firestore 규칙 배포
- Remote Config 템플릿 게시
- AdMob 콘솔에서 보상형 ad unit별 SSV 콜백 URL 설정

## Phase 4 — 수익·운영비 보고 (구현, 실제 계정 데이터 미검증)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 4.1 AdMob Reporting / BigQuery 수집 | 🟡 | `revenue-engine`: AdMob API `networkReport` 응답 파서, BigQuery 결과 파서, 정규화 파일, 일·형식별 요약(eCPM, 30일 환산), BigQuery SQL 생성(`bum report --print-sql`, 입력 검증). **수집(API 호출·쿼리 실행)은 하지 않음**: BADS 로컬 우선 규약과 인증정보 미보유. 응답 형식은 문서 기억에 기반한 고정 데이터로만 테스트, 실제 계정 응답과 대조하지 않음 |
| 4.2 cost-optimizer 보고서 결합 | ✅ | `monthlyOptimized`/`monthlySavings`를 읽어 절감 적용 시 충당률을 함께 계산. 필드는 cost-optimizer 스키마에서 확인 |
| 4.3 `bum report` | ✅ | 내보내기 파일 + 운영비 → `monetization-revenue-report`. 통화 불일치·데이터 없음은 종료 코드 3, 짧은 기간은 외삽 표시 |
| 4.4 `bum optimize` | ✅ | 권고 → Remote Config 감소 변경안, 수동 조치, 승인 항목. 적용·게시 안 함. 제안이 현재보다 느슨하지 않은지 검증 |

**사용자 승인·자격 증명이 필요한 것:** AdMob API OAuth 클라이언트·토큰, Firebase–BigQuery 내보내기 연결, BigQuery 쿼리 비용.

## Phase 5 — 배포·업데이트 (구현, 게시하지 않음)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 5.1 changesets 릴리스 | 🟡 | `pnpm release:version`(버전 + 버전 상수 재생성 + lockfile), `versions:check`(verify에 포함), `tools/scripts/check-pack.mjs`(실제 `pnpm pack` tarball 검사, CI·게시 전 실행). 저장소 사본에서 `release:version` → 0.2.0 → 상수 동기화 → 빌드 → tarball 검사까지 수행해 확인. 이 검사로 11개 패키지의 README 누락을 발견해 추가함. **npm 게시는 하지 않음**(사용자 승인·NPM_TOKEN 필요), GitHub 워크플로 미실행 |
| 5.2 `bum update` | ✅ | 프로젝트의 SDK 패키지(설치 버전/선언 범위)를 이 CLI의 릴리스 세트와 비교(older/newer/mixed), 설정 스키마 상태, Remote Config 템플릿 키 비교. `--apply`는 설정 마이그레이션만. 레지스트리 조회·패키지 설치 없음 |
| 5.3 스키마 버전 마이그레이션 | ✅ | `migrateConfig()` + `CONFIG_MIGRATIONS`(현재 단계 없음 — 1.x가 첫 major). 빈도 상태·보상 원장의 상위 버전 상태를 초기화하지 않고 읽고 보존 |

**사용자 승인이 필요한 것:** npm `@brilliance` 스코프·NPM_TOKEN, `release` 환경 보호 규칙, 첫 게시.

## Phase 6 — 확장 (구현, 실제 계정·기기 검증 대기)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 6.1 House Ad 카탈로그·`useCrossPromotion` | ✅ | `packages/house-ads`(엔진: 카탈로그 검증, 기간·로캘·플랫폼·컨텍스트·아동 안전 필터, 가중치 선택, 24시간 노출 상한·직전 항목 회피, 시계 되감기 안전). `schemas/house-ad-catalog.schema.json` 계약 테스트. React `useCrossPromotion`(정책 `house_ad` 판단 + 프리미엄·아동 제한). react-game 예제·E2E |
| 6.2 웹 광고 | 🟡 | `packages/adapter-adsense`: AdSense H5 Games Ad Placement API(rewarded·interstitial), 동의 후에만 스크립트 로드, 기본 테스트 모드(`data-adbreak-test="on"`), 비개인화 요청, 아동 대상 요청 거부. 가짜 런타임 + 공급자 계약 키트로 검증. `bum audit`가 `adBreak(`·`adsbygoogle.push(`·`googletag.display` 직접 호출을 UM001로 검출. **API 형식은 문서 기억에 기반, Google 스크립트·AdSense 계정으로 실행하지 않음.** GPT는 Phase 7(7.4), 웹 CMP는 Phase 9(9.1) |
| 6.3 인앱결제 Adapter | 🟡 | `packages/adapter-revenuecat`: RevenueCat Capacitor `getCustomerInfo`/`restorePurchases` → `Entitlements`(활성 entitlement만, remove-ads 매핑). 실제 `@revenuecat/purchases-capacitor@15.2.0` 타입 계약 테스트, SDK 통합 테스트(remove-ads → 전면 광고 차단, 오프라인 시 캐시 유지). **RevenueCat 프로젝트·스토어 샌드박스 구매·실기기 미검증.** StoreKit/Play Billing 직접 연동 ⬜ |
| 6.4 React Native·Flutter·Unity | 🟡 | `schemas/conformance/policy-vectors.json`(239개, TS 엔진에서 생성, `pnpm conformance:sync`, 계약 테스트가 불일치 검출) — 다른 언어 포팅의 기준. React Native 사용법 문서(`docs/cross-platform.md`, RN 런타임 미검증). Flutter·Unity: Phase 7(7.7) 참조. 빈도 제어 벡터는 Phase 7(7.1) |

**하지 않은 것(의도):** 엔진 패키지를 RN 전용으로 복제하지 않음(같은 코드 사용), 실제 광고·결제 계정 사용 없음.

## Phase 7 — 미구현 보완·게시 준비·포팅 (구현, 실제 계정·기기 검증 대기)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 7.1 빈도 제어 적합성 벡터 | ✅ | `schemas/conformance/frequency-vectors.json`(17개 단계형 시나리오: 노출·세션·사용 시간·재시작·시계 되감기/점프·정리) + 스키마. TS 엔진에서 생성(`pnpm conformance:sync`), 계약 테스트가 불일치·누락 코드 검출 |
| 7.2 배너 | 🟡 | `PERSISTENT_FORMATS`, Provider `hide()`, Core `showBanner`/`hideBanner`/`isBannerVisible`: 정책이 바뀔 때마다 다시 판단해 게임 진행·결제·동의 철회·광고 제거·킬 스위치 시 스스로 내리고 다시 허용되면 다시 표시, 로드 중 상태 변화도 처리. AdMob(`showBanner`/`removeBanner`, 데모 배너 unit, 실제 v9 enum 계약), React `useBanner`, 계약 키트 규칙(banner 지원 시 `hide` 필수), `bum test` DEV-011. **실기기 미검증** |
| 7.3 `bum migrate --apply` | ✅ | 깨끗한 git 트리에서 UM001 파일의 모든 직접 호출 위에 `TODO(bum-migrate UM001)` 주석(멱등). 호출은 바꾸지 않음(보상·흐름은 사람이 판단), 그래서 UM001은 실제 이전 전까지 남음 |
| 7.4 Google Publisher Tag(웹) | 🟡 | `packages/adapter-gpt`: rewarded, 게임 수동 전면(opt-in, 제한 접근 형식), banner. 테스트 모드에서는 앱이 준 테스트 ad unit만 요청. 가짜 `googletag` + 공급자 계약 키트 + `@types/google-publisher-tag` 컴파일 계약. **gpt.js·Ad Manager 네트워크 미검증** |
| 7.5 npm 게시 준비 | ✅(문서·점검) / ⬜ 게시 | `docs/release.md`, `pnpm release:preflight`(익명·읽기 전용 레지스트리 점검, publish 작업에도 추가). 게시는 소유자의 scope·토큰·승인 필요 |
| 7.6 실기기·실계정 체크리스트 | ✅(문서) | `docs/verification-checklist.md`: AdMob(DEV-001~011), AdSense, GPT, RevenueCat, Firebase + 기록 양식. **항목 자체는 아직 아무도 수행하지 않음** |
| 7.7 Flutter·Unity 포팅 | 🟡 | `ports/dart`(순수 Dart), `ports/dotnet`(C# 9, netstandard2.1): 정책 엔진만, 239/239 벡터 통과(CI `ports` 작업). 빈도 제어는 Phase 8(8.1), Core·광고 공급자 ⬜, Flutter 앱·Unity 에디터에서 실행 안 함, 게시 안 함 |

**사용자 승인이 필요한 것:** npm scope 소유 확인·`access` 결정·`NPM_TOKEN`·첫 게시, 실기기·실계정 검증 수행.

Phase 7은 PR #5로 병합되었고 버전 PR #6으로 모든 패키지가 0.3.0이 되었습니다(npm 미게시).

## Phase 8 — 포팅 확장 (구현, Flutter 앱·Unity 에디터 미실행)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 8.1 Dart·C# 빈도 제어 포팅 | 🟡 | `ports/dart/lib/frequency.dart`, `ports/dotnet/.../FrequencyController.cs`: 17개 시나리오·40개 판정 전부 TS와 일치(CI `ports` 작업). TS와 같은 저장 JSON 형식, 더 새 버전·모르는 필드 보존, 손상·과도한 중첩 데이터는 새 상태로 시작, 저장소 오류는 무시(러너의 저장 상태 검사). 돌연변이 검사로 러너가 결함을 잡는 것을 확인. **Flutter 앱·Unity 에디터에서 실행 안 함, 게시 안 함.** Core 생명주기·동의는 Phase 9(9.3), 실제 광고 공급자 ⬜ |

## Phase 9 — 웹 동의·문구·Core 포팅 (구현, 실제 CMP·Flutter 앱·Unity 에디터 미실행)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 9.1 웹 CMP 동의 Adapter | 🟡 | `packages/adapter-tcf`: IAB TCF v2.2 `__tcfapi` → `ConsentState`(목적 1 동의 + 목적 2·7·9·10 동의/정당한 이익 + Google vendor 755, 개인화는 목적 3·4 동의 추가). CMP 없음·오류는 `unknown`, 결정 전은 `required`, 이후 결정은 `onChange`로 전달, `showPrivacyOptions` 선택 지원. 제한 광고(limited ads)는 쓰지 않음. 가짜 CMP 단위 테스트 18개 + core 통합 3개(동의 전 요청 0회, 철회 시 중단). **실제 CMP·Google 스크립트 미검증**(체크리스트 WEB-CMP-001~007, `bum test --record … --platform web`으로 기록해 `bum evidence` consent 영역에 반영) |
| 9.2 동의·결제 문구 | 🟡 | `i18n/catalogs/{en,ko}/monetization.json`·`monetizationPayment.json`(universal-i18n 형식), config-schema `unavailableMessageKey`·`retryMinutes`·`MESSAGE_NAMESPACES`. 계약 테스트: 언어 간 키·자리표시자 일치, 모든 차단 코드에 문구, 결제 문구 분리. **원어민·법률 검토 안 됨**: `draft`로 등록해 universal-i18n 검토 게이트를 거치게 함 |
| 9.3 Dart·C# Core 광고 흐름 포팅 | 🟡 | `schemas/conformance/session-vectors.json`(작성 당시 25개 시나리오·190 단계, Phase 10에서 27개·208 단계, TS core + Mock Provider에서 생성) — 초기화·동의 대기·아동·광고 제거 시 공급자 미초기화, 지연 초기화·재시도, 준비 상태, 회로 차단기, 표시 결과, 노출 집계, 보상 1회 정산, 사용 시간 적립. `ports/dart/lib/session.dart`, `ports/dotnet/.../Session.cs`가 전부 일치(CI `ports` 작업). 돌연변이 검사(동의·아동·광고 제거 초기화 조건, 노출 집계, 회로 차단기, 재시도, 사용 시간 상한·백그라운드, 보상 조건, no_fill 코드)를 러너가 모두 잡는 것을 확인. 원격 설정·설정 검증·배너·하우스 광고·SSV·권한 저장은 포팅 안 함. **Flutter 플러그인·Unity 광고 SDK 바인딩 없음, Flutter 앱·Unity 에디터에서 실행 안 함, 게시 안 함** |

## Phase 10 — Flutter AdMob Provider (구현, Flutter 앱·실기기·AdMob 계정 미검증)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 10.1 세션 `preload` 포팅 | 🟡 | TS core의 정책 게이트 `preload`를 Dart `Monetization.preload`·C# `Preload`로 포팅. 세션 벡터 형식 2: `preload` 단계와 호출 기록 추가, `preload/gated-by-policy`·`preload/provider-cannot-load` 시나리오(27개·208 단계). 계약 테스트: 동의·게임 진행·오프라인·광고 제거·아동이면 로드 0회. 변이 검사(사전 검사 제거·오프라인 검사 제거·빈도 제한 적용·요청 옵션 누락)를 두 러너가 모두 잡음 |
| 10.2 Flutter AdMob Provider·UMP 동의 | 🟡 | `ports/flutter_admob`(`google_mobile_ads` 9.x): 보상형·전면 `AdMobProvider`(테스트 모드는 Google 데모 ad unit 고정, 정책이 허용할 때만 개인화, 로드 시간 초과 시 늦게 온 광고 해제, no fill → `no_fill`, 보상 유예), `UmpConsentAdapter`(UMP 양식, iOS는 UMP 뒤 앱이 넘긴 ATT 요청, 동의 연령 미만이면 ATT 안 함, 개인정보 옵션), `GoogleMobileAdsBackend`만 플러그인을 import. 가짜 백엔드 테스트 35개(세션을 거친 동의·아동·안전하지 않은 컨텍스트·전면 preload·NO_FILL·회로 차단기 포함), CI `flutter` 작업. **Flutter 앱·실기기·AdMob 계정에서 실행 안 함, 게시 안 함**(체크리스트 §1b). 배너·앱 오프닝·SSV·수익 이벤트 없음 |

## Phase 11 — AI 앱·캐주얼 게임 수익화 (구현, 실제 스토어·계정·AppPilot 미검증)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 11.0 현황 분석·스토어 정책 확인 | 🟡 | `docs/store-policies.md`. App Store 지침(2026-10-16판)은 원문, Google Play·AdMob은 네트워크 제한으로 검색 요약만 확인 — 출시 전 원문 재확인 필요 |
| 11.1 AI 사용량 등급 | 🟡 | `packages/usage-engine`(순수 함수 + `AiUsageMeter`, 커버리지 95% 임계값), config `ai`, core `monetization.ai`, ai-service Preset. 무료 등급만 보상형 충전, 서버 검증 후 지급, 구매 크레딧 만료 없음, 데이터 공유 동의. 단위 32개 + core 통합 7개. **실제 AI 백엔드·서버 측 쿼터 집행 없음**(클라이언트 계량은 우회 가능하므로 비용이 큰 호출은 서버에서도 막아야 함). Dart·C# 포팅 안 함 |
| 11.2 구독 만료·권한 동기화·복원 | 🟡 | 만료일 + 오프라인 유예 3일, `EntitlementSource.subscribe`, RevenueCat `expirationDate`·업데이트 리스너 매핑, `bum audit` UM013. 통합 12개. **실제 App Store·Play 구매·복원·RevenueCat 리스너 미검증** |
| 11.3 사용자당 AI 원가 대비 수익 | 🟡 | `computeUnitEconomics`, `bum economics`(`monetization-unit-economics` 보고서), AppPilot `MetricsResult`·cost-optimizer simulation AI 항목 입력. 단위 14개 + CLI 4개 + 실제 bco 0.6.0 보고서 계약 2개. **실제 AppPilot 출력과 교차 실행 안 함**(문서화된 형식의 fixture만) |
| 11.4 기본값·테스트/운영 분리·연령 신호 | 🟡 | 정책 엔진 동작은 바꾸지 않음(AdMob 로드·종료 금지, 행동 2회당 1회 이하는 기존 하한선이 충족). `adTestMode`(예제 두 개 사용), `ageSignalFromRange`, UM014. **OS 연령 API 실기기 호출 안 함** |
| 11.5 cost-optimizer·AppPilot 연동 제안 | ⬜ | AppPilot `KNOWN_TOOL_NAMES`에 `bum` 보고서 추가, bco 스키마에 AI 소계 추가, app-architect 등록 — 모두 다른 저장소 변경이라 `docs/bads-integration.md`에 제안만 기록 |

## Phase 12 — AI 사용량 엔진 포팅 (구현, Flutter 앱·Unity 에디터 미실행)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 12.1 AI 사용량 적합성 벡터 | ✅ | `schemas/conformance/usage-vectors.json`(22개 시나리오, TS usage-engine에서 생성, `pnpm conformance:sync`), 스키마·계약 테스트(모든 코드·제안·지급 결과, 시계 되감기, 참조 상한, 보상형 충전은 무료 등급에서만) |
| 12.2 Dart·C# 포팅 | 🟡 | `ports/dart/lib/usage.dart`, `ports/dotnet/.../UsageEngine.cs`(순수 함수만). 두 러너 모두 22/22. 변이 검사(유료 등급 충전 제안, 동의 무시, 시계 되감기, 사용 순서, 중복 지급, 하루 경계 오프셋, 초과 사용 누락, 참조 상한)를 모두 잡음. 저장소 기반 계량기는 Phase 13, 세션 연결 없음, Flutter 앱·Unity 에디터에서 실행 안 함, 게시 안 함 |

## Phase 13 — AI 사용량 계량기 포팅 (구현, Flutter 앱·Unity 에디터 미실행)

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 13.1 Dart·C# `AiUsageMeter` | 🟡 | `ports/dart/lib/usage.dart` `AiUsageMeter`, `ports/dotnet/.../UsageMeter.cs`: TS와 같은 저장 JSON, `load` 전 활동 병합(같은 날·같은 달만, 이른 동의 응답 우선, 크레딧 합산, 참조 200개), 더 새 버전·모르는 필드 보존, 손상 상태는 새로 시작, 저장소 오류 무시, 서버 사본 교체, 실패한 지급은 저장 안 함. 두 러너가 TS 계량기 단위 테스트와 같은 사례를 검사. 변이 검사(이른 크레딧 누락, 이른 동의 무시, 모르는 필드 누락, 지난 날 사용량 병합, 실패한 지급 저장)를 모두 잡음. 세션 연결 없음(앱이 서버 검증 후 `grant` 호출), Flutter 앱·Unity 에디터에서 실행 안 함, 게시 안 함 |
| 13.2 검사 보강 | ✅ | "실패한 지급은 저장 안 함" 검사가 같은 시각에 실행돼 저장 여부를 구별하지 못하던 것을 TS 단위 테스트와 두 러너에서 고침(시계를 움직인 뒤 확인). Dart 상태 파서가 `dataSharingConsent` 키가 없는 상태를 받아들이던 TS와의 차이를 고침 |

## Phase 14 — 실제 앱 6개 출시 교훈 반영 ([release-lessons.md](release-lessons.md))

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| 14.1 동의는 첫 광고 직전에 | 🟡 | 출처 #H, gravity_tetris #52. core `consentTiming`(기본 `'first_ad'`), `ConsentAdapter.promptsUser`(AdMob UMP는 네이티브에서 true), `isConsentPending()`, `requestConsent()`. 대기 중에는 SDK 초기화·광고 요청·미리 로드 없음, `check()`는 동의를 가정해 답함, 보상형은 동의 뒤 표시, 전면은 이번만 동의로 대체, 기록 후 재실행 시 조용히 갱신. 통합 테스트 14개(`tests/integration/consent-timing.test.ts`). **SDK 경로는 실기기 미검증**(DEV-012). Dart·C#·Flutter 포트에는 반영 안 함(포트는 동의 상태를 앱이 넘김) |
| 14.2 Capacitor 플러그인 프록시(thenable) | ✅ | 출처 #G, marblemaze #47. 어댑터 코드는 이미 안전. `then`을 가진 가짜 플러그인 회귀 테스트, provider-guide 규칙 9 |
| 14.3 광고 제거 상품 진단 + 서버 스위치 심사 위험 | 🟡 | 출처 #I·#J·#O. `checkRemoveAdsOffer()` 단위·계약 테스트 완료, 실제 RevenueCat·스토어 미검증. 문서: 연동 가이드 §6, store-policies 2.1·5.6 |
| 14.4 빈도 기본값 근거 · 출시 체크리스트 · README 상태 | ✅ | 문서만. Preset 값은 이미 같아 바꾸지 않음. verification-checklist §4b, advertising-policy §3, README 상태(실제 근거가 있는 범위만) |

## Phase 15 — BADS 연동 업그레이드 (BUM-01~06, [reports/bads-upgrade-evidence.md](../reports/bads-upgrade-evidence.md))

| 작업 | 상태 | 근거 / 남은 것 |
| --- | --- | --- |
| BUM-01 버전·BO 계약 | ✅ | BO 잠금 0.11.1/`ea869c7`/`v0.11.1`(BO #45), 후보 검사 `compatible`(68/68). `tests/contract/bads-consumers.test.ts`·`bads-handoff.test.ts` |
| BUM-02 권한 E2E | 🟡 | `setAccount`(전환 전 응답·미확인 푸시 무시), 웹훅 기록(`handleRevenueCatWebhook`). 시나리오는 가짜 RevenueCat·픽스처로만 통과. **실제 영수증 검증·실기기(IAP-001~011) 미실행**. Dart·C# 포트는 권한을 저장하지 않고 앱이 `setAdsRemoved`로 넘기므로 계정 전환 시 값을 다시 넘기는 것은 앱의 몫 |
| BUM-03 동의·연령·구독자·오프라인 정책 | 🟡 | `tests/integration/policy-matrix.test.ts`(Mock Provider). 실기기 DEV-002/005/007/010 미실행 |
| BUM-04 검증 수익 내보내기 | 🟡 | `bum revenue-export`, `bum report --iap-export`(0.8.0)로 Cost Optimizer·AppPilot 보고서에 환불 뒤 수익. 픽스처로만 검증, 실제 RevenueCat 웹훅 데이터 미확인 |
| BUM-05 실험 제안 | ✅ | `bum experiment` 제안·거부 규칙·readback. 실제 Remote Config 게시는 하지 않음(소유자 몫) |
| BUM-06 BADS 증거 전달 | 🟡 | `bum evidence` 보고서 + envelope. BO가 `audit` 다음 단계로 실행해 경고로만 표시(BO #5). BAA·BAP 소비자는 없음. v0.7.0 태그(`ad896cb`); 0.8.0(`v0.8.0`, BO #9)·0.9.0(`v0.9.0`, BO #24)·0.10.0(`v0.10.0`, BO #32)·0.11.0(`v0.11.0`, BO #41)을 거쳐 0.11.1(`v0.11.1`)을 BO가 잠금(BO #45), 잠금 정보는 [BADS_HANDOFF.md](BADS_HANDOFF.md) |

## Phase 3–6 개요 (원 계획)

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
