# npm 게시(릴리스) 가이드

> 상태: **아직 한 번도 게시하지 않았습니다.** 패키지는 changesets로 버전만 관리됩니다(현재 0.2.0).
> 게시는 외부에 공개되는 되돌리기 어려운 작업입니다. 저장소 소유자가 아래 결정을 내리고, 인증정보를 직접 등록하고,
> GitHub에서 승인해야만 실행됩니다. 자동화(Claude 포함)는 토큰 없이 게시하지 않으며 토큰을 읽거나 기록하지 않습니다.

## 1. 게시 전에 소유자가 정할 것

| 항목 | 현재 값 | 결정할 내용 |
| --- | --- | --- |
| npm scope | `@brilliance` (18개 패키지) | 게시하는 npm 계정(사용자 또는 조직)이 `brilliance` scope를 소유해야 합니다. 익명 조회로는 소유 여부를 확인할 수 없습니다(레지스트리에 같은 이름 패키지는 없음 — 2026-12-15 `pnpm release:preflight` 기준). 소유하지 않으면 scope를 만들거나 패키지 이름을 바꿔야 합니다(이름 변경은 모든 `package.json`·import·문서 수정). |
| 공개 범위 | `.changeset/config.json` `"access": "restricted"` | `restricted` = 비공개 패키지(유료 npm 조직 필요). 오픈소스로 공개하려면 `"public"`으로 바꿉니다. |
| 라이선스 | MIT (각 `package.json`, 루트 `LICENSE`) | 확인. 패키지 tarball에는 `license` 필드만 들어가고 `LICENSE` 파일은 들어가지 않습니다. 필요하면 각 패키지 폴더에 복사합니다. |
| Provenance | 꺼짐 | 공개 패키지 + 공개 저장소면 `NPM_CONFIG_PROVENANCE=true`를 publish 단계에 추가할 수 있습니다(워크플로에 `id-token: write`는 이미 있음). |
| 첫 버전 | 0.2.0 | 0.x 동안은 minor도 깨지는 변경일 수 있습니다. 1.0.0은 실기기·실계정 검증(`docs/verification-checklist.md`) 이후를 권장합니다. |

## 2. 인증정보 설정 (소유자만)

1. npmjs.com에서 **Granular Access Token**을 만듭니다. 권한: Read and write, 대상: `@brilliance` scope 패키지만, 만료일 지정. 계정 2FA는 켜 둡니다.
2. GitHub 저장소 → Settings → Environments → `release` 환경을 만들고:
   - **Required reviewers**에 본인을 지정합니다(게시 직전 사람 승인).
   - Environment secret `NPM_TOKEN`에 토큰을 넣습니다. 토큰을 코드·이슈·채팅·보고서에 붙여 넣지 않습니다.
3. 로컬 `.npmrc`에 토큰을 저장하지 않습니다. 로컬 게시(`pnpm release`)는 비상용입니다.

## 3. 게시 전 점검 (모두 통과해야 함)

```bash
pnpm verify              # presets·versions·deps·lint·typecheck·build·테스트·커버리지
pnpm test:e2e            # 예제 앱 E2E
pnpm pack:check          # tarball: 진입점 존재, 소스·테스트·설정 미포함, workspace: 범위 없음
pnpm release:preflight   # 레지스트리(읽기 전용): 같은 버전이 이미 게시됐는지, access 설정 경고
bum test                 # 실기기 체크리스트 증거(없으면 종료 코드 3) — 정식 출시 전
```

`release:preflight` 종료 코드: 0 준비됨, 1 이미 게시된 버전 있음(버전을 올려야 함), 3 레지스트리 접속 불가(확인 안 됨).

## 4. 게시 절차

1. 변경마다 changeset을 추가합니다(`pnpm changeset`).
2. main에 머지되면 Release 워크플로가 **버전 PR**("chore: version packages")을 만들고, 올린 버전으로 빌드·테스트까지 합니다. 검토 후 머지합니다.
3. GitHub → Actions → **Release** → Run workflow → `publish: true`.
4. `release` 환경 승인 요청이 오면 승인합니다. 워크플로가 `pnpm verify` → `check-pack` → `check-registry` → `changeset publish`를 실행합니다.

## 5. 게시 후 확인

```bash
npm view @brilliance/monetization version
mkdir /tmp/um-smoke && cd /tmp/um-smoke && npm init -y && npm i @brilliance/monetization @brilliance/monetization-cli
npx bum --version && npx bum detect
```

- 문제가 있으면 `npm deprecate <pkg>@<version> "<이유>"`로 표시하고 수정 버전을 게시합니다. `npm unpublish`는 게시 후 72시간 안에만, 의존하는 패키지가 없을 때만 가능하므로 기본 대응이 아닙니다.
- 게시한 버전은 같은 번호로 다시 게시할 수 없습니다.

## 6. 하지 않는 것

- 토큰 없이, 또는 소유자 승인 없이 게시하지 않습니다.
- 실기기·실계정 검증이 끝나지 않은 기능을 릴리스 노트에서 "검증 완료"로 쓰지 않습니다(상태 표기는 각 README와 `docs/implementation-plan.md`).
- 운영 광고 ID·서비스 계정·API 키를 패키지에 넣지 않습니다(`pack:check`가 소스·설정 파일 포함을 막고, `bum audit`이 운영 ID를 검출).
