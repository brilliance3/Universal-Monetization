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
7. 공급자 SDK 초기화는 Core가 결정합니다(동의·아동·프리미엄이면 지연). `initialize()`에서 광고를 미리 로드하지 마세요.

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

## 계획된 Adapter

| Adapter | Phase | 상태 |
| --- | --- | --- |
| AdMob (Capacitor) | 2 | ⬜ |
| Google UMP / ATT ConsentAdapter | 2 | ⬜ |
| Firebase Remote Config `RemoteConfigSource` | 3 | ⬜ |
| AdSense / Google Publisher Tag (웹) | 6 | ⬜ |
| AdMob (React Native / Flutter / Unity) | 6 | ⬜ |
| 인앱결제 `EntitlementSource` (Play Billing, StoreKit) | 6 | ⬜ |

새 Adapter는 `tools/audit/check-deps.mjs` 레이어 규칙(어댑터 레이어: config-schema에만 의존)에 등록하고, 광고 SDK는 그 Adapter 패키지의 peerDependency로 둡니다.
