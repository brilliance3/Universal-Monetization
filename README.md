# Brilliance Universal Monetization

게임·일반 앱·교육 앱·AI 서비스·웹 서비스에 공통으로 적용하는 **이용자 경험 우선** 광고·수익화 SDK입니다.
광고를 많이 보여주는 것이 아니라, **서비스 운영비를 충당하는 최소한의 광고**를 안전하게 운영하는 것이 목표입니다.

> 상태: **v0.11.1, 실험 단계.** (`v0.11.1` 태그·GitHub 릴리스, npm 미게시. BADS Orchestrator가 0.11.1 / `ea869c7`를 고정해 `bum audit`(판정)과 `bum evidence`(경고만)를 실행합니다 — [BADS 핸드오프](docs/BADS_HANDOFF.md).) 정책 엔진 전체는 Mock Provider와 SDK 가짜 구현(AdMob 플러그인, RevenueCat 등)으로 자동 검증됩니다.
> - **실제 출시 앱:** 이 SDK(v0.5.0, 2026-12-22부터 v0.6.0)를 쓰는 게임(gravity_tetris, marblemaze 등)이 2026-12 TestFlight·Play 내부 테스트 빌드에서 실제 광고와 RevenueCat 결제 시트를 띄웠습니다(소유자 확인, [출시 교훈](docs/release-lessons.md)).
> - **0.11.1에서 고침:** 웹 광고 태그를 `index.html`뿐 아니라 사이트의 다른 HTML·코드에서도 찾음(테스트·빌드 결과 제외).
> - **0.11.0에서 바뀜:** 웹 광고(AdSense·GPT)가 있는 사이트도 `bum test`·`bum evidence`가 웹으로 평가. 웹 결제가 없으면 웹 결제 점검(WEB-IAP)은 요구하지 않고 웹 동의 점검(WEB-CMP)만 요구.
> - **0.10.0에서 추가:** 웹 동의 점검 기록(WEB-CMP-001~007, 실제 IAB TCF CMP). `bum evidence`가 동의 영역에 셈.
> - **0.9.0에서 추가:** 웹 결제 점검 기록(`bum test --record <id> --platform web`, WEB-IAP-001~004). `bum evidence`가 결제 권한 영역에 셈.
> - **0.8.0에서 추가:** 웹 결제 권한(RevenueCat Web SDK), `bum report --iap-export`(환불 뒤 실제 IAP 수익을 Cost Optimizer·AppPilot 보고서로), 결제 시트 표시(IAP-011)와 권한 반영(IAP-002)의 분리 기록.
> - **아직 아닌 것:** 결제 시트가 뜬 것은 권한 반영의 증거가 아닙니다. 구매 뒤 이 어댑터가 권한을 반영하는지, 실기기 체크리스트(`bum test`, DEV-001~012, IAP-001~011, 웹 WEB-IAP-001~004·WEB-CMP-001~007)의 항목별 기록, 실제 스토어·RevenueCat 계정 검증은 모두 아직 없습니다(`bum evidence`가 not-run으로 표시). 구현 현황은 [docs/implementation-plan.md](docs/implementation-plan.md)를 보세요.

## 무엇이 다른가

| 원칙 | 구현 |
| --- | --- |
| **Experience Guard** | 모든 광고 요청은 7단계 Policy Engine을 통과합니다. 게임 진행·멀티플레이·화면 미러링·결제·로그인 중에는 어떤 설정으로도 광고가 나오지 않습니다. |
| **Minimal by default** | 모든 Preset은 전면·배너·네이티브·앱 시작 광고를 끈 상태로 시작합니다. 켜지는 것은 보상형(게임·AI 서비스)과 자체 홍보뿐입니다. |
| **Privacy First** | 동의가 확인되기 전에는 서드파티 광고를 요청하지 않고 SDK도 초기화하지 않습니다. 아동 대상 앱은 서드파티 광고가 항상 차단됩니다. |
| **Fail Safe** | 광고·저장소·네트워크·공급자 오류로 SDK 메서드가 실패(reject)하지 않습니다. 광고만 생략됩니다. |
| **Remote Control** | Remote Config로 정책을 조정하되, 안전 하한선(Safety Floor)과 앱 고정 정책은 원격으로 완화할 수 없습니다. Kill Switch를 지원합니다. |
| **Cost Aware** | 운영비 충당률(목표 130%) 기반의 결정론적 권고 엔진. 광고 확대는 항상 관리자 승인이 필요합니다. |
| **Provider Agnostic** | Core는 AdMob·Firebase·React에 의존하지 않습니다. 공급자는 Adapter로 연결합니다. |

## 빠른 시작

```ts
import { createMonetization, createMockProvider } from '@brilliance/monetization';

const monetization = createMonetization({
  appId: 'example-game',
  preset: 'casual-game',
  provider: createMockProvider(),
  testMode: true, // 기본값도 true — 운영 광고는 명시적으로 false를 줘야 합니다
});
await monetization.initialize();               // 절대 reject하지 않습니다

monetization.setContext('gameplay');           // 게임 상태만 알려주면 됩니다
monetization.setContext('game_completed');
monetization.recordSessionCompleted();

const result = await monetization.showRewarded({
  reward: { type: 'hint', amount: 1 },
  onReward: (tx) => grantHint(),               // 트랜잭션당 최대 1회
});
if (result.status === 'blocked') console.log(result.decision.code); // 예: CONSENT_REQUIRED
```

React: [`@brilliance/monetization-react`](packages/react) — `MonetizationProvider`, `useAppContext`, `useRewardedAd`, `useInterstitialAd`, `useAdConsent`, `useEntitlements`.
자세한 내용은 [docs/quick-start.md](docs/quick-start.md)와 [docs/integration-guide.md](docs/integration-guide.md)를 보세요.

## CLI — `bum`

```bash
bum detect                     # 플랫폼·프레임워크·Firebase·광고/IAP/동의 SDK 감지
bum init --preset casual-game  # monetization.config.json 생성
bum validate                   # 스키마 + 안전 한도 검증
bum audit                      # 정책·보안 검수 → reports/monetization-audit.{json,md}
bum doctor                     # 설정 진단
bum simulate --revenue 75000 --cost 50000   # 운영비 충당률 시뮬레이션
bum integrate                  # 통합 계획 + diff (dry run)
bum integrate --apply          # 적용 (깨끗한 git 트리에서만)
bum migrate [--apply]          # 직접 광고 SDK 호출 → SDK 교체 계획 (--apply: 각 지점에 TODO 표시, 코드는 바꾸지 않음)
bum test --list                # 실기기 검증 체크리스트 (증거 없으면 종료 코드 3)
bum remote-config              # Firebase Remote Config 템플릿 생성 (게시하지 않음)
bum report --revenue-file admob.json         # 수익 내보내기 + 운영비 → 충당률 보고서 (API 호출 없음)
bum optimize --metrics metrics.json          # 감소 방향 Remote Config 제안 (적용하지 않음)
bum revenue-export --events rc-events.json   # RevenueCat 웹훅 이벤트 → 검증된 인앱 결제 수익(중복 제거, SANDBOX 제외, actual/estimate/unknown)
bum experiment --id … --set key=value       # 실험 제안서(가드레일·중단 조건, 적용 안 함) / --readback으로 게시 값 대조
bum update [--apply]                         # SDK 패키지·설정 스키마·Remote Config 템플릿 점검 (레지스트리 조회 없음)
bum disable --apply            # 광고 비활성화
bum evidence                   # 동의·결제 권한·실기기·공급자 증거 → BADS 전달용 보고서 + envelope (미확인은 not-run, 종료 코드 3)
```

종료 코드: `0` 정상 · `1` 정책 위반 · `2` 사용법/내부 오류(미구현 명령 포함) · `3` 근거 데이터 없음 — BADS 공통 규약.

## 패키지

| 패키지 | 역할 |
| --- | --- |
| `@brilliance/monetization` (`packages/core`) | SDK 진입점. 아래 엔진을 묶고 재노출 |
| `@brilliance/monetization-config-schema` | 공통 계약(타입), 검증기, Preset, 안전 하한선, Remote Config 매핑 |
| `@brilliance/monetization-context-engine` | 앱 상태 모델, 포그라운드 시간 추적 |
| `@brilliance/monetization-frequency-controller` | 재시작·시계 조작에도 유지되는 빈도 제한 |
| `@brilliance/monetization-policy-engine` | 순수 함수 7단계 광고 노출 판단 |
| `@brilliance/monetization-reward-engine` | 멱등 보상 원장(중복 지급 방지, SSV 대기) |
| `@brilliance/monetization-usage-engine` | AI 사용량 등급(권한별 일·월 쿼터, 보상형 충전, 구매 크레딧, 데이터 공유 동의) |
| `@brilliance/monetization-revenue-engine` | 운영비 충당률 계산, 사용자당 AI 원가 대비 수익, 규칙 기반 권고 |
| `@brilliance/monetization-adapter-storage` | 메모리 / Web Storage / 비동기 KV 저장소 |
| `@brilliance/monetization-adapter-mock` | 네트워크를 쓰지 않는 결정론적 Mock Provider |
| `@brilliance/monetization-adapter-admob` | AdMob(Capacitor) Provider(보상형·전면·앱 오프닝·배너) + UMP/ATT ConsentAdapter (`testMode` 기본 true. 출시 앱의 TestFlight·Play 내부 테스트에서 실제 광고 표시 확인, 항목별 실기기 체크리스트는 미기록) |
| `@brilliance/monetization-adapter-firebase` | Firebase Remote Config 소스 + PII 없는 Analytics 전달 (실제 프로젝트 미검증) |
| `@brilliance/monetization-ssv` | AdMob 보상 서버 검증(SSV) — Node 서버용 (실제 콜백 미검증) |
| `@brilliance/monetization-house-ads` | 자체 홍보 카탈로그 검증·선택·노출 상한 (`useCrossPromotion`이 사용) |
| `@brilliance/monetization-adapter-adsense` | 웹 광고: AdSense H5 Ad Placement API Provider (테스트 모드 기본, 실제 계정 미검증) |
| `@brilliance/monetization-adapter-gpt` | 웹 광고: Google Publisher Tag(Ad Manager) rewarded·게임 수동 전면·banner Provider (테스트 모드에서는 테스트 ad unit만, 실제 계정 미검증) |
| `@brilliance/monetization-adapter-tcf` | 웹 동의: IAB TCF v2.2 CMP(`__tcfapi`) → ConsentAdapter (가짜 CMP로만 검증) |
| `@brilliance/monetization-adapter-revenuecat` | 인앱결제: RevenueCat(Capacitor) EntitlementSource (실제 스토어 미검증) |
| `@brilliance/monetization-react` | React 바인딩 |
| `@brilliance/monetization-cli` | `bum` CLI |

공통 스키마: [`schemas/`](schemas) · Preset: [`presets/`](presets) · 예제: [`examples/react-game`](examples/react-game), [`examples/capacitor-game`](examples/capacitor-game), [`examples/firebase-functions`](examples/firebase-functions) · Claude Code Skill: [`skills/universal-monetization`](skills/universal-monetization)

## 개발

```bash
pnpm install
pnpm verify        # presets/versions/deps 검사 → lint → typecheck → build → 테스트 + 커버리지
pnpm pack:check    # 게시될 tarball 검사 (진입점, 소스 미포함, workspace: 범위 없음)
pnpm test:e2e      # 예제 게임 Playwright (빌드 후)
```

요구 사항: Node ≥ 20 (CI는 22), pnpm 10.

릴리스(changesets): 변경마다 `pnpm changeset` → main에 병합되면 워크플로가 버전 PR을 만듭니다(`pnpm release:version`: 버전 올림 + 버전 상수 재생성). 게시는 `release` 보호 환경에서 수동 실행할 때만 합니다(검증 + tarball 검사 후 `changeset publish`). 아직 한 번도 게시하지 않았습니다.

## 문서

[아키텍처](docs/architecture.md) · [구현 계획](docs/implementation-plan.md) · [빠른 시작](docs/quick-start.md) · [통합 가이드](docs/integration-guide.md) · [광고 정책](docs/advertising-policy.md) · [개인정보·규제](docs/privacy-compliance.md) · [Provider 가이드](docs/provider-guide.md) · [크로스플랫폼](docs/cross-platform.md) · [광고·결제 문구(i18n)](i18n/README.md) · [수익·운영비 관리](docs/revenue-management.md) · [BADS 연동](docs/bads-integration.md) · [실기기·실계정 검증](docs/verification-checklist.md) · [npm 게시](docs/release.md) · [개발 보고서](reports/development-report.md)

## 라이선스

[MIT](LICENSE)
