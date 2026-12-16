# 개발 보고서 — Phase 1 (Core SDK) · Phase 2 (공급자·동의·플랫폼) · Phase 3 (Firebase) · Phase 4 (수익·운영비 보고) · Phase 5 (배포·업데이트)

> Phase 2 결과는 §9, Phase 3 결과는 §10, Phase 4 결과는 §11, Phase 5 결과는 §12에 있습니다. §1–8은 Phase 1 종료 시점 기록입니다.

- 작성일: 2026-12-14
- 범위: spec §23.4 Phase 1 산출물 13종
- 기준 커밋: 이 보고서와 같은 커밋 (기반 커밋 `2073de1`, 저장소에는 README만 있었음)
- 수치 출처: `reports/test-report.json`(도구 출력에서 생성, `pnpm report:tests`), `reports/monetization-audit.json`(`bum audit`)

## 1. 요약

| 항목 | 결과 |
| --- | --- |
| 패키지 | 11개 (엔진 6, 어댑터 2, core, react, cli). 런타임 서드파티 의존성 0 (react peer 제외) |
| 빌드 | ✅ 11개 패키지 ESM + CJS + d.ts, 예제 Vite 빌드 |
| 타입 검사 | ✅ `tsc --noEmit` (strict, `noUncheckedIndexedAccess`) 오류 0 |
| Lint | ✅ ESLint 오류 0 (엔진 패키지 플랫폼 의존 금지 규칙 포함) |
| 의존성 규칙 | ✅ "11 packages, dependency graph acyclic and within layer rules" |
| Preset 동기화 | ✅ `presets/*.json` = 생성 TS |
| 단위·통합·계약 테스트 | ✅ 248 / 248 통과 (unit 135, integration 81, contract 32) |
| 커버리지 | ✅ 전체 statements 98.23 · branches 93.84 · functions 96.13 · lines 99.48. 임계값 전부 충족 |
| E2E (Playwright) | ✅ 10 / 10 통과 (5 시나리오 × Desktop Chrome, Pixel 7 에뮬레이션) |
| 수익화 검수 | ✅ `bum audit --strict` 예제 앱 PASS, 발견 0건 |
| 의존성 취약점 | ✅ `pnpm audit` "No known vulnerabilities found" (prod, all) |
| GitHub Actions | 🟡 작성 완료, **GitHub에서 미실행** |

## 2. 구현 내역

### 패키지

| 패키지 | 핵심 |
| --- | --- |
| config-schema | 공통 타입, 내장 검증기(ajv와 결과 일치를 계약 테스트로 확인), 안전 하한선, Preset, Remote Config 키 매핑, 우선순위 해석 |
| context-engine | 21개 앱 상태, 분류(active/transition/sensitive/inactive), 포그라운드 시간(간격당 최대 60초, 백그라운드·시계 역행 제외) |
| frequency-controller | 노출 기준 빈도, 24h rolling, 세션·쿨다운, 전면형 공유 예산, 시계 역행 방지, 로드 전 활동 병합 |
| policy-engine | 7단계 순수 함수 판단, 요청 옵션(개인화·COPPA·GDPR·testMode) 생성 |
| reward-engine | 멱등 보상 원장, 서버 검증 대기, 크래시 후 abandoned 처리, 경쟁 영향 보상 거부 |
| revenue-engine | 충당률, 규칙 기반 권고(확대는 승인 필수), cost-optimizer 보고서 파서 |
| adapter-storage | 메모리 / Web Storage(실패 시 메모리 대체) / 비동기 KV |
| adapter-mock | 결정론적 Mock Provider(완료·닫기·실패·no fill·예외·무응답), 수동 시계 |
| core | 공개 API, 지연 초기화, 타임아웃, circuit breaker, ad lock, 원격 설정 캐시, 권한 캐시, 이벤트 |
| react | Provider + 6개 hook |
| cli (`bum`) | detect · init · validate · audit(UM001–UM012) · doctor · simulate · integrate(dry run) · disable |

### 그 밖의 산출물

- `schemas/` 5종, `presets/` 7종, `examples/react-game`, `skills/universal-monetization` (SKILL.md + 참고 6종)
- 문서: README, CLAUDE.md, AGENTS.md, SECURITY.md, CHANGELOG.md, LICENSE(MIT), `docs/` 9종
- CI: `ci.yml`(검증 + e2e), `security.yml`(pnpm audit, bum audit, dependency review, CodeQL), `release.yml`(changesets 버전 PR, 게시는 수동 + 보호 환경)

## 3. 테스트 중 발견해 수정한 결함

자동 테스트가 실제로 잡아낸 결함입니다. 모두 회귀 테스트를 추가했습니다.

| # | 발견 경로 | 결함 | 영향 | 수정 |
| --- | --- | --- | --- | --- |
| 1 | E2E | 저장된 빈도 상태가 `initialize()` 전에 빈 상태로 덮어써짐. React는 자식 effect(`useAppContext` → `setContext`)가 Provider의 `initialize()`보다 먼저 실행됨 | **일일 광고 한도가 새로고침마다 초기화**(사용자 보호 실패, 데이터 손실) | FrequencyController·RewardLedger에 `loaded` 가드: 로드 전 저장 금지, 로드 시 이전 활동을 병합. 통합 테스트는 수정 전 코드에서 실패(`expected 'ALLOWED' to be 'DAILY_LIMIT_REACHED'`)하고 수정 후 통과함을 확인 |
| 2 | E2E | `setConsent()`가 이벤트를 내지 않아 React의 판단이 갱신되지 않음 | 동의 후에도 보상형 버튼이 나타나지 않음 | `state_changed` 이벤트 추가(동의·연령·온라인·권한·활성화), React hook 구독, 이벤트 스키마 갱신 |
| 3 | 통합 테스트 | 공급자 실패 한 번이 circuit breaker에 두 번 집계 | 예정보다 빨리 공급자 중지 | 실패 기록 경로를 하나로 정리 |
| 4 | 코드 검토 | 아동 대상 앱에서 공급자 SDK를 미리 초기화 | 아동 앱에서 불필요한 서드파티 SDK 초기화 | 형식별 지연 초기화, 아동·미동의·프리미엄이면 `deferred` |
| 5 | CLI 테스트 | AdMob 플러그인을 동의 SDK로 잘못 분류 | UM012(동의 흐름 없음) 미검출 | 동의 SDK 목록 수정 + 소스의 UMP/ATT API 사용 검사 |

## 4. 검증 구분

### 자동 검증 완료 (Mock 기준)

- 7단계 정책 판단 전 경로(정책 엔진 커버리지 100%)
- 게임 진행·멀티플레이·결제·로그인·미러링·백그라운드 중 광고 차단, 보상형 포함
- 동의 전 차단, 아동 차단, 프리미엄 처리, 오프라인 처리
- 빈도: 쿨다운, 일일(rolling)·세션 한도, 재시작 후 유지, 시계 역행
- 보상: 1회 지급, 중복 콜백, 조기 종료 시 미지급, 서버 검증 대기, 크래시 후 처리
- 공급자 실패: 예외, 무응답(타임아웃), 잘못된 결과, circuit breaker, onAdStart/onAdEnd 짝
- Remote Config: 유효 값 적용, 잘못된 페이로드 전체 거부, kill switch, 고정 정책 우선, 캐시
- 스키마 계약: 설정·판단·이벤트·광고 결과·CLI 보고서
- E2E: 예제 게임에서 외부 네트워크 요청 0건, 동의 게이트, 게임 중 광고 없음, 보상 1회, 일일 한도가 새로고침 후에도 유지

### 자동 검증만으로 완료 처리하지 않은 것

| 항목 | 이유 |
| --- | --- |
| 실제 광고 표시 (AdMob 등) | Adapter 미구현, 광고 계정 없음 |
| 동의 SDK (UMP, ATT) | Adapter 미구현, 실기기·콘솔 설정 필요 |
| 네이티브 실기기 (Android, iOS) | 빌드·실행하지 않음 |
| 인앱결제 | 미구현 |
| Firebase | 미구현, 프로젝트 생성하지 않음 |
| 스토어 정책 준수 | 실제 앱 심사 대상 아님 |
| GitHub Actions | 원격에서 아직 실행되지 않음 |

실제 광고 계정, 결제 계정, Firebase 프로젝트는 만들지 않았습니다(사용자 승인·자격 증명 필요).

## 5. BADS 저장소 분석

8개 저장소를 읽기 전용으로 확인했습니다. 상세 내용은 `docs/bads-integration.md`에 있습니다.

- `brilliance3-cost-optimizer`, `brilliance3-app-auditor` 이름의 저장소는 없습니다. 실제 이름은 `cost-optimizer`, `app-auditor`입니다.
- **구현된 연동:** cost-optimizer 보고서(`.cost/reports/latest.json`의 `cost.monthlyCurrent`, `basis`)를 `bum simulate`가 읽습니다. 스키마를 확인했고 테스트가 있습니다.
- **형식만 확인:** app-auditor는 외부 플러그인 없이 `.audit/manual-evidence.json`(`type: external-report`)으로만 외부 결과를 받습니다. 자동 기록은 하지 않았습니다.
- **영향 확인:** app-publisher PLAY-007(광고 포함 선언)과 app-auditor PRIV-007(광고 SDK 대비 tracking 동의)은 광고 SDK 패키지 이름으로 감지합니다. 따라서 Phase 2 AdMob Adapter 도입 시점부터 적용됩니다.
- **미등록:** app-architect의 공통 모듈 레지스트리(`data/integrations/modules.json`)에 universal-monetization이 없습니다. 다른 저장소 변경이므로 하지 않았습니다.
- app-foundation의 `legal`, `subscription`, `analytics` 모듈은 planned 상태입니다. 향후 `ConsentAdapter`·`EntitlementSource`의 공급원이 될 수 있습니다.
- 위 외의 기능은 가정하지 않았습니다.

## 6. 아키텍처 검토

`docs/architecture.md` §10을 참고하세요. 요점은 다음과 같습니다.

- **유지할 것:** 순수 정책 엔진과 주입식 시계·저장소, 단일 안전 하한선 파일, 스키마 계약 테스트.
- **개선할 것:**
  - `core/src/monetization.ts`(약 800줄)를 공급자 레지스트리와 원격 설정 로더로 분리
  - 수익 데이터 수집 경로 마련
  - 정규식 기반 소스 스캔의 한계를 문서화했고, AST 기반 스캔을 검토
- **알려진 한계:**
  - 빈도 상태가 기기 로컬에 있어, 저장소를 지우면 초기화됩니다.
  - Core는 백그라운드 전환을 자동 감지하지 않으므로, 앱이 전달해야 합니다.
  - 다중 공급자는 순서 기반 선택일 뿐 미디에이션이 아닙니다.

## 7. 다음 단계 (Phase 2 계획)

`docs/implementation-plan.md` §Phase 2를 참고하세요.

1. core 리팩터링
2. AdMob Capacitor Adapter (테스트 ID 강제)
3. UMP/ATT ConsentAdapter
4. 공급자 공통 계약 테스트 키트
5. `bum integrate --apply`, `bum migrate`, `bum test`
6. Capacitor 예제 앱

AdMob 계정, UMP 메시지 게시, 실기기 검증, 스토어 제출은 사용자 승인 후 진행합니다.

## 8. 재현 방법

```bash
pnpm install
pnpm verify                                   # presets → deps → lint → typecheck → build → coverage
pnpm --filter @brilliance/example-react-game build && pnpm test:e2e
pnpm report:tests                             # reports/test-report.json 재생성
node packages/cli/dist/bin.js audit --root examples/react-game --out "$PWD/reports"
```

환경: Node 22, pnpm 10.28, TypeScript 5.9.3 고정. TypeScript 7은 typescript-eslint 8.x가 지원하지 않습니다. Playwright 1.63.0과 Chromium을 사용했습니다.

## 9. Phase 2 결과

- 작성일: 2026-12-14
- 기반 커밋: `8817c39` (Phase 1)
- 수치 출처: `reports/test-report.json` (`pnpm report:tests`로 다시 생성)

### 9.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| 패키지 | 12개 (adapter-admob 추가). 런타임 서드파티 의존성 0. AdMob 플러그인은 optional peer이며, 플러그인 객체를 주입받음 |
| `pnpm verify` | ✅ presets → deps("12 packages … acyclic") → lint → typecheck → build → test:coverage |
| 단위·통합·계약 테스트 | ✅ 318 / 318 (unit 165, integration 97, contract 56) |
| 커버리지 | ✅ statements 98.22 · branches 93.49 · functions 96.51 · lines 99.34. adapter-admob 임계값(95/90/90/95) 신설, 충족 |
| E2E (Playwright, React 예제) | ✅ 10 / 10 |
| Capacitor 예제 | ✅ 웹 빌드, `tsc`, `bum audit --strict` PASS, 브라우저 스모크(보상 지급, 외부 요청 0건) · ✅ `cap add android` 생성 · ⬜ Gradle 빌드 미실행 |
| `pnpm audit` | ✅ No known vulnerabilities (prod, all) |

### 9.2 구현 내역

| 작업 | 상태 | 내용 |
| --- | --- | --- |
| 2.1 core 리팩터링 | ✅ | `monetization.ts` 817 → 494줄. `preload()`가 개인정보 요청 옵션을 전달하지 않던 버그와 일시 중단된 공급자에도 preload하던 문제를 함께 수정 |
| 2.2 AdMob Adapter | 🟡 | 완료 판정은 dismissed 이벤트로 한다. 조기 종료는 보상 없음. 지연 보상은 500ms 동안 인정한다. no fill은 실패로 세지 않는다. 동의 철회 시 미리 로드한 개인화 광고는 폐기한다. 로드 타임아웃 15s, 표시 상한 110s를 둔다. testMode에서는 데모 unit을 강제한다 |
| 2.3 UMP/ATT | 🟡 | 순서: UMP → 폼(필요 시) → iOS ATT. ATT는 미결정·광고 가능·동의 연령 이상일 때만 묻는다. 개인정보 옵션 폼 재진입(core `showPrivacyOptions()`, React `useAdConsent`) 지원. 동의 연령 미만 신호를 UMP와 SDK 초기화에 전달 |
| 2.4 계약 테스트 키트 | ✅ | Mock과 AdMob 모두 같은 21개 행동 테스트를 통과 |
| 2.5 `integrate --apply` | ✅ | git 트리가 깨끗할 때만 적용. 적용 전 diff 표시. 같은 명령을 다시 실행해도 결과가 같다(멱등). 생성 코드는 `bum audit`에서 UM001·UM012가 없다 |
| 2.6 `migrate` | ✅ | 읽기 전용 계획. `--apply`는 미구현(종료 코드 2) |
| 2.7 `test` | ✅ | 체크리스트 10항목. 사람이 기록한 결과만 증거로 친다. 증거가 없으면 3, 실패면 1 |
| 2.8 Capacitor 예제 | 🟡 | 위 9.1 참조 |

계획과 다른 점:
- 계획은 Adapter 패키지 2개(adapter-admob-capacitor, adapter-consent-ump)였으나 하나로 합쳤다. 둘 다 같은 플러그인 하나만 감싸기 때문이다.
- 계약 테스트는 `provider.schema.json`의 `adResult`로 결과를 검증한다.

### 9.3 검증되지 않은 것 (자동 테스트만으로 완료 처리하지 않음)

- **실제 AdMob 광고 표시, UMP 폼, ATT 프롬프트:** 실기기에서 실행하지 않았다.
  - 검증 근거는 두 가지다.
    - 플러그인 소스(v9.0.1)에서 확인한 promise·이벤트 순서를 재현한 가짜 플러그인
    - 실제 플러그인 타입·enum과의 계약 테스트
  - 남은 확인은 `bum test` 체크리스트 DEV-001~010이다.
- **Android Gradle 빌드:** 개발 환경에 Android SDK가 없어 실행하지 못했다.
  - 수동 워크플로 `.github/workflows/android-example.yml`을 추가했지만 아직 실행하지 않았다.
  - Capacitor 9 CLI는 Node 24 이상이 필요하다. 저장소 CI는 Node 22이므로, 프로젝트 생성은 `npx -p node@24`로 했다.
- **iOS 프로젝트:** 생성하지 않았다. macOS가 필요하다.
- **Google 샘플 AdMob 앱 ID** (`strings.xml`의 `~3347511713`): 오프라인 자료로 확인하지 못했다. 첫 기기 실행 전에 Google 문서와 대조해야 한다.
- **SDK 재초기화 시 태그 갱신 여부:** 앱을 시작한 뒤 연령 신호가 바뀌면 `initialize()`를 다시 불렀을 때 아동·동의 연령 미만 태그가 갱신되는지 확인하지 않았다. 문서에는 한계로 표기했다.
- **GitHub Actions:** 이번 변경분은 아직 실행되지 않았다.
- **app-publisher PLAY-007, app-auditor PRIV-007:** 이제 적용 대상이다(광고 SDK 설치 예제가 있음). 교차 실행은 하지 않았다.

### 9.4 사용자 승인이 필요해 진행하지 않은 것

- AdMob 계정·앱 등록·운영 ad unit 생성
- UMP 메시지 게시
- `app-ads.txt` 게시
- 실기기 테스트, 스토어 제출

## 10. Phase 3 결과

- 작성일: 2026-12-14
- 기반 커밋: `0b32ed4` (Phase 2)
- 수치 출처: `reports/test-report.json` (`pnpm report:tests`로 다시 생성)

### 10.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| 패키지 | 14개 (adapter-firebase, ssv 추가). 런타임 서드파티 의존성 0. Firebase SDK는 주입, ssv는 `node:crypto`만 사용 |
| `pnpm verify` | ✅ presets → deps("14 packages … acyclic") → lint → typecheck → build → test:coverage |
| 단위·통합·계약 테스트 | ✅ 363 / 363 (unit 198, integration 107, contract 58) |
| 커버리지 | ✅ statements 98.29 · branches 93.75 · functions 96.77 · lines 99.29. adapter-firebase(95/90/95/95)·ssv(95/90/95/95) 임계값 신설, 충족 (adapter-firebase 100%, ssv 98.09/94.44/100/98.79) |
| E2E (Playwright, React 예제) | ✅ 10 / 10 |
| Functions 예제 | ✅ `tsc --noEmit` · ⬜ 배포·에뮬레이터 실행 안 함 |
| `pnpm audit --prod` | ✅ No known vulnerabilities |

### 10.2 구현 내역

| 작업 | 상태 | 내용 |
| --- | --- | --- |
| 3.1 Remote Config | 🟡 | 앱 내장 기본값은 원격 값으로 취급하지 않는다(로컬 설정을 덮지 않도록). 잘못된 페이로드는 전체 거부하되 kill switch는 지킨다(기존 설계 유지). fetch 실패 시 캐시·로컬 설정으로 계속 동작 |
| 3.1b `bum remote-config` | ✅ | `remoteValuesFromConfig()`는 `parseRemoteValues()`의 역함수. 7개 Preset 전부 왕복 테스트 |
| 3.2 Analytics | 🟡 | `decision` 이벤트는 기본 미전송(양이 많음). 이벤트 이름은 Firebase 규칙(문자 시작, 40자)으로 검증 |
| 3.3 SSV | 🟡 | 서버가 콜백을 저장하고, 앱은 `verificationRef`로 판정을 조회한 뒤 `confirmRewardVerification()`을 부른다. 서버 비용이 있는 보상은 서버에서 직접 지급하도록 문서화 |
| 3.4 계정 단위 빈도 상한 | ⬜ | 선택 항목. 하지 않음 |

### 10.3 검증되지 않은 것

- **SSV 콜백·키 파일 형식:** 파라미터 이름, 서명 대상(`&signature=` 앞까지), web-safe base64 DER 서명, `verifier-keys.json`의 `{keys:[{keyId, pem}]}` 형식은 기억에 기반한다. 개발 환경에서 Google 문서·키 파일에 접근할 수 없어(네트워크 허용 목록 밖) 대조하지 못했다. 배포 전에 AdMob 콘솔의 SSV 테스트 콜백으로 확인해야 한다.
- **Firebase 실제 동작:** Remote Config fetch, Analytics 수신, Functions·Firestore 동작은 실제 프로젝트에서 실행하지 않았다. SDK 타입과의 컴파일 시점 계약만 확인했다.
- **AdMob SSV 옵션의 네이티브 전달:** 플러그인 v9.0.1 소스에서 로드 시 적용됨을 확인했으나 실기기 미검증.
- **GitHub Actions:** 이번 변경분은 아직 실행되지 않았다.

### 10.4 사용자 승인이 필요해 진행하지 않은 것

- Firebase 프로젝트 생성·선택, Blaze 요금제, Functions·Firestore 규칙 배포, Remote Config 템플릿 게시
- AdMob 콘솔의 SSV 콜백 URL 설정

## 11. Phase 4 결과

- 작성일: 2026-12-14
- 기반 커밋: `cbba1fc` (Phase 3)

### 11.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| `pnpm verify` | ✅ (14 packages, acyclic) |
| 단위·통합·계약 테스트 | ✅ 381 / 381 (unit 205, integration 118, contract 58) |
| 커버리지 | ✅ statements 98.29 · branches 93.81 · functions 96.78 · lines 99.32. revenue-engine 임계값(95/90/95/95) 신설, 충족 |
| E2E | ✅ 10 / 10 |

### 11.2 구현 내역

| 작업 | 상태 | 내용 |
| --- | --- | --- |
| 4.1 수익 데이터 수집 | 🟡 | 파서·요약·SQL 생성만. API 호출과 쿼리 실행은 하지 않는다(로컬 우선, 인증정보 미보유) |
| 4.2 cost-optimizer 결합 | ✅ | 절감 적용 시 충당률 |
| 4.3 `bum report` | ✅ | 통화 환산 없음(불일치 시 종료 코드 3), 짧은 기간은 외삽으로 표시, 추정치(estimated) 표시 |
| 4.4 `bum optimize` | ✅ | 감소 방향 값만 제안하고, 확대는 승인 항목으로만 남긴다. 적용·게시하지 않는다 |

계획과 다른 점: "AdMob Reporting/BigQuery 수집"을 API 호출이 아니라 내보내기 파일 읽기로 구현했다. 인증정보를 CLI가 다루지 않게 하고, BADS CLI 공통 규약(네트워크·유료 API 호출 없음)을 지키기 위해서다.

### 11.3 검증되지 않은 것

- AdMob API `networkReport:generate` 응답 형식과 Firebase Analytics `ad_impression` 이벤트 파라미터(`value`, `currency`, `ad_format`, `ad_unit_name`)는 문서 기억에 기반한다. 실제 계정 응답과 BigQuery 내보내기로 대조하지 않았다.
- 생성한 BigQuery SQL은 실행하지 않았다(문법 검증 없음).

## 12. Phase 5 결과

- 작성일: 2026-12-14
- 기반 커밋: `6194dfd` (Phase 4)

### 12.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| `pnpm verify` | ✅ (versions:check 추가) |
| 단위·통합·계약 테스트 | ✅ 397 / 397 (unit 214, integration 125, contract 58) |
| 커버리지 | ✅ statements 98.29 · branches 93.91 · functions 96.89 · lines 99.26 |
| E2E | ✅ 10 / 10 |
| `pnpm pack:check` | ✅ 14개 패키지 |
| 릴리스 리허설 | ✅ 저장소 사본에서 `pnpm release:version` → 모든 패키지 0.2.0, 버전 상수 동기화, CHANGELOG 생성, 빌드 후 tarball 검사 통과, `bum --version` 0.2.0 |

### 12.2 구현 내역

| 작업 | 상태 | 내용 |
| --- | --- | --- |
| 5.1 changesets 릴리스 | 🟡 | 버전 상수 생성, tarball 검사, 워크플로 갱신. 게시는 하지 않음 |
| 5.2 `bum update` | ✅ | 로컬 비교만 한다. `--apply`는 설정 파일만 바꾼다 |
| 5.3 스키마 마이그레이션 | ✅ | 설정: `migrateConfig`. 저장 상태: 상위 버전을 보존해 읽는다 |

### 12.3 이번 단계에서 발견해 고친 결함

| 발견 경로 | 결함 | 영향 | 수정 |
| --- | --- | --- | --- |
| tarball 검사 | 11개 패키지가 `files`에 README.md를 선언했지만 파일이 없음 | npm 페이지에 설명 없음 | README 추가, 검사를 CI·게시 전에 실행 |
| 코드 검토 | 버전 상수(`SDK_VERSION`, `TOOL_VERSION`, integrate의 `^0.1.0`)가 하드코딩 | `changeset version` 후 보고서·진단·통합 코드가 옛 버전을 표시 | package.json에서 생성, verify에서 검사 |
| 코드 검토 | 빈도 상태·보상 원장의 `v`가 1이 아니면 버림 | SDK를 되돌리면 빈도 한도 초기화(사용자 보호 실패), 서버 검증 대기 보상 소실 | 상위 버전을 v1 필드로 읽고 버전·추가 필드를 보존 |

### 12.4 검증되지 않은 것

- npm 게시, GitHub 릴리스 워크플로 실행(사용자 승인·NPM_TOKEN 필요)
- `bum update`의 "available"은 이 CLI에 포함된 버전이다. 레지스트리의 최신 버전이 아니다.

## 13. Phase 6 결과

- 작성일: 2026-12-14
- 기반 커밋: `89d4c55` (Phase 5)

### 13.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| `pnpm verify` | ✅ |
| 단위·통합·계약 테스트 | ✅ 485 / 485 (unit 268, integration 126, contract 91) |
| 커버리지 | ✅ statements 98.53 · branches 94.52 · functions 97.4 · lines 99.33 (house-ads·adapter-adsense·adapter-revenuecat 임계값 추가) |
| E2E | ✅ 10 / 10 (자체 홍보 카드 포함 react-game) |
| `pnpm pack:check` | ✅ 17개 패키지 |
| `bum audit --strict` (react-game) | ✅ PASS |

### 13.2 구현 내역

| 작업 | 상태 | 내용 |
| --- | --- | --- |
| 6.1 House Ad 카탈로그·`useCrossPromotion` | ✅ | `packages/house-ads` 엔진, 카탈로그 스키마, React 훅, 예제·E2E |
| 6.2 웹 광고 (AdSense H5) | 🟡 | `packages/adapter-adsense`. 가짜 런타임 + 공급자 계약 키트로만 검증. GPT ⬜ |
| 6.3 인앱결제 (RevenueCat) | 🟡 | `packages/adapter-revenuecat`. 실제 플러그인 타입 계약·SDK 통합 테스트. 스토어 구매 미검증 |
| 6.4 크로스플랫폼 | 🟡 | 정책 적합성 벡터 239개, React Native 문서(미검증). Flutter·Unity ⬜ |

### 13.3 이번 단계에서 발견해 고친 결함

| 발견 경로 | 결함 | 영향 | 수정 |
| --- | --- | --- | --- |
| 단위 테스트 | AdSense 스크립트 로드 시 큐 객체가 교체되어 `requestNonPersonalizedAds` 설정이 사라짐 | 동의 없이 개인화 광고 요청 가능 | 로드 전후 모두 개인정보 설정 적용 |
| 예제 tsc | 예제에서 `useAdDecision` import를 지워도 Vite 빌드는 통과 | 타입 오류가 빌드로는 드러나지 않음 | import 복구, verify의 typecheck가 예제를 포함함을 확인 |
| CodeQL (PR #1, 저장소 공개 후) | 보상 트랜잭션 id·AdMob SSV `verificationRef`가 Web Crypto가 없을 때 `Math.random()`으로 생성됨 (`js/insecure-randomness`, high) | `rewardVerdict` 조회 키가 추측 가능해질 수 있음 | `secureRandomId()`(Web Crypto 전용) 추가. Web Crypto가 없으면 SSV 참조를 보내지 않아 보상은 보류. 트랜잭션 id는 시간+순번(고유, 비밀 아님) |
| 적합성 벡터 작성 | (엔진 결함 아님) 아동용 자체 홍보 허용 사례가 `blockedContexts`에 막혀 의도한 허용 경로를 검증하지 못함 | 벡터가 허용 경로를 빠뜨림 | 벡터용 설정에서 `home`을 차단 목록에서 제외, 커버리지 검사(모든 코드·단계·형식·컨텍스트) 추가 |

### 13.4 검증되지 않은 것

- AdSense: Google `adsbygoogle.js`·AdSense 계정으로 실행하지 않음. `adBreak` 콜백·`breakStatus` 값은 문서 기억 기반
- RevenueCat: RevenueCat 프로젝트, App Store/Google Play 샌드박스 구매·복원, 실기기
- React Native 런타임, Flutter·Unity(미구현)
- GitHub Actions 실행, npm 게시(이전 단계와 동일)

## 14. Phase 7 결과

- 작성일: 2026-12-15
- 기반 커밋: `fc9d6ca` (0.2.0 버전 PR 머지)

### 14.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| `pnpm verify` | ✅ |
| 단위·통합·계약 테스트 | ✅ 561 / 561 (unit 303, integration 148, contract 110) |
| 커버리지 | ✅ statements 98.54 · branches 94.43 · functions 97.74 · lines 99.48 (adapter-gpt 임계값 추가) |
| E2E | ✅ 10 / 10 |
| `pnpm pack:check` | ✅ 18개 패키지 |
| `pnpm release:preflight` | ✅ 18개 모두 레지스트리에 없음(새 이름). scope 소유는 익명으로 확인 불가 |
| `bum audit --strict` (react-game) | ✅ PASS |
| Dart 포팅 (Dart 3.14.4) | ✅ `dart analyze` 0건, 정책 벡터 239 / 239 |
| C# 포팅 (.NET SDK 8.0.134, netstandard2.1) | ✅ 경고 0(경고=오류), 정책 벡터 239 / 239 |
| 포팅 변이 검사 | ✅ 단계 하나·요청 플래그 하나를 바꾸면 각각 2개·4개 벡터 실패(러너가 차이를 잡음을 확인 후 원복) |

### 14.2 구현 내역

`docs/implementation-plan.md`의 Phase 7 표 참조(7.1 ✅, 7.2 🟡, 7.3 ✅, 7.4 🟡, 7.5 문서·점검 ✅/게시 ⬜, 7.6 문서 ✅, 7.7 🟡).

### 14.3 이번 단계에서 발견해 고친 결함

| 발견 경로 | 결함 | 영향 | 수정 |
| --- | --- | --- | --- |
| `bum migrate --apply` 테스트 | 마이그레이션 계획이 파일당 첫 직접 호출만 포함(`bum audit`가 규칙당 한 번만 보고) | 두 번째 이후 호출이 계획에서 빠짐 | 표시된 파일의 모든 직접 호출 줄을 계획에 포함 |
| 기존 `migrate --apply` | 미구현 응답이 종료 코드 1(규약은 2) | CLI 규약 불일치 | 기능 구현으로 해소 |
| 배너 테스트 | (테스트 작성 오류) 존재하지 않는 컨텍스트 `menu`를 넣어 설정 전체가 거부되고 광고가 꺼짐 | — (안전 동작 확인) | 유효한 컨텍스트 사용. 잘못된 설정 → 광고 비활성이 의도대로 동작함을 확인 |

### 14.4 검증되지 않은 것

- 배너: 실기기의 배치·안전 영역·조작부 겹침, AdMob 배너 수익 이벤트(`bannerAdPaid`) 미보고
- GPT: gpt.js·Ad Manager 네트워크, 게임 수동 전면(제한 접근 형식) 승인
- Dart·C# 포팅: Flutter 앱·Unity 에디터 안에서 실행하지 않음, 빈도 제어 포팅 없음
- npm 게시, `docs/verification-checklist.md`의 모든 실기기·실계정 항목

### 14.5 사용자 승인이 필요해 진행하지 않은 것

- npm 첫 게시(`@brilliance` scope 소유 확인, `access` 결정, `NPM_TOKEN`, `release` 환경 승인)
- AdMob·AdSense·Ad Manager·RevenueCat·Firebase 실제 계정 작업

## 15. Phase 8 결과

- 작성일: 2026-12-15
- 기반 커밋: `371efd3` (0.3.0 버전 PR #6 머지)

### 15.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| `pnpm verify` | ✅ (TypeScript 코드 변경 없음, 수치는 Phase 7과 같음) |
| Dart 포팅 (Dart 3.14.4) | ✅ `dart analyze --fatal-infos` 0건, 정책 벡터 239 / 239, 빈도 시나리오 17 / 17(판정 40개), 저장 상태 검사 통과 |
| C# 포팅 (.NET SDK 8.0.134, netstandard2.1) | ✅ 경고 0(경고=오류), 정책 벡터 239 / 239, 빈도 시나리오 17 / 17(판정 40개), 저장 상태 검사 통과 |
| 변이 검사 | ✅ Dart: 시계 되감기 무시 → 3건 실패, 24시간 창 경계 `>`→`>=` → 2건 실패. C#: 세션 상한 비교 `>=`→`>` → 1건 실패. 두 포팅 모두 모르는 필드를 버리면 저장 상태 검사 1건 실패. 모두 원복 |
| 변이 검사로 확인된 한계 | 기록 정리 기간(2일)을 늘려도 벡터는 실패하지 않음: 정리는 저장 크기만 제한하고 판정(24시간 창)에는 영향이 없기 때문 |

### 15.2 구현 내역

`docs/implementation-plan.md`의 Phase 8 표 참조(8.1 🟡).

### 15.3 이번 단계에서 발견해 고친 결함

| 발견 경로 | 결함 | 영향 | 수정 |
| --- | --- | --- | --- |
| CodeQL (PR #5) | `release:preflight`가 패키지 이름의 첫 `/`만 이스케이프(`js/incomplete-sanitization`) | npm 이름에는 `/`가 하나뿐이라 실제 동작 영향 없음 | 모든 `/`를 이스케이프(PR #5에 포함, 31358e8) |
| 문서 점검 | CI 상태가 "GitHub에서 아직 실행되지 않음"으로 남아 있음, provider-guide에 GPT ⬜ 중복 행, architecture 대상 버전 0.1.0 | 문서 상태 표기가 실제와 다름 | 실제 상태로 수정 |

### 15.4 검증되지 않은 것

- Dart·C# 포팅: Flutter 앱·Unity 에디터 안에서 실행하지 않음, SharedPreferences·PlayerPrefs와 함께 실행하지 않음, Core 생명주기·동의·광고 공급자 포팅 없음
- 그 밖에는 14.4와 같음

### 15.5 사용자 승인이 필요해 진행하지 않은 것

14.5와 같음.

## 16. Phase 9 결과

- 작성일: 2026-12-15
- 기반 커밋: `48722a3` (Phase 8 PR #7 머지)

### 16.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| `pnpm verify` | ✅ 19개 패키지(의존 그래프 비순환·레이어 규칙), 테스트 31개 파일·594개 통과, 커버리지 문장 98.55% · 분기 94.55% · 함수 97.8% · 줄 99.45%(패키지별 임계값 통과, adapter-tcf 임계값 95/90/95/95 신규) |
| `pnpm test:e2e` | ✅ 10개 통과 |
| `pnpm pack:check` | ✅ 19개 패키지 |
| Dart 포팅 (Dart 3.14.4) | ✅ `dart analyze --fatal-infos` 0건, 정책 239 / 239, 빈도 17 / 17(판정 40개), 저장 상태 검사, 세션 25 / 25(190 단계) |
| C# 포팅 (.NET SDK 8.0.134, netstandard2.1) | ✅ 경고 0(경고=오류), 정책 239 / 239, 빈도 17 / 17, 저장 상태 검사, 세션 25 / 25(190 단계) |
| 세션 변이 검사 | ✅ 두 포팅 모두: 동의 전 초기화 허용 → 6건, 노출 미집계 → 11건, 회로 차단 임계값 +1 → 4건, 사용 시간 60초 상한 제거 → 10건, 백그라운드 적립 → 9건, 연령 child 초기화 허용 → 2건, 아동 대상 audience 초기화 허용 → 2건, 실패 후 재시도 안 함 → 1건 실패. C#: 광고 제거 중 초기화 → 3건, 보상 미획득 시 지급 → 1건, `NO_FILL` 코드 누락 → 2건. 모두 원복 |

### 16.2 구현 내역

`docs/implementation-plan.md`의 Phase 9 표 참조(9.1·9.2·9.3 모두 🟡).

### 16.3 이번 단계에서 발견해 고친 결함

| 발견 경로 | 결함 | 영향 | 수정 |
| --- | --- | --- | --- |
| 변이 검사(Dart) | 첫 세션 벡터에 사용 시간 상한·백그라운드 규칙을 드러내는 시나리오가 없어 해당 변이가 통과 | 포팅이 신규 사용자 보호를 더 빨리 풀어도 검출 불가 | `usage/capped-per-observation-and-not-in-background` 시나리오 추가 |
| 변이 검사(C#) | 아동 대상 시나리오가 광고가 꺼진 `child-safe` 프리셋뿐이라 audience 조건 제거가 통과 | 광고가 켜진 아동 대상 앱에서 공급자 SDK가 초기화돼도 검출 불가 | `privacy/child-directed-audience-never-initializes` 시나리오 추가 |
| 벡터 생성 | `provider/unsupported-format`이 신규 사용자 보호에 먼저 막혀 공급자 단계에 도달하지 않음 | 시나리오가 의도한 `UNSUPPORTED_FORMAT`을 검사하지 않음 | 해당 시나리오의 최소 세션·사용 시간을 0으로 |

### 16.4 검증되지 않은 것

- TCF Adapter: 실제 CMP·Google 광고 스크립트와 함께 실행하지 않음. TCData 필드와 Google 목적 요구는 명세·문서 기억 기반(체크리스트 WEB-CMP-001~007)
- 문구 카탈로그: 원어민·법률 검토 없음, universal-i18n 검사기로 실행하지 않음(형식은 계약 테스트로만 확인)
- Dart·C# 세션 포팅: Flutter 앱·Unity 에디터에서 실행하지 않음, 실제 광고 SDK 바인딩 없음, 비동기 타이밍(실제 시간 초과)은 벡터로 검사하지 않음
- 그 밖에는 15.4와 같음

### 16.5 사용자 승인이 필요해 진행하지 않은 것

14.5와 같음(npm scope·`NPM_TOKEN`·첫 게시, 실기기·실계정 검증).

## 17. Phase 10 결과

- 작성일: 2026-12-16
- 기반 커밋: `8c8bd97` (버전 0.4.0 PR #9 머지)

### 17.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| `pnpm verify` | ✅ 테스트 32개 파일·601개 통과(계약 테스트에 preload 검사 1개 추가), 커버리지 문장 98.55% · 분기 94.55% · 함수 97.8% · 줄 99.45%. TS 패키지 코드는 바뀌지 않음 |
| Dart 포팅 | ✅ `dart analyze --fatal-infos` 0건, 정책 239 / 239, 빈도 17 / 17, 저장 상태 검사, 세션 27 / 27(208 단계, 형식 2) |
| C# 포팅 (.NET SDK 8) | ✅ 경고 0, 정책 239 / 239, 빈도 17 / 17, 저장 상태 검사, 세션 27 / 27(208 단계, 형식 2) |
| `ports/flutter_admob` (Flutter 3.50.3 stable, `google_mobile_ads` 9.3.0) | ✅ `flutter analyze --fatal-infos` 0건, `flutter test` 35개 통과(가짜 백엔드, 네트워크·광고 요청 없음) |
| preload 변이 검사 | ✅ 두 러너 모두: 사전 검사(동의·컨텍스트·광고 제거·아동) 제거 → 7건, 오프라인 검사 제거 → 2건, 빈도·신규 사용자 제한 적용 → 3건, 요청 옵션 누락 → 3건 실패. 모두 원복 |

`pnpm test:e2e`·`pnpm pack:check`는 TS 패키지·예제가 바뀌지 않아 이번에 다시 실행하지 않음.

### 17.2 구현 내역

`docs/implementation-plan.md`의 Phase 10 표 참조(10.1·10.2 모두 🟡).

### 17.3 이번 단계에서 발견해 고친 결함

| 발견 경로 | 결함 | 영향 | 수정 |
| --- | --- | --- | --- |
| Flutter Provider 작성 | Dart·C# 세션에 TS core의 `preload`가 없음 | 앱이 Provider의 `preload`를 직접 부르면 정책 엔진(동의·아동·컨텍스트)을 거치지 않고 광고를 로드할 수 있음 | 세션 `preload` 포팅, 세션 벡터 형식 2에 `preload` 단계·시나리오 추가 |
| Flutter 테스트 시간 초과 | 로드 완료 콜백이 자기 자신 Future를 반환해 로드가 끝나지 않음 | 모든 로드가 시간 초과 | 콜백을 블록 본문으로 |
| 분석기 | `google_mobile_ads` 9.x에서 아동 대상 태그가 deprecated | 향후 SDK에서 아동 대상 처리가 빠질 위험 | `ageRestrictedTreatment: child` 사용(동의 연령 미만 태그는 대체 API가 없어 유지) |

### 17.4 검증되지 않은 것

- Flutter Provider·UMP 동의: Flutter 앱·Android/iOS 실기기·AdMob 계정에서 실행하지 않음(체크리스트 §1b FLT-001~007). no fill 오류 코드(Android 3, iOS 1)와 UMP 동작은 플러그인 소스·문서 기반
- CI `flutter` 작업은 이 PR에서 처음 실행됨
- 그 밖에는 16.4와 같음

### 17.5 사용자 승인이 필요해 진행하지 않은 것

14.5와 같음(npm scope·`NPM_TOKEN`·첫 게시, 실기기·실계정 검증). pub.dev 게시도 하지 않음.

## 18. Phase 11 결과 — AI 앱·캐주얼 게임 수익화

- 작성일: 2026-12-16
- 기반 커밋: `3a6cf13` (Phase 10, PR #11)

### 18.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| `pnpm verify` | ✅ 테스트 37개 파일·674개 통과, 커버리지 문장 98.66% · 분기 94.96% · 함수 97.96% · 줄 99.48%. usage-engine 임계값 95/95/95/95 충족 |
| `pnpm test:e2e` | ✅ 10개 통과(예제의 `testMode`를 `adTestMode`로 바꾼 뒤) |
| `pnpm pack:check` | ✅ 20개 패키지 |
| `bum audit --strict` (capacitor-game) | ✅ 0 오류·0 경고 |
| Dart·C#·Flutter 포팅 | ✅ ai-service Preset 변경 후 정책 239 / 빈도 17 / 세션 27 벡터, Flutter 35개 통과. 이후 벡터·포팅 코드 변경 없음 |
| 정책 벡터 | `conformance:sync`로 재생성, 차이는 ai-service Preset에 포함된 `ai` 설정뿐이고 판단 결과 변화 없음 |

### 18.2 구현 내역

`docs/implementation-plan.md`의 Phase 11 표 참조. 정책·스토어 대조는 `docs/store-policies.md`.

### 18.3 설계 판단

- 수익 상황에 따라 광고를 늘리는 기능은 만들지 않았습니다. `bum economics` 권고는 무료 쿼터 축소·비용 최적화·요금 검토뿐입니다.
- 보상형 AI 충전은 무료 등급에서만, 정책이 보상형 광고를 허용할 때만(아동·게임 진행 중이면 제안 자체가 사라짐), 서버 검증 후에만 지급합니다.
- 정책 엔진 동작은 바꾸지 않았습니다. AdMob의 로드·종료 시 전면 금지와 행동 2회당 1회 이하 규칙은 기존 하한선(앱 시작 강제 광고 차단, 쿨다운 하한 120초)이 이미 충족합니다.
- 클라이언트 쿼터는 사용자 경험용입니다. 비용이 큰 AI 호출은 서버에서도 한도를 집행해야 합니다(클라이언트 계량은 우회 가능).

### 18.4 검증되지 않은 것

- 실제 App Store·Play 구매·복원, RevenueCat 업데이트 리스너, OS 연령 API(Declared Age Range, Play Age Signals)를 실기기에서 실행하지 않음
- AppPilot 인스턴스와 cost-optimizer 실행 결과로 `bum economics`를 교차 실행하지 않음(문서화된 형식의 fixture만). cost-optimizer `simulation`은 그쪽 스키마에 정의되지 않은 필드
- Google Play·AdMob 정책은 네트워크 제한으로 검색 요약만 확인
- usage-engine·권한 만료는 Dart·C#에 포팅하지 않음

### 18.5 사용자 승인이 필요해 진행하지 않은 것

14.5와 같음. 다른 BADS 저장소(AppPilot `KNOWN_TOOL_NAMES`, cost-optimizer 스키마, app-architect 등록) 변경은 제안만 기록.

## 19. Phase 12 결과 — AI 사용량 엔진 포팅

- 작성일: 2026-12-16
- 기반 커밋: `636afa0` (PR #13 머지, 버전 0.5.0)

### 19.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| AI 사용량 벡터 | 22개 시나리오(TS usage-engine에서 생성), 스키마·계약 테스트 통과. 다른 벡터 파일은 바뀌지 않음 |
| Dart 포팅 | ✅ `dart analyze --fatal-infos` 0건, 정책 239 / 빈도 17 / 세션 27 / AI 사용량 22(비교 단계 322) |
| C# 포팅 (.NET SDK 8) | ✅ 경고 0, 정책 239 / 빈도 17 / 세션 27 / AI 사용량 22(비교 단계 322) |
| 변이 검사 | ✅ 두 러너 모두 잡음: 유료 등급 충전 제안 1건, 동의 무시 2건, 시계 되감기 1건, 보너스 건너뜀 9건, 중복 지급 19건, 하루 경계 오프셋 7건, 초과 사용 누락 4건, 참조 상한(C#) 4건. 모두 원복 |

### 19.2 이번 단계에서 발견해 고친 것

| 발견 경로 | 문제 | 수정 |
| --- | --- | --- |
| 변이 검사 | "유료 등급에는 광고 충전을 제안하지 않음"을 지키는 벡터가 없었음. 시나리오의 유료 등급 하루 쿼터(2)가 무료(5)보다 작아 등급 해석이 무료로 떨어짐 | 유료 등급 쿼터를 6으로 바꾸고 등급 확인 단계 추가. 이후 두 포팅 모두 해당 변이를 잡음 |
| 서버 패턴 테스트 작성 | `consumeAiUsage`에 등급 id(문자열)를 넘기는 실수가 TS 타입 검사 없이는 NaN 상태를 만듦 | 문서 예시는 `resolveAiTier`를 쓰도록 하고 그대로 실행하는 테스트 추가(PR #13). 엔진 동작은 그대로 |

### 19.3 검증되지 않은 것

- Flutter 앱·Unity 에디터에서 실행 안 함, pub.dev·NuGet·UPM 게시 안 함
- 포팅은 순수 함수만. 저장소 기반 계량기와 세션 연결(보상형 충전 → 지급)은 TS에만 있음

## 20. Phase 13 결과 — AI 사용량 계량기 포팅

- 작성일: 2026-12-16
- 기반 커밋: `3cebb8b` (PR #14 머지)

### 20.1 검증 결과

| 항목 | 결과 |
| --- | --- |
| Dart `AiUsageMeter` | ✅ `dart analyze --fatal-infos` 0건, TS 계량기 단위 테스트 7개와 같은 사례 통과. 기존 벡터(정책 239 / 빈도 17 / 세션 27 / AI 사용량 22) 그대로 통과 |
| C# `AiUsageMeter` (.NET SDK 8) | ✅ 경고 0, 같은 사례 통과, 기존 벡터 그대로 통과 |
| 변이 검사 | ✅ 두 러너 모두 잡음: 이른 크레딧 누락 1건, 모르는 필드 누락 1건, 이른 동의 무시 1건, 지난 날 사용량 병합 2건, 실패한 지급 저장 1건(검사 보강 후). 모두 원복(`cmp` 확인) |

### 20.2 이번 단계에서 발견해 고친 것

| 발견 경로 | 문제 | 수정 |
| --- | --- | --- |
| 변이 검사 | "실패한 지급은 저장 안 함" 검사가 지급 시각과 저장 시각이 같아 다시 써도 내용이 같았음. TS 단위 테스트도 같은 약점 | 시계를 1초 움직인 뒤 확인하고 참조 없는 지급 사례 추가(TS 테스트·두 러너). TS에서도 해당 변이를 잡는 것을 확인 |
| C# 파서 작성 중 대조 | Dart 상태 파서가 `dataSharingConsent` 키 없는 상태를 유효로 봄(TS는 무효) | 키 존재를 확인하고 두 러너에 사례 추가 |

### 20.3 검증되지 않은 것

- Flutter 앱·Unity 에디터에서 실행 안 함, 게시 안 함. Dart는 비동기 저장소, C#은 동기 저장소(`IFrequencyStorage`, PlayerPrefs 형태)를 씀
- 계량기는 Dart/C# 세션과 연결되지 않음: 보상형 충전은 앱이 서버 검증 후 `grant`를 호출해야 함
- 세 언어 사이에서 실제로 저장 데이터를 주고받아 보지는 않음(같은 JSON 형식은 벡터의 상태 비교로만 확인)
