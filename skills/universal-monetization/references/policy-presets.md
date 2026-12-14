# Preset 선택

| 서비스 | Preset | 사용자에게 확인할 것 |
| --- | --- | --- |
| 캐주얼/싱글 게임 | `casual-game` | 판 종료 지점, 보상 종류(경쟁 영향 없음) |
| 실시간 대전/협동 | `multiplayer-game` | 매치 시작/종료 이벤트, 보상이 순위에 영향 없는지 |
| 도구/유틸리티 | `utility-app` | 작업 완료 지점, 편집 중 상태 |
| 커뮤니티/콘텐츠 | `community-app` | 글쓰기 중 상태, 피드 구조 |
| 교육 | `education-app` | 학습 중 상태, 아동 사용 가능성 |
| AI 서비스 | `ai-service` | 생성 중 상태, 보상이 서버 비용을 쓰는지(→ 서버 검증) |
| 아동 대상 | `child-safe` | 스토어 아동/가족 정책 대상인지 |

- 아동이 섞일 수 있는 일반 앱 → 해당 Preset + `privacy.audience: "mixed"` + 앱의 연령 신호(`setAge`).
- Preset 값 자체를 바꾸려면 `tools/scripts/presets.source.mjs`(이 저장소) 수정 후 `pnpm presets:sync`. 앱에서는 `monetization.config.json`으로 덮어쓰기만 합니다.
- 첫 출시는 Preset 기본값(전면 광고 꺼짐)을 유지하도록 권합니다(UM006).
