# 광고 정책

이 SDK의 광고 정책은 **우선순위가 있는 규칙**입니다. 위의 규칙은 아래 규칙으로 완화할 수 없습니다.

1. 법·스토어 정책·안전 (코드에 고정: `packages/config-schema/src/safety.ts`)
2. 앱 고정 정책 (`lockedPolicy`)
3. Remote Config
4. 앱 설정 (`monetization.config.json`)
5. Preset 기본값

## 1. 절대 금지 (안전 하한선)

| 상황 | 차단 대상 | 코드 |
| --- | --- | --- |
| 게임 진행 중 `gameplay` | 모든 형식 (보상형 포함) | `ACTIVE_GAMEPLAY` |
| 실시간 멀티플레이 `multiplayer_active` | 모든 형식 | `MULTIPLAYER_ACTIVE` |
| 화면 미러링/공유 `screen_mirroring` | 모든 형식 | `UNSAFE_CONTEXT` |
| 결제 진행 `payment_active`, 로그인 `authentication` | 모든 형식 | `UNSAFE_CONTEXT` |
| 백그라운드 `background` | 모든 형식 | `UNSAFE_CONTEXT` |
| 일시정지 `game_paused`, 앱 시작 `app_start`, 알 수 없음 `unknown` | 강제 형식 (`app_open`은 `app_start`에서 예외) | `UNSAFE_CONTEXT` |
| 아동 대상 앱 / 아동 사용자 | 모든 서드파티 형식 | `CHILD_PROTECTION` |
| 동의 미확보 (`consentRequired`) | 모든 서드파티 형식, SDK 초기화 포함 | `CONSENT_REQUIRED` |
| 다른 광고 표시 중 | 모든 형식 | `AD_ALREADY_SHOWING` |
| 경쟁 결과에 영향을 주는 보상 | 보상 지급 | 보상 거부 |

## 2. 빈도 안전 범위

어떤 출처의 값이든 아래 범위로 clamp됩니다.

| 설정 | 범위 |
| --- | --- |
| `interstitialCooldownSeconds` | 120 – 86 400 |
| `maxInterstitialPerDay` | 0 – 12 |
| `maxInterstitialPerSession` | 0 – 4 |
| `maxRewardedPerDay` | 0 – 30 |
| `rewardedCooldownSeconds` | 0 – 86 400 |
| `minimumCompletedSessions` | 0 – 1 000 |
| `minimumUsageSeconds` | 0 – 86 400 |
| 운영비 충당 목표 | 50 – 500 % (기본 130 %) |

- 전면형 3종(`interstitial`, `app_open`, `rewarded_interstitial`)은 하나의 쿨다운·일일·세션 예산을 공유합니다.
- 일일 한도는 24시간 rolling window이며 노출(impression) 기준입니다.

## 3. 기본값

- 모든 Preset: 전면·배너·네이티브·앱 시작·보상형 전면 **꺼짐**. `consentRequired: true`, `personalizedAdsDefault: false`, `unknownAgeMode: "restricted"`.
- 보상형은 게임·AI 서비스 Preset에서만 켜져 있고, 유틸리티·커뮤니티·교육 앱은 자체 홍보(house ad)만 켜져 있습니다.
- 신규 사용자 보호: 완료 세션 3회(유틸리티·커뮤니티 5회) + 사용 10분 전에는 강제 광고 없음.
- 꺼진 형식에도 placement가 정의되어 있는 이유: 운영비 충당 데이터를 본 뒤 관리자가 Remote Config로 켤 때 위치를 다시 정하지 않도록 하기 위함입니다.

### 전면·보상형 빈도 기본값의 근거 (실제 앱 6개 출시)

Tilblo, Aeroblio, Puzzlory, Mazeblio, Dotblio, Brickory 6개 게임을 출시하면서 소유자가 정한 기준입니다. `casual-game` Preset에 **이미 같은 값**이 들어 있습니다. 이번에 Preset 값은 바꾸지 않았고, 근거만 남깁니다([release-lessons.md](release-lessons.md)).

| 기준 | Preset 값 (`presets/casual-game.json`) |
| --- | --- |
| 전면 광고는 결과 화면 뒤에만 | `placements.interstitial`: `game_completed`, `level_completed`, `multiplayer_completed`. 게임 진행 중은 안전 하한선이 막음 |
| 완료한 판 3번 이상 **그리고** 플레이 10분 이상 뒤부터 | `frequency.minimumCompletedSessions: 3`, `minimumUsageSeconds: 600`. 둘 다 채워야 함(`NEW_USER_PROTECTION`) |
| 전면 광고 간격과 한도 | `interstitialCooldownSeconds: 600`, `maxInterstitialPerSession: 2`, `maxInterstitialPerDay: 3` |
| 보상형은 사용자가 고를 때만(예: "이어하기") | 보상형은 사용자 시작 형식. 앱은 `showRewarded()`를 버튼 탭에서만 부름. `placements.rewarded`: `home`, `game_completed`, `game_failed`, `maxRewardedPerDay: 5` |
| 첫 광고 직전에 동의 | `consentTiming: 'first_ad'`(기본값). 위 조건을 처음 채운 전면 광고 차례에는 광고 대신 동의 창만 뜸(release-lessons #H) |

전면 광고(`formats.interstitial`)는 Preset에서 꺼져 있습니다. 앱이 설정에서 켜면 위 기준이 그대로 적용됩니다. 출시한 앱들도 이 Preset 값 그대로 전면 광고를 켰습니다.

## 4. Preset 요약

| Preset | mode | 기본 켜짐 | 비고 |
| --- | --- | --- | --- |
| casual-game | minimal | 보상형, house ad | 판 종료·실패·홈 |
| multiplayer-game | minimal | 보상형, house ad | 보상형은 홈에서만(매치 주변 제공 안 함), 전면은 매치 종료 후만 |
| utility-app | minimal | house ad | 편집·AI 처리 중 차단 |
| community-app | minimal | house ad | 편집 중 차단 |
| education-app | rewarded_only | house ad | 학습 중(`learning_active`) 차단 |
| ai-service | rewarded_only | 보상형, house ad | 생성 중(`ai_processing`)·편집 중 차단, 서버 검증 보상 권장 |
| child-safe | disabled | 없음 | `audience: child_directed`, 서드파티 광고 전면 차단 |

정확한 값은 `presets/*.json`이 원본입니다(`tools/scripts/presets.source.mjs`에서 생성).

- `mode` 중 정책 엔진이 따로 처리하는 것은 `disabled`(모든 광고 차단)와 `rewarded_only`(보상형·house ad만)뿐입니다. `minimal`·`cost_recovery`·`balanced`·`custom`은 현재 **같은 동작**이며, 실제 노출은 `formats`·`frequency`·`placements`가 정합니다. 수익 상황에 따라 노출을 자동으로 늘리는 모드는 의도적으로 만들지 않았습니다.
- ai-service Preset은 Phase 11부터 `ai` 섹션을 가집니다: 무료 등급 하루 20·월 300 요청, `ai_plus` 권한 등급 하루 300·월 5000, 보상형 충전 광고 1회당 3요청·하루 3회(무료 등급만), AI 데이터 공유 동의 필수.

## 5. 보상형 UX 규칙

- 광고 시청 여부는 항상 사용자가 선택합니다. 보상 내용과 광고 길이를 버튼에 명시하세요.
- 광고를 닫거나 실패하면 보상은 지급되지 않지만, 앱 흐름은 계속되어야 합니다.
- 보상은 편의 아이템(힌트, 재도전, 코스메틱 등)으로 제한하고 경쟁 결과에 영향을 주지 않아야 합니다.
- 보상형 한도에 도달하면 버튼을 숨기세요(`check('rewarded').allowed === false`).

## 6. 감사 규칙 (`bum audit`)

| ID | 내용 | 심각도 |
| --- | --- | --- |
| UM001 | 앱 코드에서 광고 SDK 직접 import/호출 | error |
| UM002 | 소스의 운영 AdMob ID (테스트 코드면 error) | warning/error |
| UM003 | 저장소의 비밀정보(개인키, 서비스 계정, 라이브 키) | error |
| UM004 | 설정 검증 오류 / clamp 경고 | error/warning |
| UM005 | 앱 시작 광고, 게임의 배너 | warning |
| UM006 | 첫 출시에 전면 광고 활성화 | warning |
| UM007 | 아동 대상인데 서드파티 형식 활성화 | error |
| UM008 | 설정 파일 없음/읽기 실패 | info/error |
| UM009 | 동의 없이 개인화 광고 | warning |
| UM010 | 안전 하한선에 막히는 무의미한 placement | warning |
| UM011 | `testMode: false` 하드코딩 | warning |
| UM012 | 광고 SDK는 있는데 동의 흐름(UMP/ATT) 없음 | warning |
| UM013 | 구매 코드는 있는데 구매 복원 호출 없음 (App Store 3.1.1) | warning |
| UM014 | AI 사용량 관리를 켰는데 AI 데이터 공유 동의를 요구하지 않음 (App Store 5.1.2(i)) | warning |

`--strict`이면 warning도 종료 코드 1로 처리합니다.
