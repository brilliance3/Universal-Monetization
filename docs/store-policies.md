# 스토어·광고 정책 대조표 (2026-12-16 기준)

이 문서는 스토어별 결제·광고 정책이 SDK 기본값과 어떻게 맞물리는지 정리합니다. 정책은 자주 바뀌므로 **출시 전에 원문을 다시 확인**하세요. 법률 자문이 아닙니다.

## 확인 수준

| 표기 | 의미 |
| --- | --- |
| **원문** | 공식 원문 페이지를 직접 읽어 확인 |
| **요약** | 공식 페이지에 접근하지 못해(이 작업 환경의 네트워크 정책이 support.google.com 등을 막음) 검색 결과 요약으로만 확인. 출시 전 원문 확인 필요 |
| **2차** | 언론·업계 자료로만 확인 |
| **심사** | 우리 앱이 실제 심사에서 받은 거절·정보 요청([release-lessons.md](release-lessons.md)) |

## 1. Apple App Store

| 정책 (App Review Guidelines, 2026-10-16 개정판) | 확인 | SDK 기본값·대응 |
| --- | --- | --- |
| 3.1.1 디지털 콘텐츠·기능 잠금 해제는 IAP. 구매한 크레딧은 만료되면 안 됨. 복원 수단 필수. 랜덤 아이템은 확률 공개 | 원문 | 구매 AI 크레딧(`grantPurchase`)은 만료되지 않음. 복원 호출이 없는 구매 코드는 `bum audit` **UM013** 경고. 랜덤 보상은 기능 없음 |
| 3.2.2(x) 광고 시청 보상 허용 | 원문 | 보상형 광고는 사용자 시작만, 서버 검증 후 지급(SSV) |
| 3.1.2 구독: 지속적 가치, 최소 7일, 모든 기기에서 이용, 제공 내용 명확히 | 원문 | 권한은 `products` 단위로 기기 간 동기화(RevenueCat). 만료일 + 오프라인 유예 3일(`entitlementGraceMs`) |
| 3.1.3 리더·멀티플랫폼 앱의 웹 구매 잠금 해제, 미국 스토어프런트 외부 링크·버튼 허용 | 원문 | SDK는 외부 결제 UI를 만들지 않음. 앱이 결정 |
| 5.1.2(i) 개인정보를 서드파티 AI와 공유하기 전 명시적 허락 | 원문 | `ai.dataSharingConsentRequired` 기본 `true`(ai-service Preset). 끄면 **UM014** 경고 |
| 1.3 / 5.1.4 Kids 카테고리: 서드파티 광고·분석 금지(사람이 검토한 맥락 광고 예외) | 원문 | 아동 대상(`privacy.audience: child_directed`) 또는 연령 신호 `child`이면 서드파티 광고 형식 금지(안전 하한선, **UM007** error) |
| 2.5.18 광고는 연령 등급에 맞게, 전면 광고는 명확한 닫기, 광고 신고 수단 | 원문 | 닫기·신고 UI는 광고 SDK가 제공. 하우스 광고는 앱 UI 책임 |
| 2.1 앱 완성도: 심사자가 기능을 찾지 못하면 정보 요청(로그인·계정 삭제·UGC 신고/차단·유료 기능의 실기기 녹화 요구) | 심사 | 스토어가 상품을 안 돌려줘 "광고 제거"가 안 보이면 2.1 위험. `checkRemoveAdsOffer()` 개발 진단([release-lessons #I·#K](release-lessons.md)) |
| 5.6 개발자 행동 강령: 서버·빌드 스위치로 기능을 숨기거나 켜고 끄는 앱 | 심사 | Mazeblio·Puzzlory·Brickory 거절(#O). SDK는 Remote Config를 기본 연결하지 않고 결제 화면 원격 스위치 없음. 연동 가이드 §6 "심사 위험" |
| ATT: 추적 전 허락 | 원문 | `createAdMobConsentAdapter({ requestTrackingAuthorization: true })`이면 UMP 다음에 ATT 요청. 거부 시 비개인화 |
| Declared Age Range API (iOS 26.2+) | 원문 | `ageSignalFromRange()`로 `AgeSignal` 변환(아래 §5) |
| Epic v. Apple: 2025-12-11 제9순회 항소법원 금지명령 유지, 2026-06-30 대법원 상고 허가, 2027-01-11 변론 | 2차 | 미국 외부 링크 규칙은 판결에 따라 바뀔 수 있음 |
| EU 대체 조건(핵심 기술 수수료 5% 등), 일본 MSCA(21%) | 2차 | 수수료는 `bum simulate --fee`에 직접 입력 |
| 텍사스 SB2420(앱 스토어 연령 확인) Apple 적용 2026-06-04 | 2차 | 연령 신호가 오면 `setAge()`에 반영 |

## 2. Google Play

| 정책 | 확인 | SDK 기본값·대응 |
| --- | --- | --- |
| 구매는 3일 안에 승인(acknowledge)하지 않으면 환불 | 원문 | RevenueCat 등 결제 SDK가 처리. SDK는 권한만 읽음 |
| 구독 고지: 가격, 갱신, 무료 체험 전환, 해지 방법 | 요약 | 결제 문구 카탈로그 `monetizationPayment`(i18n, draft) |
| 2026-06-30부터 미국·영국·EEA 새 수수료 모델(20%, 첫 $1M 10%, Play Billing 5% 별도) | 요약 | `bum simulate --fee` |
| 미국 외부 링크·대체 결제, 2026-10-01부터 보고·수수료 | 요약 | 앱이 결정 |
| Families 정책: 자체 인증 SDK만, 아동 개인화 광고 금지, 혼합 연령은 중립적 연령 확인 | 요약 | 아동이면 서드파티 광고 차단, 연령 미상은 보호적으로 처리 |
| AI 생성 콘텐츠 앱: 앱 안 신고 기능 필요 | 요약 | 앱 UI 책임(SDK 범위 밖) |
| Play Age Signals API | 요약 | `ageSignalFromRange()` |

## 3. AdMob·Google 광고

| 정책 | 확인 | SDK 기본값·대응 |
| --- | --- | --- |
| 앱 로드·종료 시 전면 광고 금지 | 요약 | `app_start`·`background`에서 강제 광고 차단(안전 하한선). 종료 맥락에는 광고 없음 |
| 사용자 행동 2회당 전면 광고 1회 이하, 미리 로드 | 요약 | 전면 광고 쿨다운 하한 120초, 하루 최대 12회, 세션 최대 4회(clamp). 정책 통과 시에만 preload |
| 보상형: 명시적 선택, 보상 고지, 거절해도 이용에 지장 없음. 보상형 전면 광고는 "아니요"가 있는 소개 화면 | 요약 | 보상형은 `userInitiated`만. AI 충전은 무료 등급에서만, 거절해도 쿼터는 유지 |
| 앱 오프닝 광고는 시작·포그라운드 복귀 때만 | 요약 | `app_open` 형식 기본 꺼짐. 켜도 `app_start`에서만 예외 |
| EEA·영국(2024-01-16)·스위스(2024-07-31)는 Google 인증 CMP 필수 | 요약 | 네이티브 UMP, 웹 TCF v2.2 어댑터 |
| Better Ads Standards(모바일 웹): 프리스티셜·카운트다운 포스티셜 금지, 광고 밀도 30% 이하 | 요약 | 웹은 H5 Ad Placement API(`adBreak`)만 사용, 배너 밀도는 앱 레이아웃 책임 |
| H5 Ad Placement API 유형 preroll/start/pause/next/browse/reward | 요약 | AdSense 어댑터는 전면 `next`(설정으로 start/pause/browse)·보상형 `reward`. `preroll` 미사용 |

## 4. 아동 보호

| 정책 | 확인 | 대응 |
| --- | --- | --- |
| COPPA 개정 규칙 준수일 2026-04-22 | 요약 | 아동이면 서드파티 광고 금지, 하우스 광고만 |
| GDPR 제8조 디지털 동의 연령(국가별 13–16) | 원문(조문) | `ageSignalFromRange(range, { ageOfConsent })`로 국가 기준 지정 |

## 5. 연령 신호 매핑 (`ageSignalFromRange`)

Apple Declared Age Range, Play Age Signals, 앱의 중립적 연령 확인 결과를 `{ lowerBound, upperBound }`로 넘기면 `AgeSignal`을 돌려줍니다.

- 범위가 아동 연령(기본 13세 미만)과 겹치면 `child`
- 동의 연령(기본 16세) 미만과 겹치면 `under_age_of_consent`
- 하한이 동의 연령 이상이면 `adult`
- 범위가 없거나 읽을 수 없으면 `unknown` (정책 엔진이 보호적으로 처리)

OS API 응답을 이 형태로 바꾸는 코드는 앱(또는 네이티브 브리지)에 둡니다. **실기기에서 두 API를 호출해 본 적은 없습니다.**

## 6. 테스트 광고와 실제 광고 분리

| 장치 | 동작 |
| --- | --- |
| `testMode` 기본값 | `true`. AdMob은 Google 데모 광고 단위, AdSense는 `data-adbreak-test="on"`, GPT는 테스트 단위만 |
| `adTestMode({ isProductionBuild, liveAdsEnabled })` | 운영 빌드 **그리고** 명시적 플래그(예: `VITE_LIVE_ADS=true`)일 때만 실제 광고. 예제 두 개가 이 방식 사용 |
| `bum audit` UM002 / UM011 | 소스의 운영 광고 ID, 하드코딩된 `testMode: false` 경고 |
| 자동화 테스트 | Mock Provider 또는 Google 테스트 ID만 사용. 실제 광고 요청·클릭 없음 |

## 7. 게임성·무료 사용성 보호 기본값 요약

- 게임 진행·멀티플레이·미러링·결제·인증·백그라운드: 모든 광고 금지(하한선, 원격 설정으로도 해제 불가)
- 일시정지·앱 시작·맥락 미상: 강제 광고 금지
- 신규 사용자: 완료 세션·사용 시간 조건 전에는 전면 광고 없음(Preset)
- 게임 Preset: 첫 출시 전면 광고 비활성(UM006), 게임 중 배너 경고(UM005)
- AI 앱: 무료 쿼터는 유한(무제한이면 검증 경고), 보상형 충전은 하루 상한 있음, 유료 크레딧은 만료 없음
- 수익이 비용에 못 미치면 광고를 늘리지 않고 비용 절감·쿼터 조정을 먼저 제안(`bum optimize`, `bum economics`)

## 8. 어댑터 SDK 버전 (2026-12-16 확인)

| SDK | 최신 | 지원 범위 |
| --- | --- | --- |
| `@capacitor-community/admob` | 9.0.1 | `>=9.0.0 <10` |
| `@revenuecat/purchases-capacitor` | 15.3.0 | `>=15.0.0 <16` (계약 테스트는 15.2.0 타입 기준) |
| `google_mobile_ads` (Flutter) | 9.3.0 | `^9.3.0` |
