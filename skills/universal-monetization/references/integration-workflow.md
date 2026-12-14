# 통합 워크플로

## React (Vite)

```tsx
// src/monetization.ts
import { createMonetization, createMockProvider } from '@brilliance/monetization';
import config from '../monetization.config.json';
export const monetization = createMonetization({
  appId: 'my-app',
  config,
  provider: createMockProvider(),          // Capacitor: createAdMobProvider({ plugin: AdMob, platform })
  testMode: !import.meta.env.PROD,          // 하드코딩된 false 금지(UM011)
  onAdStart: () => pauseAudio(),
  onAdEnd: () => resumeAudio(),
});

// main.tsx
<MonetizationProvider monetization={monetization}><App /></MonetizationProvider>

// 화면
useAppContext(isPlaying ? 'gameplay' : 'game_completed');
const hint = useRewardedAd({ reward: { type: 'hint', amount: 1 }, onReward: grantHint });
{hint.available && <button onClick={() => void hint.show()}>광고 보고 힌트 (30초)</button>}
```

## 바닐라 TS / 다른 프레임워크

Core만 사용합니다. 상태 변경 지점에서 `setContext`, UI 갱신은 `on('state_changed' | 'context_changed' | 'ad_end', …)` 후 `check()`.

## 상태 매핑 체크

- 실제 조작 중 → `gameplay` / `editor_active` / `learning_active` / `ai_processing`
- 결제 시트 열림 → `payment_active` (닫히면 이전 상태로)
- 로그인 화면 → `authentication`
- 매치 → `multiplayer_active`, 종료 → `multiplayer_completed`
- 앱 백그라운드 → 앱이 `setContext('background')`(웹: `visibilitychange`, Capacitor: `appStateChange`). Core는 백그라운드를 스스로 감지하지 않습니다(온라인/오프라인만 자동 감지)

## 기존 직접 호출 제거 (UM001)

1. `bum audit --format json`으로 위치 목록 확보
2. 각 호출을 `monetization.showInterstitial({ placement })` / `showRewarded(...)`로 교체
3. 보상 지급 로직을 `onReward` 안으로 이동, SDK 보상 콜백에서 직접 지급하던 코드 삭제
4. 기존 빈도 제한 코드는 제거하고 `frequency` 설정으로 옮김(이중 제한 방지)

## 서버 비용 보상 (AI 크레딧 등)

`reward.requiresServerVerification: true` → 결과 `rewardOutcome: 'pending_verification'` → 서버가 SSV 확인 후 `confirmRewardVerification(txId, true, onReward)`. 서버 쪽은 `@brilliance/monetization-ssv` + `examples/firebase-functions`(배포 전, 실제 AdMob 콜백 미검증)를 쓴다. 클라이언트는 `createAdMobProvider({ ..., ssv: {} })` 후 결과의 `verificationRef`로 판정을 조회한다.
