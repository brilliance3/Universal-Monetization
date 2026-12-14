# 검수 체크리스트

## 자동 (`bum audit`)

| ID | 확인 | 심각도 |
| --- | --- | --- |
| UM001 | 광고 SDK 직접 사용 | error |
| UM002 | 운영 AdMob ID 하드코딩 (테스트 코드면 error) | warning/error |
| UM003 | 비밀정보(개인키, 서비스 계정, 라이브 키) | error |
| UM004 | 설정 오류 / clamp된 값 | error/warning |
| UM005 | 앱 시작 광고 / 게임 배너 | warning |
| UM006 | 첫 출시 전면 광고 | warning |
| UM007 | 아동 대상 + 서드파티 형식 | error |
| UM008 | 설정 파일 없음 | info/error |
| UM009 | 동의 없는 개인화 | warning |
| UM010 | 효과 없는 placement | warning |
| UM011 | `testMode: false` 하드코딩 | warning |
| UM012 | 광고 SDK 있고 동의 흐름 없음 | warning |

보고서: `reports/monetization-audit.json`(BADS envelope) + `.md`. `--strict`면 warning도 실패.

## 수동 (보고서에 "수동 확인 필요"로 기재)

- [ ] 스토어 광고 포함 선언(Google Play Ads declaration — app-publisher PLAY-007), 대상 연령(PLAY-008)
- [ ] 개인정보처리방침·데이터 안전 섹션에 광고 SDK 수집 항목
- [ ] UMP 메시지 게시(GDPR/미국 주법), iOS ATT 문구
- [ ] app-ads.txt
- [ ] 실기기: 광고 중 오디오, 회전, 백그라운드 복귀, 강제 종료 후 보상
- [ ] 보상형 버튼 문구(보상 내용·광고 시청 명시)

## 결과 보고 형식

자동 결과(종료 코드, 발견 수)와 수동 항목을 분리하고, 수동 항목은 확인 전까지 "미확인"으로 둡니다.
