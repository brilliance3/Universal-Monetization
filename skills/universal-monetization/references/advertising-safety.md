# 광고 안전 검증

## 코드 리뷰 체크

- [ ] 광고 SDK import가 Adapter 패키지 밖에 없다 (UM001)
- [ ] 모든 화면 전환·게임 상태 변화가 `setContext`로 전달된다 — 특히 gameplay 진입이 **광고 호출보다 먼저** 일어나는지
- [ ] `showInterstitial()` 결과와 무관하게 다음 화면으로 진행한다 (차단·실패 시 멈춤 없음)
- [ ] 보상 지급은 `onReward`에서만, 버튼은 `check('rewarded').allowed`일 때만
- [ ] `onAdStart`/`onAdEnd`에서 오디오·타이머·입력 처리
- [ ] 보상이 경쟁 결과에 영향을 주지 않는다
- [ ] `testMode`가 빌드 환경에서 유도된다

## 자동 테스트 패턴 (Mock)

```ts
const mock = createMockProvider();
const m = createMonetization({ appId: 't', preset: 'casual-game', provider: mock, storage: createMemoryStorage(),
  initialConsent: { status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false } });
await m.initialize();
m.setContext('gameplay');
expect((await m.showRewarded({ reward: { type: 'hint', amount: 1 } })).decision.code).toBe('ACTIVE_GAMEPLAY');
expect(mock.calls).toHaveLength(0);
```

e2e에서는 외부 광고 도메인 요청이 0건인지 함께 확인합니다(예: Playwright `page.on('request')`).

## 자동 테스트로 완료 처리하면 안 되는 것

실제 SDK 동작(동의 전 네트워크 요청 여부, 광고 종료 후 오디오 복구, 앱 강제 종료 후 보상), 스토어 심사, UMP 메시지 표시 — 실기기·계정이 필요하므로 "수동 확인 필요"로 보고합니다.
