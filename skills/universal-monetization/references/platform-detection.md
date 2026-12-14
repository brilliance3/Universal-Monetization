# 플랫폼 감지

`bum detect --format json`의 `data` 필드:

| 필드 | 근거 |
| --- | --- |
| `platforms` `{web, ios, android}` | `package.json`, `capacitor.config.*`, `android/`, `ios/`, Expo `app.json` |
| `frameworks` | react, vite, next, capacitor, react-native, expo, flutter(`pubspec.yaml`), 게임 엔진(phaser, pixi.js, three, matter-js, @react-three/fiber, kaboom) |
| `firebase` `{used, services}` | `firebase.json` 키, Firebase SDK 의존성(web/RN/Flutter/Capacitor) |
| `adSdks` | AdMob(Capacitor/RN/Expo/Flutter/Android Gradle/iOS Podfile), AppLovin MAX, Unity Ads |
| `iapSdks` | cordova-plugin-purchase, RevenueCat 등 |
| `consentSdks` | 동의 관련 패키지 + 소스의 UMP/ATT API 사용 |
| `testTools` | vitest, jest, playwright, cypress, detox, flutter_test |
| `monetizationConfig` | 기존 `monetization.config.json` 경로 |
| `suggestedPreset` / `presetReason` | 추천 Preset과 이유 |

Unity·네이티브 전용 프로젝트(Gradle/Podfile만 있는 경우)는 광고 SDK만 감지되고 프레임워크는 감지되지 않습니다.

해석 규칙:
- 감지는 힌트일 뿐입니다. 특히 **아동 대상 여부는 감지할 수 없으므로** 반드시 사용자에게 묻습니다.
- `adSdks`가 있는데 `consentSdks`가 비어 있으면 UM012 경고 — 동의 흐름부터 계획합니다.
- 여러 플랫폼이 감지되면 공통 설정 하나(`monetization.config.json`)를 쓰고 Adapter만 플랫폼별로 둡니다.
- Phase 1에서 실제로 광고가 나오는 플랫폼은 없습니다(Mock만). Flutter·Unity·네이티브는 스키마·Preset 공유만 가능합니다.
