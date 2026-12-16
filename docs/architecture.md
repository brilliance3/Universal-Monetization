# 아키텍처

> 대상 버전: 0.3.0 (Phase 7). 이 문서는 **현재 코드에 존재하는 것만** 설명합니다. 계획 중인 구성 요소는 ⬜로 표시합니다.

## 1. 설계 원칙

1. **정책이 먼저, 공급자는 나중.** 광고 SDK는 Policy Engine이 `ALLOWED`를 낸 뒤에만 호출됩니다. 앱 코드는 광고 SDK를 직접 부르지 않습니다(`bum audit` UM001).
2. **엔진은 순수 함수/순수 클래스.** 엔진 패키지는 React·Firebase·Capacitor·Node·DOM에 의존하지 않아 웹·RN·Capacitor·Node 어디서나 같은 판단을 냅니다. 시간(`Clock`)과 저장소(`StorageAdapter`)는 주입합니다.
3. **안전 하한선은 코드에 컴파일.** Preset·앱 설정·Remote Config는 하한선을 더 엄격하게만 만들 수 있습니다.
4. **Fail safe.** 오류는 "광고 없음"으로 수렴합니다. SDK 메서드는 reject하지 않습니다.
5. **약한 결합.** 패키지 간 순환 참조 금지, 런타임 서드파티 의존성 0개(react는 peer). BADS 레포와는 CLI·JSON 보고서·스키마로만 연동합니다.

## 2. 패키지 레이어

```
                 ┌──────────────────────────── apps / examples ────────────────────────────┐
                 │  examples/react-game · examples/capacitor-game                           │
                 └───────────────┬──────────────────────────────────────┬──────────────────┘
                                 │                                      │
                    @brilliance/monetization-react             @brilliance/monetization-cli (bum)
                                 │                                      │
                                 └──────────────┬───────────────────────┘
                                                │
                                  @brilliance/monetization  (core)
                     ┌──────────────┬───────────┼────────────┬──────────────┐
             adapter-storage   adapter-mock   policy-engine  reward-engine  usage-engine  revenue-engine
             (adapter-admob·adsense·gpt·revenuecat·firebase: 앱이 직접 주입 — core는 의존하지 않음)
                                               │      │
                                  context-engine  frequency-controller
                                               │      │
                                       @brilliance/monetization-config-schema   (계약·검증·Preset·안전 하한선)
```

레이어 규칙은 `tools/audit/check-deps.mjs`가 강제합니다(CI `deps:check`):

| 레이어 | 패키지 | 허용 의존성 |
| --- | --- | --- |
| 0 계약 | config-schema | 없음 |
| 1 엔진 | context-engine, frequency-controller, reward-engine, usage-engine, revenue-engine, house-ads | config-schema |
| 1 엔진 | policy-engine | config-schema, context-engine, frequency-controller |
| 1 어댑터 | adapter-storage, adapter-mock, adapter-admob, adapter-adsense, adapter-gpt, adapter-tcf, adapter-revenuecat, adapter-firebase | config-schema (광고·결제 SDK는 선택적 peer 또는 런타임 주입, 구조적 타입) |
| 2 런타임 | core | 위 전부 |
| 3 바인딩 | react | core (+ react peer) |
| 3 도구 | cli | core 계열 엔진(번들 시 인라인) |

ESLint(`eslint.config.js`)는 엔진 패키지에서 `react`, `firebase`, `@capacitor/*`, `node:*` import와 `window`/`document`/`localStorage`/`navigator` 사용을 금지합니다.

## 3. 광고 노출 판단 흐름

```
app: setContext('game_completed') ──► ContextTracker (상태·포그라운드 시간)
app: showInterstitial()
        │
        ▼
core.check(format) ── evaluatePolicy(input) ── 7단계, 첫 번째 차단에서 종료
        │  1 enabled      ADS_DISABLED          kill switch / runtime off / mode / format off / 잘못된 설정
        │  2 privacy      CONSENT_REQUIRED · CHILD_PROTECTION
        │  3 entitlement  PREMIUM_USER
        │  4 context      ACTIVE_GAMEPLAY · MULTIPLAYER_ACTIVE · UNSAFE_CONTEXT  (안전 하한선 + blockedContexts + placements)
        │  5 new_user     NEW_USER_PROTECTION   (완료 세션 수 + 누적 사용 시간)
        │  6 frequency    AD_ALREADY_SHOWING · COOLDOWN_ACTIVE · DAILY_LIMIT_REACHED · SESSION_LIMIT_REACHED
        │  7 provider     OFFLINE · PROVIDER_NOT_READY · UNSUPPORTED_FORMAT (circuit breaker, isReady)
        ▼
ALLOWED + requestOptions {personalized, childDirectedTreatment, underAgeOfConsent, testMode}
        │
        ▼
ad lock 획득 → onAdStart → provider.show(timeout) → onAdEnd → ad lock 해제
        │
        ├── impressionRecorded=true 이면 FrequencyController.recordImpression
        └── rewarded: RewardLedger.begin → complete(earned) → onReward (트랜잭션당 1회)
```

- 1–6단계(`evaluatePrechecks`)는 동기 순수 함수입니다. `check()`는 동기, `canShow()`는 7단계 `isReady`까지 포함합니다.
- `show*()`는 1–6단계 평가와 ad lock 획득을 **같은 동기 구간**에서 수행하므로, 동시에 두 요청이 모두 통과할 수 없습니다. 두 번째 요청은 `AD_ALREADY_SHOWING`으로 차단됩니다. 그 뒤 공급자 상태를 확인해 7단계를 평가합니다.
- 코드 목록은 spec §5.1의 목록에 `SESSION_LIMIT_REACHED`, `UNSUPPORTED_FORMAT`을 추가한 것입니다. `NO_FILL`은 표시 시점에 공급자가 광고를 주지 못한 경우입니다(`schemas/policy.schema.json`).

### 형식 분류

| 분류 | 형식 | 특징 |
| --- | --- | --- |
| 사용자 선택(user-initiated) | `rewarded` | 신규 사용자 보호·`game_paused`/`unknown` 차단 대상이 아님. 하드 차단 상황(gameplay 등)은 동일하게 차단 |
| 강제(forced) | `interstitial`, `app_open`, `rewarded_interstitial`, `banner`, `native` | 가장 엄격. 전면형 3종은 하나의 빈도 예산을 공유 |
| 1st-party | `house_ad` | 서드파티 아님 → 동의 불필요. 아동에게는 `allowHouseAdsForChildren`일 때만 |

## 4. 설정 해석 (spec §11.2)

```
안전 하한선 (코드, 완화 불가)                                 ← 최우선
   ▲ 앱 고정 정책 lockedPolicy  (원격 값보다 우선)
   ▲ Remote Config (검증 통과 시에만; 키 하나라도 잘못되면 페이로드 전체 거부)
   ▲ 앱 설정 config
   ▲ Preset
Kill switch(원격/로컬) = 어떤 경우에도 광고 끔. 원격 페이로드가 거부되어도 kill switch 키는 존중
```

- `resolveConfig()`(config-schema)가 병합 → 검증 → 안전 하한선 clamp를 수행합니다. 범위를 벗어난 빈도 값은 clamp되고 warning으로 보고됩니다.
- 기본/고정 설정이 무효하면 `failSafe.disableAdsOnInvalidConfig`에 따라 광고를 끕니다(기본 true).
- `privacy.childDirectedAdsEnabled`는 항상 false로 강제됩니다.
- Remote 키 목록(spec §11.1): `monetization_enabled`, `monetization_mode`, `rewarded_enabled`, `interstitial_enabled`, `banner_enabled`, `native_ads_enabled`, `house_ads_enabled`, `interstitial_cooldown_seconds`, `interstitial_max_per_day`, `interstitial_max_per_session`, `rewarded_max_per_day`, `new_user_protection_enabled`, `new_user_minimum_sessions`, `new_user_minimum_usage_seconds`, `cost_recovery_enabled`, `cost_recovery_target_ratio`, `monetization_kill_switch`, `monetization_policy_version`.
- 마지막으로 성공한 원격 값은 로컬에 캐시되며, 원격 실패 시 캐시 → 캐시도 없으면 로컬 설정만 사용합니다.

## 5. 상태와 저장

| 키 (`um:<appId>:…`) | 소유자 | 내용 |
| --- | --- | --- |
| `frequency:v1` | FrequencyController | 노출 타임스탬프(24h rolling), 세션 노출 수, 완료 세션 수, 누적 사용 ms, `maxSeenAt` |
| `rewards:v1` | RewardLedger | 최근 500개 보상 트랜잭션 |
| `remote:v1` | core | 마지막으로 검증된 원격 값 |
| `entitlements:v1` | core | 마지막으로 확인된 권한(광고 제거 등) |

- **노출 기준 계산:** 요청이 아니라 `impressionRecorded=true`인 결과만 빈도에 반영합니다.
- **시계 역행 방지:** 지금까지 본 최대 시각(`maxSeenAt`)보다 현재 시각이 이르면 `maxSeenAt`을 기준으로 계산합니다. 기기 시계를 되돌려 쿨다운을 우회할 수 없습니다.
- **로드 전 활동 병합:** `initialize()` 전에 발생한 활동(예: React 자식 effect의 `setContext`)은 저장소를 덮어쓰지 않고, 로드 후 저장된 상태와 병합됩니다. (e2e가 발견한 데이터 손실 버그의 수정 — `reports/development-report.md` 참조)
- 클라이언트 빈도 제한은 UX 보호 장치이며 보안 경계가 아닙니다.

## 6. Provider 런타임

- **지연 초기화:** 동의 미확보·아동 사용자·프리미엄 사용자이면 공급자 SDK 초기화를 미룹니다(`deferred`). 실제로 필요한 형식이 허용될 때 초기화합니다.
- **타임아웃:** 모든 외부 호출(초기화, isReady, preload, show, remote, consent, entitlements)에 타임아웃이 있습니다(`timeouts` 옵션).
- **Circuit breaker:** 연속 3회 실패 시 10분간 해당 공급자 중지(`provider_suspended` 이벤트). 값은 옵션으로 조정.
- **다중 공급자:** `providers[]` 순서대로 해당 형식을 지원하고 중지되지 않은 첫 공급자를 사용합니다. (자동 mediation/waterfall은 아님)
- **수명 콜백:** `onAdStart`/`onAdEnd`는 오류·타임아웃 시에도 짝을 맞춰 호출되어 앱이 오디오·게임 루프를 안전하게 재개할 수 있습니다.

## 7. 보상 원장

`begin → (completed | dismissed | failed | abandoned)`, 서버 검증형은 `pending_verification → confirmVerified(true|false)`.

- 트랜잭션 ID 기준 멱등: `onReward`는 같은 트랜잭션에 대해 최대 1회.
- 앱 크래시로 `pending`에 남은 트랜잭션은 다음 로드 시 `abandoned`로 처리(이중 지급 방지, 지급 누락은 서버 검증형으로 해결).
- `affectsCompetitiveOutcome: true` 보상은 거부합니다(spec §8.1).

## 8. 이벤트와 개인정보

`on(type | '*', handler)`로 구독합니다. 유형: `initialized`, `config_applied`, `context_changed`, `state_changed`, `decision`, `ad_start`, `ad_end`, `impression`, `reward`, `provider_error`, `provider_suspended`.
이벤트는 `schemas/event.schema.json`(`additionalProperties: false`)을 따르며 사용자 ID·광고 ID·IP·이메일 등 개인정보 필드가 없습니다. `sessionId`는 실행마다 새로 만드는 무작위 값입니다. 핸들러 오류는 SDK로 전파되지 않습니다.

## 9. 공통 계약 (`schemas/`)

| 파일 | 내용 | 검증 |
| --- | --- | --- |
| `monetization.schema.json` | `monetization.config.json` | 계약 테스트: ajv 결과 = 내장 검증기 결과 |
| `policy.schema.json` | `PolicyDecision` | SDK가 만든 판단을 ajv로 검증 |
| `event.schema.json` | 텔레메트리 이벤트 | SDK가 발생시킨 이벤트를 ajv로 검증 |
| `provider.schema.json` | Provider 설정·`AdResult` | Mock 결과를 ajv로 검증 |
| `report.schema.json` | CLI 보고서 envelope (BADS 공통) | CLI 출력 검증 |
| `house-ad-catalog.schema.json` | 자체 홍보 카탈로그 | ajv 결과 = `validateCatalog` 결과 |
| `conformance/policy-vectors.json` | 정책 판단 적합성 벡터 239개 (포팅 기준) | 엔진 출력과 파일 일치, 설정·판단을 위 스키마로 검증 |

다른 플랫폼(Flutter, Unity, 네이티브) 구현은 이 스키마·Preset JSON·적합성 벡터를 공유하는 것을 전제로 합니다(⬜ 미구현, `docs/cross-platform.md`).

## 10. 아키텍처 검토 (Phase 1 종료 시점)

**잘 된 점**
- 정책 판단이 순수 함수라 100% 분기 커버리지로 검증 가능했고, 공급자 없이도 전체 정책을 시뮬레이션할 수 있습니다.
- 안전 하한선이 단일 파일(`safety.ts`)에 모여 있어 감사가 쉽습니다.
- e2e 테스트가 실제 통합 순서(React effect 순서)에서만 드러나는 버그 2건을 잡았습니다 → 통합 테스트로 회귀 방지.

**위험과 부채**
- (Phase 2에서 해소) `core/src/monetization.ts`를 494줄로 줄이고 공급자 레지스트리·원격 설정·영속 상태·권한·동의·보상 정산을 모듈로 분리했습니다.
- 실제 광고 SDK 동작은 플러그인 소스에서 확인한 promise·이벤트 순서를 재현한 가짜 플러그인으로만 검증했습니다. 플러그인 버전이 바뀌면 계약 테스트(`tests/contract/admob-plugin.test.ts`)가 타입·이벤트 이름 차이를 잡지만, 순서 변화는 실기기(`bum test`)에서만 드러납니다.
- 소비자(revenue) 데이터 파이프라인이 없습니다. `revenue-engine`은 입력을 받아 계산만 합니다. 실제 수익 수집(AdMob Reporting, BigQuery)은 Phase 4.
- 저장 상태 호환(Phase 5): 빈도 상태와 보상 원장은 같은 버전 안에서 필드 추가만 허용합니다. 더 새로운 SDK가 쓴 상태도 v1 필드로 읽고, 버전 번호와 모르는 필드는 그대로 다시 씁니다. 그래서 SDK를 되돌려도 한도가 초기화되거나 새 데이터가 지워지지 않습니다. 설정 파일은 `migrateConfig()`(같은 major: 버전만 기록, 다른 major: `CONFIG_MIGRATIONS` 단계 필요, 더 새 버전: 변경 거부)를 따릅니다.
- 빈도 상태는 기기 로컬입니다. 계정 단위 상한은 서버가 필요하며 아직 구현하지 않았습니다(Phase 3 선택 항목, 미구현). 금전 가치가 있는 보상은 SSV(`@brilliance/monetization-ssv`)로 서버에서 확인하세요.
- `bum`의 소스 스캔은 정규식 기반입니다. AST 기반 분석이 아니므로 우회 가능합니다 — 감사 보조 도구로만 취급합니다.
- 배너는 지속형 형식(`PERSISTENT_FORMATS`)으로, Core가 정책 변화마다 다시 확인해 내리고 다시 띄웁니다(AdMob·GPT). 네이티브 광고 lifecycle은 아직 설계 수준입니다.
