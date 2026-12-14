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

## 미구현 (⬜)

- 실제 수익 수집: AdMob Reporting API, Firebase/BigQuery 연동 — Phase 4
- Remote Config로 한도 조정: `bum remote-config`가 현재 설정과 같은 값의 템플릿을 만듭니다. 콘솔에서 값을 바꿔도 안전 하한선은 넘을 수 없습니다.
- `bum report`(월간 보고), `bum optimize`(권고 → Remote Config 변경안) — Phase 4
- 노출 단위 수익(`AdResult.revenue`)의 집계·저장 — 현재는 `impression` 이벤트로만 전달
