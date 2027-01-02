# 실기기·실계정 검증 체크리스트

자동 테스트는 Mock Provider와 SDK 가짜 구현(AdMob 플러그인, AdSense 런타임, `googletag`, RevenueCat,
Firebase)으로만 실행됩니다. 아래 항목은 **사람이 실제 기기·브라우저·계정으로 확인해야** 하며, 자동 테스트 결과만으로
완료 처리하지 않습니다. 결과는 §7 기록 양식으로 남기고, 모바일 항목은 `bum test --record`로 증거 파일에도 기록합니다.

## 0. 공통 규칙

- **테스트 광고만 사용합니다.** 앱은 `testMode`(기본값 true)로 빌드합니다. AdMob은 Google 데모 ad unit(`ca-app-pub-3940256099942544/…`)이 쓰이는지, 웹은 `data-adbreak-test="on"`(AdSense)·테스트 ad unit(GPT)이 쓰이는지 먼저 확인합니다.
- 운영 광고를 클릭하거나, 운영 ID로 반복 요청하지 않습니다(무효 트래픽 위험). 자동화 도구로 광고를 누르지 않습니다.
- 실제 계정(AdMob, AdSense, Ad Manager, RevenueCat, App Store Connect, Google Play Console, Firebase)의 생성·설정·결제는 소유자가 직접 합니다. 인증정보·서비스 계정 키를 기록 양식이나 보고서에 넣지 않습니다.
- 기록에는 개인정보(이메일, 광고 ID, 기기 일련번호)를 적지 않습니다. 기기는 "Pixel 8, Android 16"처럼 모델과 OS 버전만 적습니다.

선행 조건: `pnpm verify` 통과, `bum validate`·`bum audit` 오류 0, 해당 예제 앱 또는 실제 앱의 개발 빌드.

## 1. AdMob (Capacitor, Android·iOS)

`bum test --list`의 DEV-001~DEV-012가 기준입니다. 플랫폼마다 따로 기록합니다.

| ID | 확인 | 기대 결과 |
| --- | --- | --- |
| DEV-001 | 테스트 광고만 표시 | 모든 광고에 "Test Ad" 표시. 로그에 데모 publisher id만 등장 |
| DEV-002 | 동의 전 광고 요청 없음 | UMP 디버그 지역 EEA, 새 설치: 동의 응답 전 광고 로드 로그 없음. 거부 시 광고 없음 |
| DEV-003 | 동의 양식·개인정보 옵션 | 양식 표시, 앱 내 버튼으로 다시 열림, 철회 시 개인화 중단 |
| DEV-004 | 보상형: 끝까지 봐야 보상 | 완료 → 보상 1회, 중간 종료 → 보상 없음, 회전·백그라운드 → 중복 보상 없음 |
| DEV-005 | 전면 광고가 플레이를 끊지 않음 | 게임 진행·결제·로그인 중 전면/앱 오프닝 광고 없음, 설정된 지점과 쿨다운 준수 |
| DEV-006 | 오디오·입력·상태 복원 | 광고 중 소리 정지, 종료 후 재개, 타이머·입력·화면 방향 유지 |
| DEV-007 | 오프라인·광고 없음 | 비행기 모드: 광고 UI·오류 대화상자 없음, 보상 버튼 숨김/비활성, 앱 정상 |
| DEV-008 (iOS) | ATT 순서 | UMP 다음에만 ATT, 문구는 `NSUserTrackingUsageDescription`, 거부해도 비개인화 광고 |
| DEV-009 (Android) | App ID·manifest | "missing APPLICATION_ID" 크래시 없음, 개발 빌드는 샘플 App ID |
| DEV-010 | 광고 제거 구매 | 구매/복원 즉시 강제 광고 중단, 보상형은 Preset대로 |
| DEV-012 | 동의는 첫 광고 직전에 | 새 설치: 시작 시 UMP·ATT 창 없음, 로그에 광고 SDK 시작 없음. 보상형을 누르면 동의 창(iOS는 UMP 다음 ATT) 뒤 광고, 첫 전면 광고 차례에는 광고 대신 동의 창만, 다음 기회부터 광고. 재실행 시 다시 묻지 않음([release-lessons #H](release-lessons.md)) |
| DEV-011 | 배너가 정책을 따름 | 설정한 화면에서만 테스트 배너, 조작부·안전 영역을 가리지 않음, 게임 진행·결제·로그인 시작 즉시 사라지고 끝나면 다시 표시, 광고 제거 후 사라짐 |

추가로 확인(기록 양식의 "AdMob 추가" 행): 영수증·SSV를 켠 경우 서버 콜백 수신(§5 FB-004), 노출 수익(`paid` 이벤트) 값이 Analytics에 들어가는지.

## 1b. AdMob (Flutter, `ports/flutter_admob`)

`bum test`에는 아직 들어 있지 않습니다. 아래 기록 양식에 직접 남깁니다. Capacitor와 같은 기대 결과(DEV-001~010 중 배너 제외)에 더해:

| ID | 확인 | 기대 결과 |
| --- | --- | --- |
| FLT-001 | 테스트 광고만 | `testMode: true`에서 데모 ad unit만 요청, 광고에 "Test Ad" 표시 |
| FLT-002 | 동의 전·아동·광고 제거 시 SDK 미초기화 | UMP 디버그 지역 EEA 새 설치: 동의 전 `MobileAds.initialize`·광고 로드 로그 없음. `age: 'child'`면 끝까지 없음 |
| FLT-003 | preload는 세션으로만 | 게임 진행 중 `monetization.preload('interstitial')`가 false, 로드 없음. 종료 지점에서만 로드 |
| FLT-004 | 보상 정산 | 끝까지 시청 → 보상 1회, 중간 종료 → 없음, 회전·백그라운드 → 중복 없음 |
| FLT-005 | iOS ATT 순서 | UMP 응답 뒤에만 ATT, 동의 연령 미만이면 ATT 없음, 거부해도 비개인화 광고 |
| FLT-006 | 개인정보 옵션 | `privacyOptionsRequired`일 때 앱 버튼으로 `showPrivacyOptions()` 양식이 열림, 철회 후 광고 요청 중단 |
| FLT-007 | no fill·오프라인 | 광고 UI·오류 대화상자 없음, `no_fill`은 노출로 세지 않음 |

## 2. AdSense H5 Games Ads (웹 브라우저)

| ID | 확인 | 기대 결과 |
| --- | --- | --- |
| WEB-AS-001 | 동의 전 스크립트 없음 | 개발자 도구 Network: 동의(CMP) 전 `adsbygoogle.js` 요청 없음 |
| WEB-AS-002 | 테스트 모드 | 스크립트 태그에 `data-adbreak-test="on"`, 테스트 광고 표시 |
| WEB-AS-003 | 보상형 | 끝까지 → 보상 1회(`adViewed`), 닫기 → 보상 없음(`adDismissed`) |
| WEB-AS-004 | 전면 | 레벨 사이에서만 요청, 게임 진행 중 없음. API가 거절하면(`frequencyCapped` 등) 게임이 그대로 진행 |
| WEB-AS-005 | 비개인화 | 개인화 미동의 시 `adsbygoogle.requestNonPersonalizedAds === 1` |
| WEB-AS-006 | 실제 API 형식 | 콜백 이름·`breakStatus` 값이 어댑터와 일치(어댑터는 문서 기억 기반으로 작성됨 — 차이가 있으면 이슈로 기록) |

## 3. Google Publisher Tag / Ad Manager (웹 브라우저)

| ID | 확인 | 기대 결과 |
| --- | --- | --- |
| WEB-GPT-001 | 동의 전 스크립트 없음 | 동의 전 `gpt.js` 요청 없음 |
| WEB-GPT-002 | 테스트 ad unit만 | 개발 빌드의 모든 요청 경로가 `testAdUnits` 값 |
| WEB-GPT-003 | 보상형 | `rewardedSlotReady` 후 표시, 보상 지급(`rewardedSlotGranted`) 후에만 보상, 닫기만 하면 보상 없음 |
| WEB-GPT-004 | 지원 안 되는 화면 | `defineOutOfPageSlot`이 `null`인 화면(예: 데스크톱 일부)에서 보상 버튼이 숨겨지고 오류 없음 |
| WEB-GPT-005 | 게임 수동 전면(선택) | Ad Manager에서 형식이 활성화된 경우에만. 레벨 사이에서만 표시 |
| WEB-GPT-006 | 배너 | 예약된 컨테이너에만 표시, 게임 진행 중 제거, 다시 허용되면 재표시 |
| WEB-GPT-007 | 개인정보 설정 | `setPrivacySettings`에 비개인화·아동·동의 연령 플래그가 정책대로 전달 |

### 3a. 웹 CMP 동의 (IAB TCF v2.2, `adapter-tcf`)

실제 CMP와 Google 스크립트가 있는 브라우저에서 확인하고 `bum test --record WEB-CMP-001 --platform web --result pass --by QA --device "Chrome 140"`처럼 기록합니다(0.10.0부터). 자동 테스트의 가짜 CMP는 이 항목들을 대신하지 않습니다. `bum evidence`의 동의(consent) 영역에 들어가며, 웹이 평가 대상이면 7개가 모두 pass여야 통과합니다.

| ID | 확인 | 기대 결과 |
| --- | --- | --- |
| WEB-CMP-001 | 결정 전 | EEA 지역(또는 CMP 강제 표시)에서 첫 방문 시 CMP 메시지 표시, 결정 전 광고 스크립트·광고 요청 없음 |
| WEB-CMP-002 | 모두 동의 | 동의 후 `getDiagnostics().consent`가 `obtained`, 개인화 허용(프리셋이 허용하는 경우) |
| WEB-CMP-003 | 모두 거부 | `denied`, 광고 스크립트·요청 없음, 보상 버튼 숨김 |
| WEB-CMP-004 | 일부 동의 | 목적 1·2·7·9·10과 Google(755)만 동의 → 비개인화 광고. 목적 1 거부 → 광고 없음(제한 광고 미사용) |
| WEB-CMP-005 | 철회 | 개인정보 설정에서 동의 철회 → 다음 광고부터 차단(`onChange`) |
| WEB-CMP-006 | 비EEA | `gdprApplies: false` → `not_required`, 비개인화 광고 |
| WEB-CMP-007 | 실제 TCData | 실제 CMP의 `tcData` 필드 이름·값(`eventStatus`, `purpose.consents`, `vendor.legitimateInterests` 등)이 어댑터와 일치(어댑터는 명세 기억 기반 — 차이는 이슈로 기록) |

## 4. RevenueCat (인앱 결제, 샌드박스)

| ID | 확인 | 기대 결과 |
| --- | --- | --- |
| IAP-001 | 샌드박스 계정 | iOS Sandbox 테스터 / Google Play 라이선스 테스터로만 결제 |
| IAP-002 | 광고 제거 구매 | 구매 직후 `adsRemoved: true`, 강제 광고·배너 즉시 중단 |
| IAP-003 | 복원 | 재설치 후 "구매 복원" → 광고 제거 상태 복원 |
| IAP-004 | 오프라인 | 오프라인 시작 시 마지막 권한(로컬) 유지, 결제 서버 오류로 광고가 다시 켜지지 않음 |
| IAP-005 | 환불·만료(구독인 경우) | 샌드박스 만료 후 권한 해제가 다음 동기화에 반영 |
| IAP-006 | 실시간 갱신(Phase 11) | 앱을 켠 채로 다른 기기에서 구매·샌드박스 갱신·환불 → `addCustomerInfoUpdateListener`로 재시작 없이 권한 반영 |
| IAP-007 | 만료 후 오프라인 유예(Phase 11) | 구독 만료일 직후 오프라인 → 유예(기본 3일) 동안 권한 유지, 유예가 지나면 해제. 만료일이 없는 평생 권한은 해제되지 않음 |
| IAP-008 | 복원 버튼(Phase 11) | 설정 화면에 "구매 복원"이 있고 `restorePurchases`가 호출됨(`bum audit` UM013 경고가 없어야 함) |
| IAP-009 | 계정 전환(BUM-02) | 계정 A(프리미엄) 로그아웃 → 계정 B(무료) 로그인, 온라인과 비행기 모드 모두: B에게 A의 권한이 보이지 않음. A로 다시 로그인하면 복원 |
| IAP-010 | 서버 기록(BUM-02, 백엔드가 있을 때) | 샌드박스 구매가 인증된 RevenueCat 웹훅으로 서버에 `SANDBOX`로 기록되고, 같은 웹훅을 다시 보내도 한 번만 기록됨. 백엔드가 없으면 메모와 함께 건너뜀 |
| IAP-011 | 결제 시트 표시(IAP-002와 따로 기록) | 샌드박스 테스터로 광고 제거(또는 프리미엄) 버튼을 누르면 App Store/Google Play 결제 시트가 현재 offering의 상품명과 현지 가격으로 열림. 시트를 취소하면 아무 권한도 생기지 않고 오류도 뜨지 않음. 시트가 열린 것은 IAP-002(권한 반영)의 증거가 아님 |

IAP 항목도 `bum test --record IAP-002 --platform ios --result pass --by QA`로 기록합니다(0.7.0부터 `bum test` 체크리스트에 포함). **결제 시트가 뜬 것만으로는 어떤 IAP 항목도 통과가 아닙니다.** 구매가 앱이 주는 권한을 바꿔야 합니다. `bum evidence`는 이 기록만 결제 권한 증거로 셉니다.

## 4c. 웹 결제 (RevenueCat Web Billing)

브라우저에서 사람이 확인하고 `bum test --record WEB-IAP-002 --platform web --result pass --by QA --device "Chrome 140"`처럼 기록합니다(0.9.0부터, 그 전에는 PR이나 출시 기록에 남김). 자동 테스트(가짜 `getCustomerInfo`)는 이 항목들을 대신하지 않습니다.

`@revenuecat/purchases-js`(웹 결제)나 웹 광고(AdSense·GPT 태그, `@brilliance/monetization-adapter-adsense`·`-gpt`)를 쓰는 프로젝트는(태그는 사이트의 HTML·코드 어디에 있어도 됨, 테스트·빌드 결과는 제외) `bum test`·`bum evidence`가 `web`을 자동으로 평가합니다(0.11.0부터 웹 광고도, 0.11.1부터 사이트 코드의 태그도). 다른 프로젝트는 `--platform web`을 줘야 합니다. 웹 광고만 있고 웹 결제가 없으면 WEB-IAP 항목은 평가하지 않고(entitlement는 not-run), WEB-CMP는 늘 평가합니다. `bum evidence`의 결제 권한(entitlement) 영역에 들어가며, WEB-IAP-001(결제 화면)만으로는 통과가 아니고 WEB-IAP-002(권한 반영)가 있어야 합니다. 웹 동의는 3a의 WEB-CMP-001~007이 consent 영역에 들어갑니다.

| 항목 | 확인 내용 |
| --- | --- |
| WEB-IAP-001 | RevenueCat 샌드박스(테스트 모드) 웹 결제 화면이 현재 offering의 상품명·가격으로 열리고, 취소하면 권한이 생기지 않음 |
| WEB-IAP-002 | 테스트 카드로 결제한 직후 `getEntitlements().adsRemoved`가 참이고 강제 광고(AdSense·GPT 전면)가 멈춤 |
| WEB-IAP-003 | 같은 앱 사용자 id로 모바일 앱에 로그인하면 같은 권한이 보임(교차 플랫폼) |
| WEB-IAP-004 | 다른 사용자로 `changeUser` + `setAccount` 하면 이전 사용자의 권한이 보이지 않음 |

## 4b. 스토어 출시 체크리스트 (App Store Connect · Google Play · RevenueCat)

실제 앱 6개를 출시하며 실제로 막혔던 것들입니다([release-lessons #J·#N·#S](release-lessons.md)). 스토어 콘솔 작업은 소유자가 직접 합니다. 이 SDK는 콘솔을 건드리지 않습니다.

- [ ] **IAP 심사 스크린샷.** App Store Connect의 인앱 구입 항목에 심사용 스크린샷을 올려야 "제출 준비 완료(Ready to Submit)"가 됩니다. 그 전에는 샌드박스·TestFlight에서도 상품이 나오지 않고, 스크린샷을 올린 뒤에도 약 30분이 걸립니다. 개발 빌드에서 `checkRemoveAdsOffer()`로 상품이 오는지 확인하세요.
- [ ] **판매 지역 저장.** 인앱 구입의 판매 지역(가용성)은 대화상자에서 **저장**을 눌러야 적용됩니다. 저장하지 않으면 `AVAILABILITY_NEVER_SET` 상태로 남아 상품이 나오지 않습니다.
- [ ] **첫 비소모성 IAP는 앱 버전과 함께 제출.** 첫 인앱 구입은 앱 버전 제출 화면에서 함께 선택해 제출합니다.
- [ ] **거절된 제출에는 IAP를 더할 수 없음.** 이미 거절된 제출에 새 항목을 넣으면 409로 막힙니다. 그 제출을 취소하고 새로 제출하세요.
- [ ] **RevenueCat Android 자격 증명.** Google Play 서비스 계정 권한이 RevenueCat에 반영되기까지 최대 약 36시간 걸립니다. 그동안 "need attention"으로 보여도 정상일 수 있습니다. 서비스 계정 키는 저장소나 보고서에 넣지 않습니다.
- [ ] **가격 예.** 출시한 앱들은 광고 제거(비소모성)를 **$2.99 / ₩3,300**으로 냈습니다. 가격은 소유자가 정합니다.
- [ ] **광고 제거 버튼은 항상 보이게.** 상품을 못 불러와도 숨기지 말고 "지금은 구매할 수 없어요"를 보여 주세요. 서버 스위치로 광고·결제를 켜고 끄지 마세요(5.6, 연동 가이드 §6 "심사 위험").
- [ ] **심사 녹화(2.1 정보 요청 대비).** 실기기로 앱 시작부터 로그인, 계정 삭제, UGC 신고·차단, 유료 기능(광고 제거 구매·복원)까지 녹화해 둡니다(#K).
- [ ] **빌드 환경 변수.** 출시 빌드 번들에 운영용 값이 실제로 들어갔는지 출시 스크립트에서 grep으로 확인합니다. 값 자체는 출력하지 마세요(#P).
- [ ] **운영 메모.** 심사 대기 중인 제출에는 답장 버튼이 없습니다. 큰 AAB는 브라우저 업로드 한도를 넘을 수 있으니 다른 업로드 경로를 준비하세요(#S).

## 5. Firebase

| ID | 확인 | 기대 결과 |
| --- | --- | --- |
| FB-001 | Remote Config 템플릿 | `bum remote-config`로 만든 템플릿을 소유자가 게시. 앱이 값을 받고 `config_applied` 이벤트 |
| FB-002 | 안전 하한선 | 콘솔에서 쿨다운 0·하루 한도 999 등 위험 값 설정 → SDK가 안전 하한선을 지킴(검증에 실패한 값은 거부하고 마지막 유효 설정 유지, 정책 우회 불가) |
| FB-003 | 킬 스위치 | `monetization_kill_switch = true` 게시 → 다음 가져오기에서 모든 광고(배너 포함) 즉시 중단 |
| FB-004 | SSV(서버 보상 검증) | `examples/firebase-functions` 배포 후 테스트 광고 시청 → 서명 검증된 콜백 1회, 위조·재전송 콜백 거부 |
| FB-005 | Analytics | 광고 이벤트에 개인정보 없음(사용자 ID·이메일·광고 ID 미포함), 이벤트 이름·파라미터가 문서와 일치 |

## 5b. AI 사용량 등급 (`ai` 설정을 켠 앱만, Phase 11)

| ID | 확인 | 기대 결과 |
| --- | --- | --- |
| AI-001 | 데이터 공유 동의 | 동의 전에는 AI 요청이 `AI_CONSENT_REQUIRED`로 막히고, 동의 화면에 데이터를 받는 AI 제공자가 적혀 있음(App Store 5.1.2(i)) |
| AI-002 | 무료 쿼터 | 하루·월 쿼터 소진 시 요청 차단, 다음 날(설정한 기준 시각) 초기화. 기기 시계를 되돌려도 쿼터가 되살아나지 않음 |
| AI-003 | 보상형 충전 | 무료 등급에서만 제안, 테스트 광고 완주 후 SSV 검증이 끝나야 1회 지급, 하루 상한 이후 버튼 숨김. 유료 등급·아동·게임 진행 중에는 제안 없음 |
| AI-004 | 구독 등급 | `ai_plus` 등 권한 구매 직후 등급·쿼터 변경, 만료(유예 후) 시 무료 등급으로 복귀 |
| AI-005 | 구매 크레딧 | 크레딧 구매 후 재설치·복원해도 잔액 유지는 **서버 원장이 있을 때만** 가능(SDK는 기기 저장소만 사용) — 앱 설계 확인 |
| AI-006 | 서버 한도 | AI 백엔드가 클라이언트와 별도로 사용자별 한도를 집행(클라이언트 계량 우회 시에도 비용 상한 유지) |

## 5c. 연령 신호 (Phase 11)

| ID | 확인 | 기대 결과 |
| --- | --- | --- |
| AGE-001 | Declared Age Range (iOS 26.2+) | 응답 범위를 `ageSignalFromRange`에 넘겨 아동 범위면 `setAge('child')` → 서드파티 광고·보상형 충전 없음 |
| AGE-002 | Play Age Signals | 같은 확인을 Android에서. 신호가 없으면 `unknown`(보호적으로 처리) |

## 6. 완료 기준

- 출시하려는 플랫폼·공급자 항목이 모두 `pass`이고 기록이 남아 있어야 합니다. `fail`이 하나라도 있으면 수정 후 그 항목을 다시 확인합니다.
- 확인하지 않은 공급자는 README와 `docs/implementation-plan.md`에서 🟡로 둡니다.
- 모바일: `bum test --platform android` / `--platform ios`가 종료 코드 0이어야 합니다(증거가 없으면 3).

## 7. 기록 양식

복사해서 `reports/verification/<날짜>-<플랫폼>.md`에 채웁니다. 모바일 항목은 같은 결과를 아래 명령으로도 기록합니다.

```bash
bum test --record DEV-004 --platform android --result pass --by QA --device "Pixel 8, Android 16" --notes "close early → no reward"
```

```markdown
# 검증 기록 — <앱 이름> <앱 버전> / SDK <@brilliance/monetization 버전>

- 날짜: YYYY-MM-DD
- 확인자: <이니셜>
- 빌드: <development | release candidate>, testMode = <true>
- 기기·브라우저: <모델, OS 버전 | 브라우저 이름·버전>
- 공급자 계정: <AdMob | AdSense | Ad Manager | RevenueCat | Firebase> (계정 이름·키는 적지 않음)

| ID | 결과 (pass/fail/skip) | 관찰 내용 | 증거 (스크린샷·로그 파일 이름) |
| --- | --- | --- | --- |
| DEV-001 | | | |
| DEV-002 | | | |
| … | | | |

## 실패·이슈
- <ID>: <재현 절차> → <이슈 링크>

## 확인하지 않은 항목과 이유
- <ID>: <이유>
```
