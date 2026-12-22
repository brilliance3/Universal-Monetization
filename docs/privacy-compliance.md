# 개인정보·규제 준수

> 이 문서는 SDK가 **기술적으로 강제하는 것**과 **앱 운영자가 직접 해야 하는 것**을 구분합니다. 법률 자문이 아닙니다.

## SDK가 강제하는 것 (Phase 1, 자동 테스트로 검증)

| 요구 | 구현 |
| --- | --- |
| 동의 전 서드파티 광고 요청 금지 | `consentRequired`이면 `canRequestAds`가 true가 될 때까지 `CONSENT_REQUIRED`. 공급자 SDK 초기화도 지연 |
| 개인화 광고는 동의 시에만 | `requestOptions.personalized` = `personalizedAdsDefault` ∧ `consent.personalizedAdsAllowed` ∧ 연령 제한 없음 ∧ ATT 거부/제한 아님 |
| 연령 미확인 사용자 | `unknownAgeMode: "restricted"`(기본) → 비개인화 요청 |
| 아동 (COPPA, Families) | 아동 대상 앱 또는 `setAge('child')`면 서드파티 광고 차단. `childDirectedAdsEnabled`는 항상 false로 강제. `audience: "mixed"`이고 연령 미확인이면 `childDirectedTreatment: true` |
| 동의 연령 미만 (GDPR) | `setAge('under_age_of_consent')` → `underAgeOfConsent: true`, 비개인화 |
| ATT는 동의와 별개 | `ConsentState.attStatus`를 별도 필드로 보관. ATT `denied`/`restricted`면 광고 자체는 허용하되 비개인화 요청 |
| 텔레메트리에 개인정보 없음 | 이벤트 스키마 `additionalProperties: false`, 사용자 ID·광고 ID·IP 필드 없음. 계약 테스트로 검증 |
| 디버그 로그에 개인정보 없음 | SDK는 console 로그를 남기지 않습니다. `getDiagnostics()`도 식별자를 포함하지 않음 |
| 비밀정보 | 클라이언트 설정은 공개 ID(앱 ID, ad unit ID)만. `bum audit` UM003이 비밀정보 검사 |
| Firebase Analytics 전달 (Phase 3) | `createAnalyticsForwarder`는 열거형 값(`ad_format`, `app_context`, `decision_code` 등)만 보내고 `^[A-Za-z0-9_:.-]{1,100}$`에 맞지 않는 값은 버립니다. 앱 ID·세션 ID는 보내지 않습니다. `allowed()`(앱의 분석 동의)가 false면 아무것도 보내지 않습니다 |
| SSV 연결 값 (Phase 3) | `custom_data`에는 무작위 `verificationRef`만 넣습니다. `user_id`는 앱이 넘긴 값이므로 가명 계정 ID를 쓰세요. Functions 예제는 결과 코드만 로그에 남깁니다 |

## 앱 운영자가 해야 하는 것

- **동의 수집 UI** — Phase 1에는 UMP/ATT Adapter가 없습니다. 동의 결과를 `setConsent()`로 전달해야 합니다. 예제의 `ConsentPrompt`는 데모용이며 법적 동의 화면이 아닙니다.
- **대상 연령 선언** — `privacy.audience`와 스토어(Google Play 대상 연령, App Store 연령 등급) 선언을 일치시키세요.
- **연령 신호** — 연령 확인 방식(자기 신고, 계정 정보)은 앱의 몫입니다. SDK는 받은 신호만 적용합니다.
- **개인정보처리방침·스토어 데이터 안전 섹션** — 광고 SDK가 수집하는 데이터(광고 ID 등)를 신고하세요. Universal Monetization 자체는 원격으로 데이터를 보내지 않습니다.
- **app-ads.txt** — AdMob 사용 시 개발자 웹사이트에 게시(Phase 2). 웹(AdSense)은 `ads.txt`.
- **웹 동의(CMP)** — AdSense·GPT Adapter는 동의를 수집하지 않습니다. 유럽 등에서는 Google 인증 CMP(TCF v2.2)를 페이지에 두고 `@brilliance/monetization-adapter-tcf`로 결과를 SDK에 연결하세요(Phase 9: 목적 1 동의 + 목적 2·7·9·10 + Google vendor 755가 없으면 광고 없음, 개인화는 목적 3·4 동의 필요, CMP 오류는 `unknown`, 이후 결정·철회는 `onChange` → `setConsent()`). CMP 메시지 구성(문구·거부 버튼·대상 지역)은 운영자 몫입니다. Adapter는 가짜 CMP로만 검증했습니다. Adapter는 동의 후에만 `adsbygoogle.js`를 로드하고, 개인화 불가 시 비개인화 요청을 설정합니다(Phase 6, 실제 스크립트 미검증).
- **지역별 규정** — GDPR/ePrivacy, 영국, 미국 주법(CCPA/CPRA 등), 한국 개인정보보호법. UMP 메시지 설정은 AdMob 콘솔에서 운영자가 해야 합니다.

## 검증 상태

| 항목 | 상태 |
| --- | --- |
| 정책 엔진의 동의·아동 차단 로직 | ✅ 단위·통합 테스트 |
| 동의 전 네트워크 요청 0건 | 🟡 Mock 기준 검증(Playwright가 외부 요청 없음을 확인). AdMob Adapter는 `canRequestAds` 전 SDK 초기화·광고 요청 호출 0회를 가짜 플러그인으로 확인. 실제 SDK의 네트워크 동작은 실기기 프록시 검증 필요(`bum test` DEV-002) |
| UMP / ATT 연동 | 🟡 구현(Capacitor, `createAdMobConsentAdapter`): UMP 폼 → iOS ATT(미결정·광고 가능·동의 연령 이상일 때만), 개인정보 옵션 폼 재진입. 기본은 첫 광고 직전에 묻고, 그 전에는 SDK 초기화·광고 요청 없음(`consentTiming`, [release-lessons #H](release-lessons.md)). SDK 자체는 실기기 미검증(DEV-012) |
| Analytics 이벤트에 개인정보 없음 | ✅ 단위·통합 테스트(허용 값 외 폐기, 식별자 미전송). 실제 Firebase 프로젝트에서는 미검증 |
| 웹 광고(AdSense) 동의 전 스크립트 미로드·아동 요청 거부 | 🟡 가짜 런타임 단위 테스트. 실제 Google 스크립트 미검증 |
| 자체 홍보의 아동 제한(childSafe 항목만) | ✅ 단위 테스트(`useCrossPromotion`) |
| 스토어 심사 통과 | ⬜ 해당 없음(실제 앱 아님) |
