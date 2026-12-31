# 수익·운영비 관리

목표는 **수익 극대화가 아니라 운영비 충당**입니다. 기본 목표 충당률은 130%(spec §24)이며, 50–500% 범위에서 조정할 수 있습니다.

```
운영비 충당률(%) = 월 순수익 / 월 운영비 × 100
순수익 = 광고·결제 총수익 − 플랫폼 수수료
```

## 계산 (`revenue-engine`, ✅)

`computeCostRecovery({ monthlyNetRevenue, monthlyCost, targetRatio })`

| status | 조건 |
| --- | --- |
| `no_cost` | 운영비 0 |
| `below_break_even` | 충당률 < 100% |
| `on_target_band` | 100% ≤ 충당률 < 목표 |
| `above_target` | 충당률 ≥ 목표 |

## 권고 규칙 (`recommendPolicy`, ✅)

결정론적 규칙만 사용합니다(학습·자동 최적화 아님). 7일·30일 창을 함께 봅니다.

| 순서 | 조건 | 권고 | 자동 적용 가능 | 승인 필요 |
| --- | --- | --- | --- | --- |
| 1 | 최근 7일 SDK 오류율 ≥ 10% | `suspend_provider` | ✅ | |
| 2 | placement 불만율 7일/30일 ≥ 1.5배 | `disable_placement` | ✅ | |
| 3 | 운영비 0 | `disable_forced_ads` | ✅ | |
| 4 | 데이터 부족(7일 < 7일치, 30일 < 28일치, 30일 노출 < 1,000) | `keep_safe_policy` (변경 없음) | | |
| 5 | 리텐션 3%p 이상 하락(30일 대비 7일) | `reduce_forced_ad_frequency` | ✅ | |
| 6 | 충당률 < 100% | `review_cost_and_monetization` (비용 절감 먼저, 광고 확대 검토) | | ✅ |
| 7 | 충당률 ≥ 목표 | `reduce_forced_ad_frequency` | ✅ | |
| 8 | 그 외 | `keep_current_policy` | | |

- **광고 확대는 항상 관리자 승인이 필요**하며 자동 적용되지 않습니다.
- 줄이는 방향(감소·중지)만 사전 승인 범위 안에서 자동 적용 대상이 될 수 있습니다. Phase 1에는 자동 적용 기능 자체가 없습니다(권고만 출력).
- 아동 보호·게임 진행 차단 규칙을 바꾸는 권고는 존재하지 않습니다.

## 시뮬레이션 (`bum simulate`, ✅)

```bash
bum simulate --revenue 75000 --cost 50000 --target 130 --currency KRW
bum simulate --gross-revenue 100000 --fee 30 --cost 50000
bum simulate --revenue 75000 --cost-report .cost/reports/latest.json      # cost-optimizer 보고서
bum simulate --revenue 75000 --cost 50000 --metrics metrics.json          # 7d/30d 지표 → 권고
```

결과: `reports/revenue-simulation.json` (BADS 보고서 envelope). 운영비를 cost-optimizer 보고서에서 읽은 경우 `basis`(assumed/measured/…)가 함께 기록되어 추정치와 측정치를 구분합니다. 운영비를 알 수 없으면 종료 코드 3(근거 없음)입니다.

## 수익 보고 (`bum report`, 🟡)

수익 데이터는 **로컬 내보내기 파일**에서 읽습니다. `bum`은 보고 API를 호출하지 않습니다(BADS 로컬 우선 규약, 인증정보를 다루지 않음).

| 입력 | 형식 | basis |
| --- | --- | --- |
| AdMob API 응답 | `accounts.networkReport.generate` 응답 JSON 배열(header / row… / footer). `DATE` 차원 + `ESTIMATED_EARNINGS` 필수, `FORMAT`·`AD_UNIT`·`IMPRESSIONS` 선택 | estimated |
| BigQuery 결과 | `bum report --print-sql`이 만든 SQL(Firebase Analytics 내보내기의 `ad_impression` 이벤트 합계)을 `bq query --format=json`으로 실행한 결과 | estimated |
| 정규화 파일 | `{ "basis": "confirmed", "rows": [{ "date", "format", "earnings", "currency", "impressions" }] }` — 지급 확정액 등 | 파일의 basis |
| 수동 | `--revenue N`(월 순수익) | assumed |

인앱 결제는 `--iap-revenue N`(월 순수익 수동 입력) 또는 `--iap-export reports/revenue-export.json`(저장된 `bum revenue-export` 보고서) 중 하나로 넣습니다. `--iap-export`의 동작:

- 월 IAP 순수익은 환불을 뺀 값이고, 스토어 수수료는 RevenueCat의 take-home 비율로 추정합니다(`estimate`). 그래서 보고서의 `revenueBasis`는 광고 쪽 basis와 `estimated` 중 약한 쪽이 됩니다. 정산(payout)은 `unknown`입니다.
- 보고서 통화가 USD이면 RevenueCat의 USD 환산을 씁니다. 다른 통화이면 내보내기에 그 통화 하나만 있을 때만 읽고, 그렇지 않으면 환산하지 않고 종료 코드 3으로 거부합니다.
- 환불액(월 환산)은 `summary.monthlyIapRefunded`에 들어갑니다. 국가별·월별 분해와 SANDBOX 제외 수는 `data.iap`에 들어갑니다. 사용자 id는 들어가지 않습니다.
- 운영 구매·환불이 없는 내보내기는 0이 아니라 "모름"으로 보고 거부합니다(종료 코드 3).

```bash
# AdMob API 응답을 직접 받은 경우 (토큰은 사용자가 관리, bum에 넘기지 않음)
bum report --revenue-file admob-network-report.json                       # 운영비: .cost/reports/latest.json
bum report --print-sql --dataset my-project.analytics_123 --from 2026-11-01 --to 2026-11-30 > ad-revenue.sql
bq query --use_legacy_sql=false --format=json "$(cat ad-revenue.sql)" > bq-rows.json
bum report --revenue-file bq-rows.json --iap-revenue 40000 --cost 50000 --metrics metrics.json
```

- 기간이 30일이 아니면 30일 기준으로 환산하고, 28일 미만이면 "외삽"이라고 한계에 적습니다.
- 통화가 섞이거나 운영비 통화와 다르면 환산하지 않고 종료 코드 3입니다.
- cost-optimizer 보고서에 `monthlyOptimized`가 있으면 **절감 적용 시 충당률**을 함께 보여 줍니다.
- 결과: `reports/revenue-report.{json,md}` (`monetization-revenue-report`).

## 정책 제안 (`bum optimize`, ✅ 권고만)

```bash
bum optimize --metrics metrics.json [--template-out remoteconfig.proposal.json]
```

`reports/revenue-report.json` + 7/30일 지표 + `monetization.config.json` → `recommendPolicy` → Remote Config 변경안.

| 권고 | 제안 |
| --- | --- |
| `reduce_forced_ad_frequency` | `interstitial_max_per_day` 25%(최소 1) 감소, `interstitial_cooldown_seconds` 1.5배(상한 내) |
| `disable_forced_ads` | `interstitial_enabled = false` |
| `suspend_provider`, `disable_placement` | 수동 조치 안내(Remote Config 키 없음) |
| `review_cost_and_monetization` | **승인 항목**으로만 기록. 값으로 만들지 않음 |
| `keep_*` | 변경 없음 |

- 제안은 감소 방향만 만들고, 결과가 검증기를 통과하며 현재보다 느슨하지 않은지 확인합니다.
- 아무것도 적용·게시하지 않습니다. `--template-out` 파일은 사람이 검토한 뒤 직접 게시합니다.
- `--metrics`가 없으면 종료 코드 3(지표 없이 정책을 바꾸지 않음).

## 사용자당 AI 원가 대비 수익 (`bum economics`, ✅ 계산 · 🟡 cost-optimizer는 실제 0.6.0 보고서로, AppPilot은 fixture로만 검증)

```bash
bum economics --apppilot apppilot-metrics.json \
  --ad-revenue 60 --subscription-revenue 240 \
  --cost-report .cost/reports/latest.json --dau 300 \
  --tiers tiers.json
```

| 입력 | 출처 |
| --- | --- |
| 사용자 수(MAU) | `--users`, 또는 AppPilot `snapshot.values.mau` (null이면 종료 코드 3) |
| 수익 | `--ad-revenue`·`--revenue-file`(AdMob·BigQuery 내보내기), `--subscription-revenue`, `--other-revenue`, 없으면 AppPilot `revenueUsd` |
| AI 원가 | `--ai-cost`, 또는 cost-optimizer 보고서 `cost.simulation`에서 `--dau` 시나리오의 AI 항목 합계, 또는 AppPilot `estimatedCostUsd` |
| 단위 원가 | `--cost-per-unit`, 또는 AI 원가 ÷ `--units`(없으면 AppPilot `aiCalls`) |
| 등급별 | `--tiers` 파일 `[{id, users, monthlyNetRevenue, monthlyUnits?, monthlyAiCost?}]` |
| 무료 등급 한도 | `monetization.config.json`의 `ai` (쿼터 + 보상형 충전 × 30일) |

결과: ARPU, 사용자당 AI 원가·총원가·마진, 수익 대비 AI 원가 비율, 충당률, 등급별 마진, 무료 사용자가 쿼터를 다 쓸 때의 최악 원가와 그 사용자의 수익 비교.

| 권고 | 조건 |
| --- | --- |
| `bound_free_quota` | 무료 등급에 일·월 쿼터가 모두 없음 |
| `reduce_free_quota` | 무료 사용자 최악 원가 > 무료 사용자당 수익 |
| `optimize_ai_cost` | AI 원가가 수익의 50% 초과(또는 수익 0) → cost-optimizer 실행 권장 |
| `review_tier_price` | 유료 등급 마진이 음수 |

- **광고를 늘리라는 권고는 만들지 않습니다.** AI 원가 부족분은 쿼터·요금·모델 비용으로 맞춥니다.
- 통화 변환은 하지 않습니다. 입력 통화가 섞이면 종료 코드 3.
- cost-optimizer의 헤드라인 `cost.monthlyCurrent`는 첫 시나리오(DAU 100) 값이라 사용자당 계산에 쓰지 않습니다. `--dau`로 시나리오를 지정해야 합니다.

## 미구현 (⬜)

- 보고 API 직접 호출(AdMob Reporting API OAuth, BigQuery 실행), 예약 수집, 대시보드 UI
- 노출 단위 수익(`AdResult.revenue`)의 집계·저장 — 현재는 `impression` 이벤트로만 전달
- 감소 제안의 사전 승인 범위 내 자동 적용
