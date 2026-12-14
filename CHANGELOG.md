# Changelog

이 프로젝트는 [Semantic Versioning](https://semver.org/)과 [Changesets](https://github.com/changesets/changesets)를 사용합니다.

## 0.1.0 — Phase 1 (unreleased)

### Added
- Core SDK `@brilliance/monetization`: `createMonetization`, `initialize`, `setContext`, `check`, `canShow`, `show`, `showInterstitial`, `showRewarded`, `preload`, `recordSessionCompleted`, `setConsent`, `setAge`, `setOnline`, `getEntitlements`, `setEntitlements`, `restorePurchases`, `getPolicy`, `getDiagnostics`, `setEnabled`, `refreshRemoteConfig`, `confirmRewardVerification`, `on`, `dispose`.
- 7단계 Policy Engine, Context Engine, Frequency Controller, Reward Ledger, Revenue Engine(충당률·권고).
- 안전 하한선, Remote Config 키 매핑(spec §11.1)과 우선순위 해석(spec §11.2), Kill Switch.
- 7개 서비스 유형 Preset, JSON Schema 5종(config, policy, event, provider, report).
- Mock Provider, 저장소 어댑터, React 바인딩.
- `bum` CLI: detect, init, validate, audit, doctor, simulate, integrate(dry run), disable.
- Claude Code Skill `universal-monetization`.
- React 예제 게임과 Playwright e2e.
