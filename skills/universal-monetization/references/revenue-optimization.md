# 운영비 충당 최적화

원칙: **운영비 충당이 목표, 수익 극대화가 아님.** 기본 목표 130%.

1. 수치 확보: 월 순수익(수수료 제외), 월 운영비. 운영비는 cost-optimizer `.cost/reports/latest.json`이 있으면 그것을 사용(`basis` 확인 — assumed는 추정치).
2. `bum simulate --revenue N --cost N [--metrics metrics.json] --format json`
3. 결과 해석:
   - `below_break_even` → **비용 절감을 먼저** 제안(cost-optimizer). 광고 확대는 근거와 함께 사용자 승인을 받는다.
   - `on_target_band` → 유지.
   - `above_target` → 강제 광고 빈도를 줄이는 것을 제안.
   - 데이터 부족(7일·28일·노출 1,000 미만) → 변경하지 않는다.
4. 권고(`recommendations[]`)의 `requiresApproval: true`는 반드시 사용자 확인. `autoApplicable`이어도 Phase 1에는 자동 적용 기능이 없다 — 변경은 Remote Config/설정 파일 수정으로 사람이 한다.
5. 어떤 경우에도 아동 보호·게임 진행 차단·동의 규칙을 바꾸는 제안은 하지 않는다.

metrics.json 형식:

```json
{
  "last7d":  { "days": 7,  "impressions": 300,  "retentionRate": 38, "adComplaintRate": 0.4, "sdkErrorRate": 1.2 },
  "last30d": { "days": 30, "impressions": 1400, "retentionRate": 40, "adComplaintRate": 0.3 }
}
```
