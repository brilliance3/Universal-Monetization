# 통합 가이드

기존 게임·앱에 Universal Monetization을 붙이는 절차입니다. Claude Code를 쓰는 경우 `skills/universal-monetization/SKILL.md`가 같은 절차를 따릅니다.

> **현재 범위:** Capacitor 앱은 AdMob + UMP/ATT Adapter(`@brilliance/monetization-adapter-admob`, 테스트 광고 전용, 실기기 미검증)를 쓸 수 있습니다. 그 외 플랫폼은 Mock Provider로 정책 흐름을 완성해 두고 Adapter가 나오면 `provider`만 바꿉니다. Firebase Remote Config·Analytics(`@brilliance/monetization-adapter-firebase`)와 AdMob SSV 서버 검증(`@brilliance/monetization-ssv`, `examples/firebase-functions`)은 Phase 3에서 추가됐고, 실제 Firebase 프로젝트에서는 검증하지 않았습니다. 인앱결제 Adapter는 아직 없습니다.
>
> 자동 적용: 깨끗한 git 트리에서 `bum integrate`로 diff를 확인하고 `bum integrate --apply`로 적용합니다. 기존 직접 광고 호출은 `bum migrate`가 교체 계획을 만들고, `bum migrate --apply`가 각 지점에 TODO 주석을 남깁니다(호출 코드는 직접 바꿔야 하며, 바꾸기 전까지 `bum audit` UM001은 남습니다).

## 0. 사전 확인

```bash
bum detect --root .           # platforms, frameworks, firebase, adSdks, iapSdks, consentSdks, 추천 preset
bum audit  --root .           # 기존 코드의 직접 광고 호출(UM001), 비밀정보(UM003) 등
```

- 이미 광고 SDK를 직접 호출하고 있다면(UM001) 그 호출을 Provider Adapter 뒤로 옮기는 것이 첫 작업입니다.
- `audit` 종료 코드 1이면 정책 위반이 있습니다. 통합 전에 해결하세요.

## 1. 서비스 유형과 대상 연령 결정

| 질문 | 설정 |
| --- | --- |
| 아동 대상 앱인가? (스토어 Families/Kids 정책 포함) | `child-safe` Preset. 서드파티 광고 전부 차단 |
| 아동이 포함될 수 있는 일반 앱인가? | `privacy.audience: "mixed"` + 앱이 `setAge('child' / 'under_age_of_consent')`를 전달 |
| 실시간 대전/협동 게임인가? | `multiplayer-game` |
| 서버 비용이 큰 AI 서비스인가? | `ai-service` — 보상은 `requiresServerVerification: true` |

`privacy.audience`는 개발자가 명시해야 하며 SDK가 추측하지 않습니다.

## 2. 설정 파일

```bash
bum init --preset <id>
bum validate
```

자주 바꾸는 값:

```json
{
  "preset": "casual-game",
  "placements": { "rewarded": ["game_completed", "game_failed", "level_completed", "home"] },
  "frequency": { "maxRewardedPerDay": 10 }
}
```

빈도 값은 안전 범위로 clamp됩니다(예: 전면 광고 쿨다운 최소 120초, 하루 최대 12회, 세션 최대 4회, 보상형 하루 최대 30회). `bum validate`가 warning으로 알려 줍니다.

## 3. 앱 상태 매핑

광고 위치를 코드에 흩뿌리지 말고 **앱 상태**만 알려 주세요. 광고를 낼지는 정책이 결정합니다.

| 앱 상황 | context |
| --- | --- |
| 실제 플레이 중 | `gameplay` (모든 광고 차단) |
| 일시정지 | `game_paused` (강제 광고 차단) |
| 판 종료 / 실패 / 레벨 완료 | `game_completed` / `game_failed` / `level_completed` |
| 실시간 매치 중 | `multiplayer_active` (모든 광고 차단) |
| 결제 진행 / 로그인 | `payment_active` / `authentication` (모든 광고 차단) |
| 화면 공유·미러링 | `screen_mirroring` (모든 광고 차단) |
| 홈·메뉴 | `home` |
| 콘텐츠 열람 / 완료 | `content_browsing` / `content_completed` |
| 앱이 백그라운드로 감 | `background` — 앱이 직접 전달(웹 `visibilitychange`, Capacitor `appStateChange`). Core는 온라인/오프라인만 자동 감지 |

전체 목록은 `APP_CONTEXTS`(config-schema)와 `schemas/monetization.schema.json`을 보세요. 알 수 없는 문자열은 `unknown`으로 정규화되며 강제 광고가 차단됩니다.

세션이 하나 끝날 때마다 `recordSessionCompleted()`를 호출하세요(신규 사용자 보호).

## 4. 동의·연령·권한

```ts
monetization.setConsent(consentState);   // Capacitor: createAdMobConsentAdapter(UMP/ATT)를 consent 옵션으로 넘기면 자동
monetization.setAge('adult');            // 'unknown' | 'child' | 'under_age_of_consent' | 'adult'
await monetization.setEntitlements({ adsRemoved: true, source: 'store' }); // 광고 제거 구매
```

### 동의를 묻는 시점 (기본: 첫 광고 직전)

UMP 양식과 iOS ATT처럼 사용자에게 창을 띄우는 동의 어댑터(`promptsUser: true`, `createAdMobConsentAdapter`)는 **앱 시작이 아니라 첫 광고를 보여 주기 직전에** 묻습니다(`consentTiming: 'first_ad'`, 기본값). 근거: 실제 앱 6개 출시에서 소유자가 시작 시 동의 창을 원하지 않았음([release-lessons #H](release-lessons.md), gravity_tetris #52).

- 묻기 전에는 광고 SDK를 시작하지 않고, 광고를 요청하지 않으며, 미리 로드(`preload`)도 하지 않습니다.
- `check()`는 "사용자가 동의하면 허용될지"로 답합니다. 그래서 보상형 버튼 같은 광고 진입점을 그대로 보여 줄 수 있습니다. `isConsentPending()`으로 대기 중인지 알 수 있습니다.
- 사용자가 고른 보상형 광고를 누르면 동의 창이 먼저 뜨고, 이어서 광고를 보여 줍니다.
- 사용자가 고르지 않은 광고(전면, 앱 오프닝)가 나올 차례면 **이번에는 광고 대신 동의 창만** 띄웁니다. 결과는 `blocked`, `CONSENT_REQUIRED`입니다. 광고는 다음 기회부터 나옵니다.
- 배너를 요청하면 동의 창을 띄운 뒤 배너를 놓습니다.
- 게임 진행 중, 아동, 광고 제거 구매자처럼 어차피 광고가 나갈 수 없는 경우에는 동의 창도 띄우지 않습니다.
- 한 번 동의 창을 보여 주면 기기에 기록합니다. 다음 실행부터는 시작할 때 조용히 동의 상태를 갱신합니다(UMP가 필요하다고 판단할 때만 양식이 다시 뜹니다).
- 앱의 자체 안내 화면에서 바로 물으려면 `await monetization.requestConsent()`를 호출하세요. 시작할 때 묻던 예전 방식은 `consentTiming: 'app_start'`입니다.
- 웹 CMP 어댑터(`adapter-tcf`)처럼 저장된 선택만 읽는 어댑터는 시작할 때 읽습니다.

- 광고 제거 구매자는 강제 광고를 보지 않습니다. 보상형은 `entitlements.keepRewardedForPremium`(대부분의 Preset에서 true)에 따라 선택적으로 유지됩니다.
- 권한은 로컬에 캐시되어 오프라인에서도 프리미엄 사용자가 광고를 보지 않습니다.
- `EntitlementSource`를 넘기면 `initialize()`와 `restorePurchases()`가 그것을 사용합니다.

### 계정 전환 (BUM-02, 0.7.0)

로그인 계정이 있는 앱은 권한을 계정에 묶으세요. 그렇지 않으면 캐시된 권한이 기기 단위라, 오프라인에서 계정 A의 프리미엄이 계정 B에게 보일 수 있습니다.

```ts
await Purchases.logIn({ appUserID: userId });  // RevenueCat을 먼저 새 계정으로
await monetization.setAccount(userId);         // 로그인할 때마다. 로그아웃하면 setAccount(null). 이메일이 아닌 불투명한 id나 해시
```

- 다른 계정의 캐시 권한은 온라인·오프라인 모두 즉시 적용되지 않고, 이어서 권한 출처(RevenueCat)에 다시 묻습니다. 같은 계정의 캐시는 유지됩니다(`initialize()` 전에 불러도 됨).
- 전환 전에 시작된 조회·복원의 응답은 버립니다. 전환 뒤 출처가 새 계정에 대해 답하기 전까지는 계정을 알 수 없는 푸시 업데이트도 무시합니다. 그 뒤 도착하는 푸시는 현재 계정 것으로 봅니다. 그래서 RevenueCat 로그인을 `setAccount`보다 먼저 하세요.
- `setAccount`를 한 번도 부르지 않는 앱은 예전처럼 기기 단위 권한입니다. 처음 `setAccount`를 부를 때 계정 표시가 없는 예전 캐시는 버리고 다시 확인합니다(오프라인이면 다음 온라인까지 무료 상태).
- 결제 시트가 뜬 것은 권한 반영의 증거가 아닙니다. 실기기 확인은 `bum test`의 IAP-001~011입니다. 결제 시트 표시(IAP-011)와 권한 반영(IAP-002)은 따로 기록합니다.
### 웹 결제 권한 (RevenueCat Web Billing)

iOS·Android·웹에서 같은 RevenueCat 앱 사용자 id와 같은 entitlement id를 쓰면 `adsRemoved`가 플랫폼마다 같게 나옵니다.

```ts
import { Purchases } from '@revenuecat/purchases-js';
import { createRevenueCatWebEntitlementSource } from '@brilliance/monetization-adapter-revenuecat';

const purchases = Purchases.configure({ apiKey: WEB_PUBLIC_API_KEY, appUserId: userId }); // 공개 웹 API 키만. 비밀 키 금지
const monetization = createMonetization({
  // ...
  entitlementSource: createRevenueCatWebEntitlementSource({ purchases, removeAdsEntitlements: 'no_ads' }),
});
// 계정이 바뀌면: await purchases.changeUser(newId); await monetization.setAccount(newId);
```

- 웹 구매는 기기가 아니라 앱 사용자 id에 묶입니다. 그래서 `restorePurchases()`는 RevenueCat에서 고객 정보를 다시 읽습니다.
- Web SDK에는 변경 알림이 없습니다. 시작할 때와 복원할 때만 다시 읽습니다.
- 웹 결제는 [검증 체크리스트](verification-checklist.md) 4c(WEB-IAP-001~004)를 브라우저에서 확인하고 `bum test --record <id> --platform web`으로 기록합니다(0.9.0부터). 웹 동의는 3a(WEB-CMP-001~007)를 실제 CMP로 확인해 같은 방법으로 기록합니다(0.10.0부터). `@revenuecat/purchases-js`나 웹 광고(AdSense·GPT 태그를 사이트 HTML·코드에서 읽거나 Brilliance 웹 광고 어댑터를 씀)가 있으면 `bum test`·`bum evidence`가 웹을 자동으로 평가합니다. 웹 광고만 쓰는 사이트는 WEB-CMP만 평가하고 WEB-IAP는 빼며, 웹 결제도 웹 광고도 없는데 `--platform web`을 주면 웹 항목을 모두 평가합니다.

- 서버가 있으면 RevenueCat 웹훅을 `@brilliance/monetization-ssv`의 `handleRevenueCatWebhook`으로 받으세요(Authorization 헤더 확인, 같은 이벤트는 한 번만 기록, `SANDBOX`는 수익이 아님). Dart·C# 포트에는 아직 없습니다.

## 5. 광고 호출

- 보상형: 버튼은 `check('rewarded').allowed`일 때만 보이세요. 보상은 `onReward`에서만 지급합니다.
- 배너: `showBanner({ placement })` / `hideBanner()` (React: `useBanner()`). 앱이 원하는 동안 SDK가 정책을 계속 다시 확인해, 게임 진행·결제·인증·멀티플레이·동의 철회·광고 제거 구매·킬 스위치 시 **스스로 내리고**, 다시 허용되면 다시 띄웁니다. 기본 Preset은 배너가 꺼져 있습니다(`formats.banner`, `placements.banner` 설정 필요). 버튼과 겹치지 않도록 배너 영역을 레이아웃에서 비워 두세요(`useBanner().visible`).
- 전면형: 자연스러운 중단 지점에서 `showInterstitial()`을 호출하고 결과와 무관하게 다음 화면으로 진행하세요. 차단되어도 앱 흐름이 멈추지 않아야 합니다.
- 서버 비용이 있는 보상: `reward.requiresServerVerification: true` → 서버 검증 후 `confirmRewardVerification(txId, true)`. AdMob은 `createAdMobProvider({ ..., ssv: {} })`로 `verificationRef`를 `custom_data`에 실어 보내고, `showRewarded()` 결과의 `verificationRef`로 서버 판정(`examples/firebase-functions`의 `rewardVerdict`)을 조회합니다.
- Remote Config 템플릿: `bum remote-config` → `remoteconfig.template.json`(게시하지 않음. 콘솔에서 검토 후 게시하세요. `firebase deploy --only remoteconfig`는 템플릿 전체를 교체합니다).
- 경쟁 결과에 영향을 주는 보상(`affectsCompetitiveOutcome`)은 SDK가 거부합니다.
- 자체 홍보: 카탈로그(`schemas/house-ad-catalog.schema.json`)를 `useCrossPromotion({ catalog })`에 넘기세요. 정책(`house_ad`)·프리미엄·아동 제한·하루 노출 상한이 적용됩니다.
- 웹 게임: `createAdSenseH5Provider({ client })`(테스트 모드 기본). `adBreak()`를 앱 코드에서 직접 부르지 마세요(UM001).
- 인앱결제: RevenueCat을 쓰면 `entitlementSource: createRevenueCatEntitlementSource({ plugin: Purchases, removeAdsEntitlements: 'no_ads' })`. 구매 직후에는 `setEntitlements(entitlementsFromCustomerInfo(customerInfo, …))`.
- React Native·다른 언어: `docs/cross-platform.md`.

## 5b. AI 사용량 등급 (AI 앱, 선택)

`monetization.config.json`에 `ai` 섹션을 두면(ai-service Preset에 기본값 있음) `monetization.ai`로 등급·쿼터를 관리합니다.

```ts
await monetization.ai.setDataSharingConsent(true);   // AI 제공자에게 데이터를 보내기 전에 사용자 동의(App Store 5.1.2(i))
const d = monetization.ai.check();                   // { allowed, code, tier, totalRemaining, offers, dailyResetAt }
if (d.allowed) { /* AI 호출 */ await monetization.ai.record(1); }
else if (d.offers.includes('rewarded_top_up')) await monetization.ai.showRewardedTopUp({ placement: 'ai_top_up' });
else if (d.offers.includes('upgrade')) { /* 구독 화면 */ }
```

- 등급은 보유 권한(`entitlements.products`)으로 정해집니다. 구독 만료는 유예(기본 3일) 뒤에 반영됩니다.
- 보상형 충전은 무료 등급에서만, 정책이 보상형 광고를 허용할 때만 제안되며(아동·게임 진행 중이면 제안 없음) 서버 검증(`confirmRewardVerification`) 뒤에 지급됩니다.
- 구매 크레딧: `grantPurchase(storeTransactionId, units)`. 같은 거래 ID는 한 번만 지급됩니다.
- 하루 경계는 `aiDayOffsetMinutes`(예: 한국 540)로 고정하고 서버와 같은 값을 씁니다.

**서버에서도 한도를 집행하세요.** 클라이언트 계량은 사용자 경험용이라 우회할 수 있습니다. usage-engine은 외부 의존성이 없는 순수 함수라 서버(Cloud Functions 등)에서 그대로 쓸 수 있습니다.

```ts
import { consumeAiUsage, emptyAiUsageState, evaluateAiUsage, grantAiUnits, resolveAiTier } from '@brilliance/monetization-usage-engine';

async function handleAiRequest(userId: string, products: string[], units: number) {
  const t = { now: Date.now(), dayOffsetMinutes: 540 };
  const state = (await db.load(userId)) ?? emptyAiUsageState(t);
  const decision = evaluateAiUsage({ ai, state, products, units, ...t });   // products: 서버가 확인한 권한(RevenueCat 웹훅 등)
  if (!decision.allowed) return { status: 429, code: decision.code };
  // …AI 제공자 호출, 성공한 뒤에만 기록
  await db.save(userId, consumeAiUsage(state, resolveAiTier(ai, products), units, t));
}
// SSV 콜백이 검증한 보상: grantAiUnits(state, ai, { kind: 'rewarded_top_up', ref: transactionId }, t)
```

- 서버 상태를 클라이언트에 반영하려면 `monetization.ai.replaceState(serverState)`를 씁니다.
- 구매 크레딧을 재설치·다른 기기에서도 유지하려면 서버 원장이 필요합니다. SDK는 기기 저장소만 씁니다.
- 위 패턴은 `tests/integration/ai-server.test.ts`가 그대로 실행합니다(DB 대신 Map).
- 비용 분석: `bum economics`(사용자당 AI 원가 대비 수익, `docs/revenue-management.md`).

## 6. Remote Config (선택)

`RemoteConfigSource`(`{ id, fetch(): Promise<Record<string, string|number|boolean>> }`)를 넘기면 spec §11.1 키를 해석합니다. 키 하나라도 잘못되면 그 페이로드 전체를 무시하고 캐시/로컬 설정을 씁니다(`monetization_kill_switch`는 예외적으로 항상 존중). 앱이 원격으로 바뀌면 안 되는 값은 `lockedPolicy`에 두세요.

> **심사 위험 (App Review 2.1 / 5.6)** — 서버 스위치(Remote Config, Firestore 플래그, `adsEnabled` 같은 값)나 빌드 플래그로 광고·결제 화면·광고 제거 같은 기능을 **켜고 끄지 마세요.** 근거는 실제 심사 결과입니다.
> - Mazeblio·Puzzlory·Brickory가 이런 스위치 때문에 5.6으로 거절됐습니다. 심사 빌드와 출시 후 동작이 달라질 수 있는 숨은 기능으로 보기 때문입니다.
> - 스토어 상품이 없어서 "광고 제거" 버튼이 안 보이면 2.1 정보 요청이 옵니다.
>
> 출처: [release-lessons #I·#O](release-lessons.md), marblemaze #46, slide_puzzle_upgrade #24, tiny_brick_pals #22.
>
> - 이 SDK는 Remote Config를 기본으로 연결하지 않습니다. `remoteConfig` 옵션을 넘길 때만 읽습니다(`createRemoteConfigSource`는 선택).
> - 결제 화면을 원격으로 켜고 끄는 키는 없습니다. `bum remote-config` 템플릿은 현재 설정과 같은 값만 담습니다.
> - 원격으로는 빈도·쿨다운을 더 엄격하게 하는 정도로만 쓰세요. 킬 스위치(`monetization_kill_switch`)는 장애 대응용 비상 수단입니다. 켜 둔 채 심사를 받지 마세요.
> - 광고 제거 진입점은 항상 보이게 두고, 상품을 못 불러오면 "지금은 구매할 수 없어요" 상태를 보여 주세요. 개발·내부 테스트 빌드에서 `checkRemoveAdsOffer()`(`@brilliance/monetization-adapter-revenuecat`)로 스토어가 상품을 돌려주는지 확인할 수 있습니다. 상품이 없으면 `status: 'missing'`과 확인할 원인(`hints`)을 돌려줍니다.
>
> ```ts
> if (import.meta.env.DEV) {
>   const offer = await checkRemoveAdsOffer({ plugin: Purchases, productIds: 'remove_ads' });
>   if (offer.status !== 'available') console.warn('[remove-ads]', offer.message, offer.status === 'missing' ? offer.hints : '');
> }
> ```

## 7. 검증 체크리스트

자동:
- [ ] `bum validate` → 종료 코드 0
- [ ] `bum audit` → 종료 코드 0 (또는 warning만)
- [ ] 앱 테스트에서 Mock Provider 사용, 실제 광고 요청 0건
- [ ] gameplay 동안 광고가 나오지 않는 e2e (예제의 `tests/e2e/react-game.spec.ts` 참조)

수동 (실기기 — `bum test --list`로 체크리스트 확인, `bum test --record`로 결과 기록):
- [ ] 동의 전 광고 네트워크 요청 0건 (프록시로 확인)
- [ ] 광고 종료 후 오디오·게임 루프 복구
- [ ] 보상 중복 지급 없음 (앱 강제 종료 후 재실행)
- [ ] 스토어 정책: 아동·가족 정책, 광고 표시 고지

## 8. 비활성화

```bash
bum disable --apply          # "enabled": false
```

런타임에서는 `setEnabled(false)` 또는 Remote Config `monetization_kill_switch=true`.
