# universal-monetization 후속 점검 (2026-12-31)

기준: 릴리스 v0.7.0(`ad896cb`), `main`(`b1ccc6f`), 이 브랜치(`claude/bum-web-iap-report`).
표기: ✅ 구현·자동 테스트 통과 · 🟡 일부만 구현 또는 자동 테스트만 있음 · ⬜ 미구현 또는 미실행.
**자동 테스트는 가짜 플러그인·Mock Provider·픽스처로만 돌았습니다. 실제 광고 요청, 스토어 결제, RevenueCat·AdMob 계정은 한 번도 쓰지 않았습니다.**

| 요청 항목 | 상태 | 근거 | 남은 것 |
| --- | --- | --- | --- |
| iOS·Android·Web 공통 권한 관리 | 🟡 | iOS·Android: `createRevenueCatEntitlementSource`(Capacitor). Web: 이번에 추가한 `createRevenueCatWebEntitlementSource`(purchases-js). 둘 다 같은 매핑을 쓰고, 날짜 형식 차이(문자열/`Date`)는 테스트로 같은 결과를 확인. 실제 purchases-js 타입으로 컴파일 계약 테스트 | 실제 RevenueCat 프로젝트에서 교차 플랫폼 확인(체크리스트 4c WEB-IAP-003(옛 표기 WEB-IAP-3)) |
| RevenueCat 및 지원 결제 공급자 | 🟡 | 지원: RevenueCat(Capacitor 15, Web 1.x), 서버 웹훅 `handleRevenueCatWebhook`. Dart·C# 포트는 권한을 저장하지 않고 앱이 `setAdsRemoved`로 넘김 | 다른 결제 공급자(직접 StoreKit/Play Billing)는 미지원. 필요할 때 `EntitlementSource` 구현 추가 |
| 구매·구독·복원·해지·환불·만료·계정 전환 | 🟡 | `entitlement-scenarios` 10건(가짜 RevenueCat), 웹훅 4건, 환불 판정(`CUSTOMER_SUPPORT` 취소 포함) | 실기기 IAP-001~011 기록 전부 not-run |
| 유료 사용자 광고 제거 보장 | ✅ | 정책 엔진 3단계: `adsRemoved`면 강제 광고 전부 차단(보상형·하우스 광고는 preset 설정). 오프라인·스토어 오류 때 캐시 유지 | 실기기 DEV-010·IAP-002 |
| **실제 sandbox 결제·실기기 검증** | ⬜ | 이 환경에는 기기·스토어 계정이 없음 | `bum test --record`로 IAP-001~011 기록, 웹은 체크리스트 4c |
| 광고 빈도·노출 조건 | ✅ | 빈도 엔진·conformance vectors·신규 사용자 보호·안전 하한(`safety.ts`) | 운영 수치는 `bum experiment` 제안 → 소유자 승인 |
| 게임 중 광고 방지·유료 사용자 보호 | ✅ | 게임 진행·멀티플레이·결제·인증·백그라운드 중 광고 금지(하드 차단), policy matrix 테스트 | 실기기 DEV-005 |
| 교육·아동 대상 정책 | ✅ | `child-safe`(서드파티 광고 전부 꺼짐, 하우스 광고도 꺼짐), `education-app`(강제 광고 없음, 비개인화) preset. 아동 대상 서드파티 광고 금지는 안전 하한 | 앱별 연령 판정은 앱 몫 |
| 국가별 가격·앱별 비용 분석 | 🟡 | `bum revenue-export`의 국가·월별 분해, `bum economics`(실제 cost-optimizer 보고서) | 국가별 가격표 자체는 스토어 설정이라 읽기만 함. 가격 변경은 하지 않음(별도 승인) |
| Cost Optimizer에 실제 수익·환불 자료 | 🟡 | 이번에 추가: `bum report --iap-export`가 환불 뒤 IAP 순수익·환불액·국가·월을 보고서에 넣음 | 실제 웹훅 데이터로 확인 안 함. Cost Optimizer가 `data.iap`을 읽는지는 그쪽 변경이 필요 |
| AppPilot 통합 대시보드 | 🟡 | BO의 AppPilot 연결이 읽는 `monetization-revenue-report` 요약 필드를 계약 테스트로 고정. `--iap-export`를 써도 같은 필드 | AppPilot 화면은 AppPilot 레포 일(BO `docs/APPPILOT.md`) |
| App Auditor·App Publisher 증빙 | 🟡 | `bum evidence` + `bads.report` envelope. BO PR #5가 evidence를 경고로만 연결(병합 전) | App Auditor·Publisher가 envelope을 직접 읽는 연결은 없음 |
| 결제 시트 표시와 권한 반영의 분리 검증 | 🟡 | 이번에 추가: IAP-011(결제 시트)과 IAP-002(권한 반영)를 따로 기록하고, evidence의 entitlement 영역은 둘 다 있어야 통과 | 실기기 기록 not-run |
| BO 사용 버전 vs 최신 | ✅ | BO 잠금 0.7.0/`ad896cb`(PR #2 병합). 차이·고정 정보·계약 테스트: `docs/bads-integration.md` "BO 잠금 현황과 버전 차이" | 이 브랜치 변경은 릴리스 뒤 별도 잠금 PR |

승인 없이 하지 않은 것: 가격 변경, 운영 광고 설정 변경, 결제 환경 변경, Remote Config 게시, npm 게시, 릴리스·태그.
