# 빠른 시작

> Phase 1에서는 실제 광고 공급자 Adapter가 없습니다. 아래 예시는 Mock Provider로 정책 흐름 전체를 확인하는 방법입니다.

## 1. 설치

이 저장소는 아직 npm에 게시되지 않았습니다. 모노레포 안에서 workspace 의존성으로 사용합니다.

```bash
pnpm install
pnpm build
```

## 2. 설정 파일 만들기

```bash
node packages/cli/dist/bin.js detect --root path/to/app        # 서비스 유형·SDK 감지, 추천 Preset
node packages/cli/dist/bin.js init --root path/to/app --preset casual-game
node packages/cli/dist/bin.js validate --root path/to/app
```

`monetization.config.json`은 Preset 위에 덮어쓸 값만 두어도 됩니다. Preset 목록: `casual-game`, `multiplayer-game`, `utility-app`, `community-app`, `education-app`, `ai-service`, `child-safe`.

## 3. SDK 초기화

```ts
import { createMonetization, createMockProvider } from '@brilliance/monetization';
import config from './monetization.config.json';

export const monetization = createMonetization({
  appId: 'my-game',                 // 앱 식별자 (사용자 ID 아님)
  config,
  provider: createMockProvider(),
  testMode: true,                   // 기본값 true
  onAdStart: () => audio.mute(),    // 실패해도 onAdEnd와 짝으로 호출
  onAdEnd: () => audio.unmute(),
});

await monetization.initialize();    // reject하지 않음. 결과에 adsActive, configErrors 포함
```

## 4. 상태 알리기

```ts
monetization.setContext('gameplay');        // 이 동안은 어떤 광고도 나오지 않음
monetization.setContext('game_completed');  // 자연스러운 중단 지점
monetization.recordSessionCompleted();      // 신규 사용자 보호 계산에 사용
```

## 5. 동의 상태 전달 (Phase 1: 앱이 직접)

```ts
monetization.setConsent({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false });
```

`consentRequired: true`(모든 Preset 기본)이면 이 호출 전까지 서드파티 광고는 `CONSENT_REQUIRED`로 차단되고 공급자 SDK도 초기화되지 않습니다.

## 6. 보상형 광고

```ts
const d = monetization.check('rewarded');           // 동기. 버튼 노출 여부 결정
if (d.allowed) {
  const r = await monetization.showRewarded({
    reward: { type: 'hint', amount: 1 },
    onReward: () => grantHint(),                     // 완료 시 트랜잭션당 1회
  });
}
```

## 7. React

```tsx
<MonetizationProvider monetization={monetization}>
  <Game />
</MonetizationProvider>

function ResultScreen() {
  useAppContext('game_completed');
  const hint = useRewardedAd({ reward: { type: 'hint', amount: 1 }, onReward: grantHint });
  return hint.available ? <button onClick={() => void hint.show()}>광고 보고 힌트 받기</button> : null;
}
```

전체 예제: `examples/react-game` (`pnpm --filter @brilliance/example-react-game dev`).

## 8. 검수

```bash
node packages/cli/dist/bin.js audit --root path/to/app     # reports/monetization-audit.{json,md}
```
