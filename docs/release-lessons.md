# 실제 출시에서 얻은 교훈

2026-12-22 한 세션에서 6개 게임(Tilblo, Aeroblio, Puzzlory, Mazeblio, Dotblio, Brickory)의 App Store 심사 수정 요청과 TestFlight 버그를 처리했습니다. 심사 요청은 Tilblo의 2.1 정보 요청과 Mazeblio·Puzzlory·Brickory의 5.6 거절입니다. 이 문서는 그 경험을 이 SDK에 반영한 기록입니다.

- 아래 표의 #는 SDK 코드·문서에 남긴 근거 표시입니다. 예: `release-lessons #H`.
- 참고 PR은 각 앱 레포(brilliance3/gravity_tetris, sky_war, marblemaze, slide_puzzle_upgrade, tiny_brick_pals)의 PR 번호입니다.
- 키·토큰·plist 값 같은 비밀 값은 적지 않습니다.

## 출처: 실제로 겪은 문제

| # | 증상 | 원인 | 고친 곳 |
| --- | --- | --- | --- |
| A | iOS에서 공개하기를 눌러도 로그인 창이 안 뜨고 나 탭이 "불러오는 중"에 멈춤 | Capacitor 앱에서 `getAuth()`가 웹 팝업 리졸버 iframe을 붙여 `authStateReady()`가 끝나지 않음 | gravity_tetris #52: 네이티브는 `initializeAuth(app, {persistence: indexedDBLocalPersistence})` |
| B | iOS Google 로그인이 "Google Sign-In SDK is not included"로 실패 | `@capacitor-firebase/authentication` SPM의 Google trait 누락, `REVERSED_CLIENT_ID` URL 스킴 누락. trait 추가 후에도 DerivedData 캐시 때문에 한동안 같은 오류 | gravity_tetris #53 |
| C | 시스템 로그인 확인창에 앱 이름이 'App' | Info.plist `CFBundleName`이 `$(PRODUCT_NAME)` | gravity_tetris #53 |
| D | 뒤로 가기·설정 버튼이 시계에 가려 누를 수 없음 | iOS WebView `contentInset: 'never'`인데 상단 safe-area 여백이 없음 | gravity_tetris #54 |
| E | 게스트로 놀다가 예전 Apple 계정으로 로그인하면 실패 | 익명 연결 → `auth/credential-already-in-use` → Apple ID 토큰 nonce는 한 번만 유효해 같은 자격증명 재사용이 거부됨, `credentialFromError`는 Apple에서 null | sky_war `src/online/enterAccount.ts`, gravity_tetris #55 |
| F | 위 실패가 "인터넷 연결을 확인해 주세요"로 보여 원인이 숨겨짐 | 모든 Auth 오류를 'unavailable'로 바꿈 | gravity_tetris #55 |
| G | 구매·광고가 영원히 멈춤 | Capacitor 플러그인 프록시를 async 함수에서 그대로 return → `then`이 있는 객체로 취급돼 await가 끝나지 않음 | marblemaze #47 `plainPurchases()` |
| H | 앱을 켜자마자 광고 동의 창(UMP+ATT)이 떠서 소유자가 싫어함 | 시작 시 동의 요청 | gravity_tetris #52, sky_war: 첫 광고 직전에 요청 |
| I | App Review 5.6 / 2.1 위험 | 서버 스위치(Remote Config, `adsEnabled`)로 기능을 숨기거나, 스토어 상품이 없어서 "광고 제거"가 안 보임 | slide_puzzle_upgrade #24, marblemaze #46 |
| J | 새 IAP가 샌드박스에 안 나옴 / 제출 실패 | 심사 스크린샷이 있어야 READY_TO_SUBMIT, 그 뒤 약 30분. 판매 지역을 저장하지 않으면 `AVAILABILITY_NEVER_SET`. 첫 비소모성 IAP는 앱 버전과 같이 제출해야 하고, 거절된 제출에는 항목을 추가할 수 없음(409) → 취소 후 새 제출 | App Store Connect 작업 |
| K | App Review 2.1 정보 요청: 실기기 녹화 필요 | 앱 시작부터 로그인·계정 삭제, UGC 신고·차단, 유료 기능을 보여야 함 | Tilblo 심사 대응 |
| L | 시뮬레이터에서 서버 목록이 "로그인이 필요해요" | App Check(App Attest)는 시뮬레이터에서 안 됨. 버그 아님 | - |
| M | Google 로그인 화면에 앱 이름 대신 프로젝트 번호 | Google Cloud OAuth 브랜딩 미설정 | 콘솔 설정 |
| N | RevenueCat Android 자격 증명 "need attention" | Google 권한 전파에 최대 약 36시간 | - |
| O | Mazeblio·Puzzlory·Brickory가 App Review 5.6으로 거절 | Remote Config·Firestore 플래그·빌드 플래그로 기능(프리미엄, 광고, 클라우드, 구매)을 끄거나, 심사 빌드에 스토어 설명의 기능이 빠져 있음 | marblemaze #46, slide_puzzle_upgrade #24, tiny_brick_pals #22 |
| P | 빌드마다 기능이 달라짐 | 빌드 환경 변수를 빠뜨리면 오프라인판·테스트 광고판이 올라감 | 출시 스크립트에서 번들 안의 값을 grep으로 확인 |
| Q | App Privacy 답변과 실제 수집 데이터 불일치 | 클라우드·로그인·UGC를 켜면 이름·이메일·사용자 ID·사용자 콘텐츠 수집이 생김. PrivacyInfo.xcprivacy도 맞춰야 함 | Brickory |
| R | 운영 환경 설정 함정 | Vertex AI API 이름, Storage 규칙의 Firestore 읽기 제한, Play Integrity 연결 권한, Android Firebase 앱의 SHA 등록 | Brickory |
| S | 심사 대기 중 제출에는 답장 버튼이 없음 / 큰 AAB는 브라우저 업로드 한도 초과 | - | 운영 메모 |

A–F, K–M, R은 로그인·Firebase·UI 문제라 이 SDK의 범위(광고·결제·동의)가 아닙니다. 기록만 남깁니다.

## 이 레포에 반영한 것

| 항목 | 출처 | 반영 |
| --- | --- | --- |
| 동의 시점: 첫 광고 직전 | #H, gravity_tetris #52 | core `consentTiming` 기본값 `'first_ad'`, `ConsentAdapter.promptsUser`, `isConsentPending()`, `requestConsent()`. 시작 시 묻기는 `consentTiming: 'app_start'`. 실기기 확인 항목 DEV-012 |
| Capacitor 플러그인 프록시 함정 | #G, marblemaze #47 | 어댑터는 이미 안전(플러그인을 돌려주지 않음). `then`을 가진 가짜 플러그인 회귀 테스트(`tests/integration/capacitor-proxy.test.ts`), provider-guide 작성 규칙 9 |
| 광고 제거 상품 진단, 서버 스위치 심사 위험 | #I, #J, #N, #O; marblemaze #46, slide_puzzle_upgrade #24, tiny_brick_pals #22 | `adapter-revenuecat` `checkRemoveAdsOffer()`(개발용, reject 안 함, 상품 없으면 원인 `hints`). 연동 가이드 §6 "심사 위험", store-policies 2.1·5.6 행 |
| 전면·보상형 빈도 기본값 | 소유자 결정(6개 앱 출시) | `casual-game` Preset에 이미 있음(결과 화면 뒤, 3판 + 10분, 쿨다운 10분, 보상형은 사용자 선택). 근거만 advertising-policy §3에 기록 |
| 스토어 출시 체크리스트 | #J, #K, #N, #P, #S | verification-checklist §4b. 가격 예 $2.99 / ₩3,300 |
| README 상태 | 소유자 확인 | gravity_tetris·marblemaze가 이 SDK v0.5.0을 씀(각 레포 package.json). 실제 광고·RevenueCat 결제 시트 표시만 반영하고, 어댑터 권한 반영과 체크리스트 항목은 미검증으로 둠 |
