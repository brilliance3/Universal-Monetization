# Provider 가이드

광고 공급자는 `MonetizationProvider` 계약(`@brilliance/monetization-config-schema`)을 구현하는 Adapter로 연결합니다. Core는 어떤 광고 SDK에도 의존하지 않습니다.

## 계약

```ts
interface MonetizationProvider {
  readonly id: string;
  initialize(config: ProviderConfig): Promise<void>;   // appId, testMode, adUnits(placement → ad unit id), requestOptions
  supports(format: AdFormat): boolean;
  isReady(format: AdFormat): Promise<boolean>;
  preload(request: AdRequest): Promise<void>;
  show(request: AdRequest): Promise<AdResult>;
  hide?(format: AdFormat): Promise<void>;              // 지속형(banner) 제거. banner를 지원하면 필수
  destroy(): Promise<void>;
}
```

`AdResult` (`schemas/provider.schema.json`):

| 필드 | 의미 |
| --- | --- |
| `status` | `completed` · `dismissed` · `failed` · `no_fill` · `blocked` · `unsupported` |
| `impressionRecorded` | **실제 노출이 기록됐을 때만 true.** 빈도 제한은 이 값으로 계산됩니다 |
| `rewardEarned` | 보상 조건 충족(SDK의 reward 콜백) |
| `revenue` | 노출 단위 수익(micros, 통화, 정밀도) — 있을 때만 |

## Adapter 작성 규칙

1. **정책 판단을 하지 않습니다.** 판단은 Core가 끝낸 상태로 `show()`가 호출됩니다. Adapter 안에서 별도 빈도 제한·재시도 루프를 만들지 마세요.
2. **`request.options`를 그대로 SDK 요청에 반영합니다.** `personalized=false` → 비개인화(NPA), `childDirectedTreatment`, `underAgeOfConsent` → 해당 태그, `testMode=true` → 테스트 ad unit/테스트 기기.
3. **testMode에서는 운영 ad unit을 절대 사용하지 않습니다.** Google 테스트 ID로 바꾸거나 요청하지 않습니다.
4. **`show()`는 결과로 끝나야 합니다.** 사용자 종료·오류 모두 `AdResult`로 resolve하세요. Core는 타임아웃(`timeouts.showMs`)과 예외를 `failed`로 처리하지만, 그것은 안전망일 뿐입니다.
5. **보상 이벤트와 닫힘 이벤트 순서**가 SDK마다 다릅니다. 두 이벤트를 모두 기다린 뒤 한 번만 resolve하세요(`rewardEarned` + 최종 상태).
6. **공개 식별자만.** 서버 키·보고서 API 자격 증명을 Adapter에 넣지 마세요.
7. **지속형 형식(`PERSISTENT_FORMATS`, 현재 `banner`)**: `show()`는 배너가 자리 잡고 첫 로드가 끝나면 `completed`로 resolve합니다(닫힘을 기다리지 않음). 로드 실패 시 배너 뷰를 스스로 제거하고 `no_fill`/`failed`를 반환합니다. `hide(format)`을 반드시 구현하세요. `hide`가 없는 Provider는 Core가 banner에 선택하지 않습니다(계약 키트가 검사). 배너의 반복 노출은 빈도 예산에 넣지 않으므로 `impressionRecorded`는 false로 둡니다.
8. 공급자 SDK 초기화는 Core가 결정합니다(동의·아동·프리미엄이면 지연). `initialize()`에서 광고를 미리 로드하지 마세요.
9. **Capacitor 플러그인 객체를 async 함수나 Promise로 그대로 돌려주지 마세요.** Capacitor 플러그인 프록시는 `then`을 포함한 모든 속성에 메서드를 돌려줍니다. 그래서 `async () => plugin`이나 `Promise.resolve(plugin)`은 플러그인을 Promise로 취급해 `await`가 영원히 끝나지 않습니다. 구매·광고가 멈추는 증상으로 나타납니다. 플러그인을 동적으로 불러온다면 필요한 메서드만 `bind`해 감싼 일반 객체를 돌려주세요. 출처: [release-lessons #G](release-lessons.md), marblemaze #47 `plainPurchases()`.

   ```ts
   // ✗ const load = async () => (await import('@revenuecat/purchases-capacitor')).Purchases;
   // ✓
   const load = async () => {
     const { Purchases } = await import('@revenuecat/purchases-capacitor');
     return { getCustomerInfo: Purchases.getCustomerInfo.bind(Purchases), restorePurchases: Purchases.restorePurchases.bind(Purchases) };
   };
   ```

   이 레포의 `adapter-admob`과 `adapter-revenuecat`은 플러그인을 인자로 받아 메서드만 호출하고 돌려주지 않습니다. `tests/integration/capacitor-proxy.test.ts`가 `then`을 가진 가짜 플러그인으로 이를 확인합니다.

## Core가 대신 해 주는 것

- 모든 호출 타임아웃, 예외 격리
- 연속 실패 3회 → 10분 중지(circuit breaker), `provider_error`/`provider_suspended` 이벤트
- `onAdStart`/`onAdEnd` 짝 맞춤, 동시 광고 방지
- 노출 기록·보상 원장·중복 보상 방지

## Mock Provider

`createMockProvider()` (`@brilliance/monetization-adapter-mock`)은 네트워크를 쓰지 않는 결정론적 공급자입니다.

```ts
const mock = createMockProvider({ latencyMs: 0, revenueMicros: { rewarded: 1000 } });
mock.enqueue('rewarded', 'dismissed', 'no_fill', 'throw', 'hang');  // 해당 형식의 다음 show 결과를 차례로 지정
mock.setReady('rewarded', false);
mock.setDefaultOutcome('completed');
mock.calls;   // 호출 기록 (테스트 검증용)
```

`presenter` 옵션으로 UI에 가짜 광고를 띄워 사람이 닫는 흐름을 재현할 수 있습니다(예제 게임 참조).

## AdMob (Capacitor)

```ts
import { AdMob } from '@capacitor-community/admob';
import { Capacitor } from '@capacitor/core';
import { createAdMobConsentAdapter, createAdMobProvider } from '@brilliance/monetization-adapter-admob';

const platform = Capacitor.getPlatform();
createMonetization({
  appId, preset: 'casual-game',
  provider: createAdMobProvider({ plugin: AdMob, platform }),
  consent: createAdMobConsentAdapter({ plugin: AdMob, platform }),
});
```

- 플러그인 객체를 주입받으므로 패키지 런타임 의존성은 0개입니다(`@capacitor-community/admob` v9는 optional peer).
- testMode에서는 앱이 설정한 ad unit과 관계없이 Google 데모 ad unit + `isTesting`을 씁니다.
- 완료 여부는 `show*()` promise가 아니라 **dismissed 이벤트**로 판단합니다(플러그인의 보상형 promise는 보상 시점에 resolve되고, 일찍 닫으면 `REWARDED_AD_CANCELLED`로 reject).
- 노출 기록은 showed 또는 impression 이벤트, no fill은 공급자 실패로 세지 않습니다.
- 상세 동작표: [`packages/adapter-admob/README.md`](../packages/adapter-admob/README.md).

## 계약 테스트 키트

새 공급자 Adapter는 `tests/contract/provider-kit.ts`의 `describeProviderContract(harness)`로 같은 행동 테스트를 통과해야 합니다. harness는 다음 광고 결과(`completed`·`dismissed`·`failed`·`no_fill`·`hang`)를 지정하는 방법만 제공하면 됩니다. 실제 광고 네트워크는 호출하지 않습니다.

## 계획된 Adapter

| Adapter | Phase | 상태 |
| --- | --- | --- |
| AdMob (Capacitor) — `@brilliance/monetization-adapter-admob` | 2 | 🟡 구현·자동 테스트 완료, 실기기 미검증 |
| Google UMP / ATT ConsentAdapter (같은 패키지) | 2 | 🟡 구현·자동 테스트 완료, 실기기 미검증 |
| Firebase Remote Config `RemoteConfigSource` — `@brilliance/monetization-adapter-firebase` | 3 | 🟡 구현·자동 테스트 완료, 실제 Firebase 프로젝트 미검증 |
| AdMob SSV 서버 검증 — `@brilliance/monetization-ssv` | 3 | 🟡 구현·자동 테스트 완료(로컬 생성 키), 실제 AdMob 콜백 미검증 |
| AdSense H5 Ad Placement API (웹) — `@brilliance/monetization-adapter-adsense` | 6 | 🟡 구현·가짜 런타임 테스트 완료, Google 스크립트·AdSense 계정 미검증 |
| Google Publisher Tag (웹, Ad Manager) — `@brilliance/monetization-adapter-gpt` | 7 | 🟡 rewarded·게임 수동 전면(opt-in)·banner. 가짜 `googletag` + 공식 타입 계약 테스트만, gpt.js·Ad Manager 네트워크 미검증 |
| 웹 동의 `ConsentAdapter` — IAB TCF v2.2 CMP `@brilliance/monetization-adapter-tcf` | 9 | 🟡 가짜 CMP 단위·core 통합 테스트만, 실제 CMP·Google 스크립트 미검증 |
| AdMob + UMP (Flutter) — `ports/flutter_admob` | 10 | 🟡 보상형·전면, 가짜 백엔드 테스트만, Flutter 앱·실기기 미검증, 게시 안 함 |
| AdMob (React Native / Unity) | 6 | ⬜ (`docs/cross-platform.md`: RN은 앱이 Provider 작성. C# Core 포팅은 Provider 인터페이스만 제공, Unity SDK 바인딩 없음) |
| 인앱결제 `EntitlementSource` — RevenueCat(Capacitor) `@brilliance/monetization-adapter-revenuecat` | 6 | 🟡 구현·실제 타입 계약 테스트 완료, 스토어 구매 미검증 |
| 인앱결제 Play Billing / StoreKit 직접 | 6 | ⬜ |

새 Adapter는 `tools/audit/check-deps.mjs` 레이어 규칙(어댑터 레이어: config-schema에만 의존)에 등록하고, 광고 SDK는 그 Adapter 패키지의 peerDependency로 둡니다.
