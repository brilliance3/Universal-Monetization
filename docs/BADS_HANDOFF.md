# BADS Handoff — universal-monetization 0.11.1

BADS Orchestrator(BO)가 이 레포를 잠그고 호출할 때 읽는 문서입니다. **BO는 0.11.1 / `ea869c7` / 태그 `v0.11.1`을 잠갔습니다(BO PR #45, 병합 `196f2eb`).** 아래 `bads-handoff` JSON 블록은 기계가 읽는 부분입니다. 이 레포의 `tests/contract/bads-handoff.test.ts`가 블록의 명령, 보고서 종류, 종료 코드를 실제 코드와 대조합니다. 블록의 버전은 BO가 잠근 릴리스라 `main`의 코드보다 오래될 수 있으므로, 릴리스된 버전(cli 변경 기록에 있음)이고 코드 버전보다 새롭지 않은지만 확인합니다. 커밋과 해시는 BO의 `scripts/candidate.mjs`·`scripts/lock.mjs`가 다시 계산해야 하며, 손으로 옮겨 적지 않습니다.

- 작성: 2027-01-02(UTC)
- 표기:
  - **실행함** — 이 문서를 쓰며 실제로 돌린 것
  - **not-run** — 돌리지 않았거나 돌릴 수 없었던 것
  - **fixture** — 가짜 플러그인·Mock Provider·픽스처로만 확인한 것

```json bads-handoff
{
  "schemaVersion": "1.0",
  "toolId": "universal-monetization",
  "repo": "https://github.com/brilliance3/universal-monetization",
  "version": "0.11.1",
  "releaseCommit": "ea869c7806879640681418cefa339e91905486db",
  "tag": "v0.11.1",
  "orchestratorLock": {
    "status": "locked",
    "pullRequest": 45,
    "mergeCommit": "196f2eb5456bc1faf18d8258472a65076f2d210c",
    "previousPin": { "version": "0.11.0", "commit": "d667b78fcda4f92d126b03c19444048b9bc04f0d" }
  },
  "command": "bum",
  "entry": "packages/cli/dist/bin.js",
  "setup": [
    ["pnpm", "install", "--frozen-lockfile", "--ignore-scripts"],
    ["pnpm", "-r", "--filter", "./packages/**", "run", "build"]
  ],
  "candidateCheck": {
    "orchestratorCommit": "95e818e7ebcf2d7a6aa3912f2ef816a3cb9afd76",
    "presentLock": { "version": "0.11.0", "commit": "d667b78fcda4f92d126b03c19444048b9bc04f0d", "passed": 68, "failed": 0, "skipped": 0 },
    "candidate": { "passed": 68, "failed": 0, "skipped": 0 },
    "verdict": "compatible",
    "entrySha256": "8983dc15d97dfe899003e2df68333e4939be3f4460b9c742803ab8d1aa9dfaae",
    "builtDigest": "d097edd6ec4e458f245ab8dc05814d1a1e3d152f65800e821b9cd910c9ab42ca",
    "builtPaths": 20
  },
  "allowedCommands": ["audit", "evidence"],
  "steps": [
    { "name": "audit", "args": ["audit", "--root", ".", "--format", "json", "--no-save"], "expect": [0, 1], "reportType": "monetization-audit", "decides": true },
    { "name": "evidence", "args": ["evidence", "--root", ".", "--format", "json", "--no-save"], "expect": [0, 1, 3], "reportType": "monetization-evidence", "decides": false }
  ],
  "fileReports": [
    { "reportType": "monetization-revenue-report", "producedBy": "bum report", "readBy": "BO packages/apppilot (AppPilot portfolio)", "summaryFields": ["monthlyNetRevenue", "currency", "revenueBasis", "revenueSource", "monthlyCost", "costBasis"] },
    { "reportType": "monetization-revenue-export", "producedBy": "bum revenue-export", "readBy": "bum report --iap-export (not read by BO)", "summaryFields": ["monthlyNetUsd", "monthlyNetUsdBasis", "sandboxExcluded"] }
  ],
  "exitCodes": { "ok": 0, "violation": 1, "error": 2, "missingEvidence": 3 },
  "notAPass": ["not-run", "unknown"]
}
```

## 1. 최종 버전

**0.11.1.** linked 릴리스라 바뀐 패키지만 버전이 올라갔습니다.

| 패키지 | 버전 |
| --- | --- |
| `@brilliance/monetization-cli`(`bum`) | 0.11.1 |
| `@brilliance/monetization-adapter-revenuecat` | 0.8.0 그대로 |
| `@brilliance/monetization-revenue-engine` | 0.8.0 그대로 |
| 나머지 17개 | 0.7.0 그대로 |

`bum --version`은 `0.11.1`입니다(실행함). npm에는 게시하지 않았습니다.

## 2. 저장소와 브랜치

| | |
| --- | --- |
| 저장소 | https://github.com/brilliance3/universal-monetization |
| 기본 브랜치 | `main` |
| 이번 작업 브랜치 | `claude/web-ads-source-scan`(기능, PR #39), `changeset-release/main`(버전, PR #40), `claude/handoff-0.11.1`(이 문서) |
| BO 저장소 | https://github.com/brilliance3/BADS-Orchestrator, 기본 브랜치 `claude/pensive-fermat-jpqf9r` |

## 3. 최종 commit

- **잠긴 커밋(릴리스):** `ea869c7806879640681418cefa339e91905486db`. 버전 PR #40의 병합 커밋이며, `bum` 0.11.1 코드가 모두 여기 있습니다.
- 이 문서를 고치는 PR은 그 뒤 커밋이지만 `packages/*` 빌드 결과를 바꾸지 않습니다. 그래서 `entrySha256`·`builtDigest`는 같습니다(문서·테스트만 변경).

## 4. PR과 병합 상태

| PR | 내용 | 상태 |
| --- | --- | --- |
| universal-monetization #21 | BUM-01~06 구현 | 병합 |
| universal-monetization #22 | 0.7.0 릴리스 | 병합, 태그 `v0.7.0` |
| universal-monetization #23 | BO 잠금 절차 문서 | 병합 |
| universal-monetization #24 | `bum economics`가 실제 cost-optimizer 보고서를 읽음(다른 세션) | 병합 |
| universal-monetization #26 | 웹 권한, `--iap-export`, IAP-011 | 병합 `5885c42` |
| universal-monetization #25 | 0.8.0 버전 | 병합 `d088e1f` |
| universal-monetization (이 문서) | BADS_HANDOFF, README·CHANGELOG | PR 참고 |
| BO #2 | 잠금 0.6.0 → 0.7.0 | 병합 `9f8aa82` |
| BO #5 | `bum evidence`를 경고 전용 단계로 | 병합 `51a09b0` |
| universal-monetization (태그) | `v0.8.0` 릴리스 | 소유자가 `d088e1f`에 생성 |
| universal-monetization #28 | 이 문서를 BO 잠금 뒤 상태로 갱신 | 병합 |
| BO #9 | 잠금 0.7.0(`5885c42`) → 0.8.0(`d088e1f`, `v0.8.0`) | 병합 `d57800c` |
| universal-monetization #29 | 웹 결제 점검 기록(WEB-IAP-001~004) | 병합 `69226ed` |
| universal-monetization #30 | 핸드오프 테스트가 버전 PR을 막던 문제 | 병합 `d4cff67` |
| universal-monetization #31 | 0.9.0 버전 | 병합 `46c088c` |
| universal-monetization (태그) | `v0.9.0` 릴리스 | 소유자가 `46c088c`에 생성 |
| BO #24 | 잠금 0.8.0(`d088e1f`) → 0.9.0(`46c088c`, `v0.9.0`) | 병합 `d68f9bb` |
| universal-monetization #32 | 이 문서를 0.9.0 잠금 상태로 갱신 | 병합 `94ec99b` |
| universal-monetization #33 | 웹 동의 점검 기록(WEB-CMP-001~007) | 병합 `cdb37c8` |
| universal-monetization #34 | 0.10.0 버전 | 병합 `0125db6` |
| universal-monetization (태그) | `v0.10.0` 릴리스 | 소유자가 `0125db6`에 생성 |
| BO #32 | 잠금 0.9.0(`46c088c`) → 0.10.0(`0125db6`, `v0.10.0`). BO #30(app-foundation)이 먼저 머지되어 기본 브랜치를 합친 뒤 다시 검사 | 병합 `b6fc78d` |
| universal-monetization #35 | 이 문서를 0.10.0 잠금 상태로 갱신 | 병합 `43817a6` |
| universal-monetization #36 | 웹 광고가 있는 사이트의 웹 평가 | 병합 `ad5ee74` |
| universal-monetization #37 | 0.11.0 버전 | 병합 `d667b78` |
| universal-monetization (태그) | `v0.11.0` 릴리스 | 소유자가 `d667b78`에 생성 |
| BO #41 | 잠금 0.10.0(`0125db6`) → 0.11.0(`d667b78`, `v0.11.0`). 머지 직전 기준 브랜치에 BO `82b16f3`(Diceblio 목표 준비)가 들어와, 병합 결과 `ac72f6c`를 다시 검사 | 병합 `ac72f6c` |
| universal-monetization #38 | 이 문서를 0.11.0 잠금 상태로 갱신 | 병합 `280f5e6` |
| universal-monetization #39 | 사이트의 다른 HTML·코드에 있는 웹 광고 태그 감지 | 병합 `bac1d94` |
| universal-monetization #40 | 0.11.1 버전 | 병합 `ea869c7` |
| universal-monetization (태그) | `v0.11.1` 릴리스 | 소유자가 `ea869c7`에 생성 |
| BO #45 | 잠금 0.11.0(`d667b78`) → 0.11.1(`ea869c7`, `v0.11.1`). 작업 중 기준 브랜치에 BO #42(universal-i18n 0.5.0)·#43(App Auditor 0.10.0)·#44(Whyblio 목표)와 문서 커밋이 들어와 세 번 합치고 다시 검사 | 병합 `196f2eb` |
| universal-monetization (이 문서) | 이 문서를 0.11.1 잠금 상태로 갱신 | PR 참고 |

## 5. 기존 버전 대비 변경

**0.11.0 → 0.11.1** (BO #45로 잠긴 변경, 패치)

| 영역 | 변경 | BO 영향 |
| --- | --- | --- |
| `bum test` / `bum evidence` 웹 광고 감지 | AdSense·GPT 태그를 `index.html`·`public/index.html`뿐 아니라 사이트의 다른 HTML 페이지와 코드(`.html`, `.js`·`.ts`·`.tsx`·`.vue`·`.svelte`·`.astro` 등)에서도 찾음. 테스트·픽스처 경로와 빌드 결과(`dist`, `build`, `node_modules` 등)는 제외. 평가 규칙은 0.11.0과 같음 | 출력 형태·종료 코드 같음. 코드에서 태그를 넣는 사이트의 envelope `platforms`에 `web`이 더해질 수 있음 |
| `bum detect` / `bum audit` | 변경 없음 | 없음 |

**0.10.0 → 0.11.0** (BO #41로 잠긴 변경)

| 영역 | 변경 | BO 영향 |
| --- | --- | --- |
| `bum test` / `bum evidence` 웹 평가 | 웹 광고(`index.html`의 AdSense·GPT 태그, `@brilliance/monetization-adapter-adsense`·`-gpt` 의존성)가 있어도 웹을 평가. 웹 광고는 있고 웹 결제가 없으면 WEB-IAP를 빼고 WEB-CMP만 평가(`--platform web`도 같음), entitlement는 not-run. 웹을 평가하면 WEB-CMP는 늘 요구. 웹 결제도 웹 광고도 없이 `--platform web`이면 웹 항목 11개 모두 | 출력 형태·종료 코드 같음. 웹 광고를 쓰는 프로젝트의 envelope `platforms`에 `web`이 더해짐(기록이 없으면 consent·entitlement·device는 not-run) |
| `bum detect` / `bum audit` | 변경 없음 | 없음 |

**0.9.0 → 0.10.0** (BO #32로 잠긴 변경)

| 영역 | 변경 | BO 영향 |
| --- | --- | --- |
| `bum test --record` | `--platform web`으로 WEB-CMP-001~007(실제 IAB TCF CMP: 결정 전 광고 요청 없음, 모두 동의, 모두 거부, 일부 동의, 철회, 비EEA, 실제 TCData 일치) | 없음(BO는 `test`를 부르지 않음) |
| `bum evidence` | WEB-CMP 기록을 `consent` 영역에 셈. 7개 모두 pass여야 통과. 웹 평가 조건은 그대로. WEB-IAP만 기록된 웹 프로젝트의 `device` 영역은 `pass` → `unknown`(전체는 전에도 `unknown`) | 출력 형태 같음 |

**0.8.0 → 0.9.0** (BO #24로 잠긴 변경)

| 영역 | 변경 | BO 영향 |
| --- | --- | --- |
| `bum test --record` | `--platform web`. WEB-IAP-001(웹 결제 화면), 002(권한 반영), 003(모바일과 같은 권한), 004(계정 전환) | 없음(BO는 `test`를 부르지 않음) |
| `bum evidence` | WEB-IAP 기록을 `entitlement` 영역에 셈. 웹 결제 화면만으로는 pass 아님. 웹은 `--platform web`이나 `@revenuecat/purchases-js`를 쓰는 프로젝트만 평가. 웹만 있는 프로젝트의 consent는 not-run(웹 CMP 기기 점검 없음) | 출력 형태 같음. envelope `platforms`에 `web`이 들어갈 수 있음 |
| `bum detect` | RevenueCat (Web) 표시 | 없음 |

**0.7.0 → 0.8.0** (BO #9로 잠긴 변경)

| 영역 | 변경 | BO 영향 |
| --- | --- | --- |
| `bum report` | `--iap-export <revenue-export 보고서>`: 환불 뒤 IAP 월 순수익을 넣음(스토어 수수료는 추정). 요약에 `iapRevenueSource`·`iapRevenueBasis`·`monthlyIapRefunded`, 본문에 `data.iap`(국가·월별) 추가. 통화 환산 안 함. 빈 내보내기는 "모름"(종료 3). 합계 `revenueBasis`는 `estimated`보다 강해지지 않음 | 필드 추가만. AppPilot이 읽는 6개 필드는 그대로 |
| `bum test` / `bum evidence` | IAP-011(결제 시트 표시)을 IAP-002(권한 반영)와 따로 기록. evidence의 `entitlement` 영역은 둘 다 있어야 pass | 기록이 없으면 지금처럼 not-run. 출력 형태는 같음 |
| `bum economics` | 실제 cost-optimizer 보고서(`cost.simulation`)를 읽고, 모든 AI 비용 줄을 셈 | 없음(BO는 부르지 않음) |
| adapter-revenuecat | `createRevenueCatWebEntitlementSource`(RevenueCat Web SDK). `expirationDate`가 `Date`여도 됨 | 없음(앱 라이브러리) |

0.6.0 → 0.7.0 차이는 [bads-integration.md](bads-integration.md#bo-잠금-현황과-버전-차이-2026-12-31-확인)에 있습니다.

## 6. 실제 테스트 결과와 미검증 항목

**실행함**

| 검증 | 결과 |
| --- | --- |
| `pnpm verify` | 0.11.1 버전 PR head `4e94680`(= 릴리스 트리): 49개 파일, 786개 테스트 통과. 커버리지 임계값 통과. 0.11.0 때 786개, 0.10.0·0.9.0 때 785개, 0.8.0 때 777·783개 통과 |
| `pnpm test:e2e` | 기능 PR #36에서 10개 통과 |
| `pnpm pack:check` | 20개 패키지 통과 |
| main CI (`ea869c7`, 0.11.1 릴리스) | 아래와 같이 모두 통과. Publish·Dependency review는 건너뜀 |
| main CI (`d667b78`, 0.11.0 릴리스) | 같음 |
| main CI (`0125db6`, 0.10.0 릴리스) | 같음 |
| main CI (`46c088c`, 0.9.0 릴리스) | 같음 |
| main CI (`d088e1f`, 0.8.0) | Verify, E2E(React 예제, Mock 광고), CodeQL, Policy ports(Dart·C#), Flutter, 의존성 감사, bum audit 스캔, 버전 PR 모두 통과. Publish는 건너뜀 |
| BO `scripts/candidate.mjs`, 0.11.1 | BO `95e818e`, 잠긴 도구 전부 다시 설치: 현재 잠금 0.11.0(`d667b78`)·후보 `v0.11.1` 모두 68 pass / 0 fail / 0 skipped. **compatible**. 기준 브랜치를 합친 뒤에는 브랜치가 이미 이 커밋을 잠가 스크립트가 다시 돌지 않아, 아래 전체 검사로 확인 |
| BO 전체 검사, 0.11.1 잠금(BO PR #45, 기준 브랜치 `1585d96`까지 합치고 도구를 다시 받은 뒤) | lint(583개 파일)·typecheck·validate(55개 명령, 31개 문서)·번들 최신, test 451, consumer 4, contract 64, coverage 446개 통과, 실패·건너뜀 0. 마지막으로 합친 `04d22ce`(문서·파일럿 기록만)는 번들·lint·validate·test 451개만 다시 돌림 |
| BO GitHub Actions, 0.11.1 | PR #45 head `f604502`와 병합 커밋 `196f2eb`에서 static·screens·unit·integration·consumer·resilience·security·coverage·e2e 모두 통과 |
| BO `scripts/candidate.mjs`, 0.11.0 | BO `28c4653`, 잠긴 도구 전부 다시 설치: 현재 잠금 0.10.0(`0125db6`)·후보 `v0.11.0` 모두 65 pass / 0 fail / 0 skipped. **compatible** |
| BO 전체 검사, 0.11.0 잠금(BO PR #41 head `68292d2`) | lint(543개 파일)·typecheck·validate(54개 명령, 30개 문서)·번들 최신, test 426, consumer 4, contract 61, coverage 421개 통과, 실패·건너뜀 0 |
| BO 병합 결과 `ac72f6c` 재검사 | 번들 최신, lint·typecheck·validate, test 426, contract 61개 통과, 실패·건너뜀 0 |
| BO GitHub Actions | PR #41 head `68292d2`와 기본 브랜치 `a26da65`(BO #40까지 병합)에서 static·unit·integration·consumer·resilience·security·coverage·e2e 모두 통과. 병합 커밋 `ac72f6c`의 실행 4개는 다음 커밋이 올라와 취소됨 |
| BO `scripts/candidate.mjs`, 0.10.0 | BO `7b2a5e2`, 잠긴 도구 전부 다시 설치: 현재 잠금 0.9.0(`46c088c`)·후보 `v0.10.0` 모두 60 pass / 0 fail / 0 skipped. **compatible** |
| BO 전체 검사, 0.10.0 잠금(BO PR #32 head `6d5d0f1`, 기본 브랜치 `2b21a09`를 합치고 도구를 다시 받은 뒤) | lint(529개 파일)·typecheck·validate(54개 명령, 30개 문서)·번들 최신, test 416, consumer 4, contract 56, coverage 411개 통과, 실패·건너뜀 0 |
| BO `scripts/candidate.mjs`, 0.9.0 | BO `de76b09`, 잠긴 도구 전부 다시 설치: 현재 잠금 0.8.0(`d088e1f`)·후보 `v0.9.0` 모두 40 pass / 0 fail / 0 skipped. **compatible** |
| BO 전체 검사, 0.9.0 잠금(BO PR #24 head `84f4763`) | lint(473개 파일)·typecheck·validate(52개 명령, 27개 문서)·번들 최신, test 375, consumer 4, contract 36, coverage 370개 통과, 실패·건너뜀 0 |
| BO `scripts/candidate.mjs`, 0.8.0, bubblewrap 샌드박스 | BO `51a09b0`: 현재 잠금 0.7.0(`ad896cb`)·후보 0.8.0 모두 24 pass. BO `0b7c28c`(새 어댑터): 현재 잠금 `5885c42`·후보 `v0.8.0` 모두 38 pass / 0 fail / 0 skipped. **compatible** |
| BO 전체 검사, 0.8.0 잠금(BO PR #9 head `22bd4ce`, PR #8 병합 뒤) | lint·typecheck·validate·번들 최신, test 368, consumer 4, contract 34, coverage 363개 통과, 실패·건너뜀 0 |
| BO의 monetization 어댑터(`51a09b0`)에 `bum` 0.8.0 실제 출력을 넣어 정규화 | react 예제: audit 0, evidence 3 → **pass**, evidence `unknown` 경고. capacitor 예제: 같음. 광고 SDK를 직접 부른 복사본: audit 1 → **fail**, UM001 차단 |
| 이 레포 계약 테스트 `tests/contract/bads-consumers.test.ts` | BO가 읽는 `audit`·`evidence`·`report` 필드와 종료 코드 고정, 통과 |
| BO PR #5 로컬 검사(`e410eaf`) | lint·typecheck·validate·번들 통과. test 258, contract 32, coverage 253, e2e 5, consumer 4개 통과, 실패·건너뜀 0 |

**not-run (통과로 보지 않음)**

- 실기기 DEV-001~012, IAP-001~011. 웹 결제 WEB-IAP-001~004(실제 브라우저·RevenueCat 웹 샌드박스). 웹 동의 WEB-CMP-001~007(실제 CMP·Google 스크립트). 웹 광고만 있는 실제 사이트로 0.11.0·0.11.1 웹 평가를 확인한 것.
- BO 어댑터에 `bum` 0.9.0·0.10.0·0.11.0·0.11.1 실제 출력을 따로 넣어 보는 확인: BO 계약 테스트(36·56·61·64개)와 후보 검사로만 확인.
- 실제 App Store/Play 샌드박스 결제, RevenueCat 실계정(모바일·웹), 실제 웹훅 데이터로 `--iap-export` 확인.
- 실제 광고 요청: 자동 테스트는 Mock Provider·가짜 플러그인만 사용.
- BO GitHub Actions: 0.10.0까지는 예산 초과로 시작되지 않았고, 0.11.0 잠금(BO #41)부터 돌아 통과했습니다. BO `test:links`는 돌리지 않음.
- App Auditor·App Publisher·AppPilot이 `monetization-evidence`·`data.iap`을 읽는 것: 소비자 코드가 없음.

## 7. Orchestrator에서 바꿔야 하는 연동 설정

1. **잠금 갱신: 완료.** BO PR #45(병합 `196f2eb`)가 0.11.1 / `ea869c7` / `v0.11.1`을 잠갔습니다(이전: BO #41의 0.11.0, BO #32의 0.10.0, BO #24의 0.9.0, BO #9의 0.8.0). `allowedCommands`·`capabilities`는 `["audit","evidence"]` 그대로이고 어댑터는 바꾸지 않았습니다. 이미 설치된 BO는 `bads tools sync --allow-install`을 다시 실행해야 하며, 진행 중인 실행은 새 승인이 필요합니다.
2. **문서:** BO `docs/INTEGRATION.md` 버전 표, BO `docs/BADS_HANDOFF.md`, BO `CHANGELOG.md`는 PR #45에서 0.11.1로 고쳤습니다.
3. **AppPilot(선택):** IAP 환불·국가별 수익을 보이려면 `monetization-revenue-report`의 `summary.monthlyIapRefunded`·`summary.iapRevenueBasis`와 `data.iap`을 읽습니다. 지금 읽는 6개 필드는 바뀌지 않았으므로 하지 않아도 깨지지 않습니다.
4. **하지 말 것:** `revenue-export`·`experiment`·`test`를 `allowedCommands`에 넣지 마세요. `experiment`는 소유자 승인용 제안서이고, `test --record`는 사람이 기기에서 확인한 기록입니다.

## 8. 잠금 파일 정보

BO PR #45가 아래 값을 잠갔습니다. 다음 버전을 올릴 때도 같은 절차를 씁니다.

```bash
# universal-monetization 클론을 릴리스 커밋(또는 태그 v0.11.1)으로
git -C <clone> checkout ea869c7806879640681418cefa339e91905486db
(cd <clone> && pnpm install --frozen-lockfile --ignore-scripts && pnpm -r --filter ./packages/** run build)
node scripts/candidate.mjs universal-monetization <clone> --tools <잠긴 도구 디렉터리>
# compatible이면 보고서의 entry를 bads.tools.lock.json에 넣고 node scripts/build.mjs, 별도 PR
```

| 필드 | 잠긴 값(BO `196f2eb`) |
| --- | --- |
| `version` | `0.11.1` |
| `commit` | `ea869c7806879640681418cefa339e91905486db` |
| `tag` | `v0.11.1` |
| `entry` | `packages/cli/dist/bin.js` |
| `entrySha256` | `8983dc15d97dfe899003e2df68333e4939be3f4460b9c742803ab8d1aa9dfaae` |
| `builtDigest` | `d097edd6ec4e458f245ab8dc05814d1a1e3d152f65800e821b9cd910c9ab42ca`(20개 `packages/*/dist`) |
| `setup` | `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm -r --filter ./packages/** run build` |
| `allowedCommands` / `capabilities` | `["audit","evidence"]` |
| `license` | MIT |

해시 값은 참고용입니다. BO 스크립트가 다시 계산한 값을 씁니다.

## 9. 기존 인터페이스 호환성

0.11.0 → 0.11.1: 인터페이스는 모두 같습니다. 바뀐 것은 웹 광고 태그를 찾는 범위뿐이며, 코드나 다른 페이지에서 태그를 넣는 사이트가 웹으로 평가될 수 있습니다(통합 테스트, BO 후보 검사 68/68, BO contract 64개 실행함).

0.10.0 → 0.11.0: `bum audit` 출력·종료 코드, `bum evidence` 출력 형태·종료 코드, 보고서 종류, 설정 스키마·저장 상태, SDK 공개 API, `bum detect` 출력 모두 같습니다. 바뀐 것은 웹 광고를 쓰는 프로젝트를 웹으로 평가하는 것(`platforms`에 `web` 추가)과, 그중 웹 결제가 없는 사이트에 WEB-IAP를 요구하지 않는 것뿐입니다. 웹 결제만 쓰는 프로젝트와 웹을 쓰지 않는 프로젝트의 결과는 그대로입니다(통합 테스트, BO 후보 검사 65/65, BO contract 61개 실행함).

0.9.0 → 0.10.0: 아래 0.8.0 → 0.9.0과 같이 모두 그대로입니다. 바뀐 것은 `evidence`가 WEB-CMP 기록을 `consent` 영역에 세는 것뿐이며, 웹을 평가하지 않는 프로젝트의 결과는 그대로입니다(통합 테스트, BO 후보 검사 60/60, BO contract 56개 실행함).

0.8.0 → 0.9.0: `bum audit` 출력·종료 코드, `bum evidence` 출력 형태·종료 코드(0/1/3), `monetization-revenue-report` 요약 6개 필드, 보고서 종류, 설정 스키마·저장 상태, SDK 공개 API 모두 같습니다. 바뀐 것은 `evidence`가 WEB-IAP 기록을 세고 envelope `platforms`에 `web`이 들어갈 수 있다는 것뿐이며, 웹을 쓰지 않는 프로젝트의 결과는 그대로입니다(계약 테스트, 통합 테스트, BO 후보 검사 40/40, BO contract 36개 실행함).

| 인터페이스 | 0.7.0 → 0.8.0 | 확인 |
| --- | --- | --- |
| `bum audit` 출력·종료 코드(0/1) | 같음 | 계약 테스트, BO 후보 검사, BO 어댑터 실출력(실행함) |
| `bum evidence` 출력·종료 코드(0/1/3) | 같은 형태. `entitlement` 판정에 IAP-011이 더해져 더 엄격해짐 | 계약 테스트, BO 어댑터 실출력(실행함) |
| `monetization-revenue-report` 요약 6개 필드 | 같음. 필드만 추가 | 계약 테스트(실행함) |
| `schemas/report.schema.json` 보고서 종류 | 추가 없음, 삭제 없음 | 계약 테스트 |
| 설정 스키마(`monetization.schema.json`)·저장 상태 | 변경 없음 | `pnpm verify` |
| SDK 공개 API | 추가만(`createRevenueCatWebEntitlementSource`, `RevenueCatWebPurchasesLike`) | typecheck·단위 테스트 |
| CLI 종료 코드 규약(0/1/2/3), `--format json`은 stdout에 JSON만 | 같음 | 통합 테스트 |

## 10. 사용자가 할 일

1. ~~태그·릴리스 `v0.11.1`~~ 완료(소유자, 2027-01-01). `v0.8.0`·`v0.9.0`·`v0.10.0`·`v0.11.0`도 완료.
2. ~~BO 잠금 PR~~ 완료(BO #45 병합, 0.11.1).
3. **BO 설치본 갱신:** BO를 쓰는 곳에서 `bads tools sync --allow-install`.
4. **BO CI:** BO #41부터 GitHub Actions가 다시 돌았습니다. 예산이 다시 모자라면 올리거나 self-hosted runner를 연결합니다.
5. **실기기·샌드박스 검증:** IAP-001~011, DEV-001~012를 `bum test --record`로 기록하고, 웹 WEB-IAP-001~004(0.9.0부터)와 WEB-CMP-001~007(0.10.0부터)을 `bum test --record <id> --platform web`으로 기록합니다.
6. **웹 결제를 쓸 경우:** RevenueCat 웹 프로젝트와 공개 웹 API 키를 설정합니다(비밀 키는 클라이언트에 넣지 않음).
7. **npm 게시:** 승인과 npm 인증이 필요합니다.

가격 변경, 운영 광고 설정, 결제 환경 변경, Remote Config 게시는 이번 작업에서 하지 않았습니다. 별도 승인 대상입니다.

## 11. 기술명세서(11_universal_monetization_BADS_Integration_Upgrade_Spec) 요구사항별 완료 여부

| 요구 | 판정 | 근거 | 남은 것 |
| --- | --- | --- | --- |
| BUM-01 버전·BO 계약 | **완료** | BO 잠금 0.11.1(`v0.11.1`, BO #45), 후보 검사 compatible(68/68), 계약 테스트 | 없음 |
| BUM-02 권한 E2E | **부분(fixture)** | 계정 전환·환불·만료·오프라인 시나리오, 웹훅, 웹 권한 소스, IAP-011 분리, 웹 결제 기록 경로(WEB-IAP-001~004) | 실기기·실계정 IAP-001~011, 웹 WEB-IAP-001~004 not-run |
| BUM-03 동의·UX 정책 | **부분(fixture)** | policy matrix, 동의 시점, 아동·교육 preset, 유료 사용자 광고 차단, 웹 동의 기록 경로(WEB-CMP-001~007) | 실기기 DEV-002/005/007/010/012, 실제 CMP WEB-CMP-001~007 not-run |
| BUM-04 검증 수익 내보내기 | **부분(fixture)** | `revenue-export`, `report --iap-export`로 Cost Optimizer·AppPilot 경로 | 실제 웹훅 데이터, 스토어 정산 대조 not-run |
| BUM-05 실험 제안 | **완료** | 제안·거부 규칙·readback | 실제 Remote Config 게시는 소유자 몫 |
| BUM-06 BADS 증거 전달 | **부분** | `evidence` + envelope, BO가 경고 전용으로 실행(BO #5) | App Auditor·App Publisher 소비자 없음, 실기기 기록 없음 |

## 12. 미해결 기술부채와 향후 과제

- **실기기 증거 없음:** BUM-02·03·06이 부분 판정인 가장 큰 이유입니다.
- **웹 동의(CMP) 실제 기록 없음:** 0.10.0부터 WEB-CMP-001~007을 기록하고 consent 영역에 세지만(BO 후보 검사 60/60), 실제 CMP·Google 스크립트로 확인한 기록은 아직 없습니다.
- **웹 광고 감지 범위:** 0.11.1은 AdSense·GPT 태그를 사이트의 HTML·코드 어디에서나 찾고(테스트·빌드 결과 제외), Brilliance AdSense·GPT 어댑터 의존성도 봅니다. Google 외 웹 광고 네트워크는 여전히 `--platform web`을 줘야 하고, 그러면 WEB-IAP까지 요구합니다.
- **RevenueCat 외 결제 공급자 없음:** StoreKit·Play Billing을 직접 쓰는 앱용 `EntitlementSource`가 없습니다.
- **Dart·C# 포트는 권한을 저장하지 않음:** Flutter·Unity 앱은 `setAdsRemoved`로 직접 넘깁니다. 계정 전환·웹훅 경로도 TS에만 있습니다.
- **`--iap-export` 통화:** 보고서 통화와 다른 통화가 섞이면 거부합니다(USD만 RevenueCat 환산 사용). 환율 정책을 정하면 개선할 수 있습니다.
- **`evidence` envelope 소비자 없음:** App Auditor·App Publisher·AppPilot이 아직 읽지 않습니다. 소비자가 생기면 이 문서의 `fileReports`와 계약 테스트에 더합니다.
- **`producer.commit`가 `null`:** 설치된 `bum`은 자기 git 커밋을 모릅니다. 잠금의 `commit`·`builtDigest`로 식별합니다.
- **npm 미게시:** 앱은 git·로컬 경로로 씁니다.
