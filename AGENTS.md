# Agent 규칙

이 저장소에서 일하는 모든 AI agent(Claude Code, Codex, Cursor, Copilot 등)는 이 파일과 [CONTRIBUTING.md](CONTRIBUTING.md)를 따릅니다.

## 꼭 지킬 것

- `main` 브랜치 보호는 편의상 꺼져 있다. 그래도 기본은 작업 브랜치 → PR. `main`에 바로 push하는 건 agent를 띄운 사람이 그렇게 하라고 했을 때만. `main` force-push는 하지 않는다.
- 브랜치 이름: `<type>/<handle>/<짧은-설명>` (handle: `dongwook`, `yeonseo`, `kyowon`, `jiyeon`). 도구가 이름을 강제하면 그대로 쓰고 PR 본문에 담당자를 적는다.
- 커밋 메시지: Conventional Commits `<type>(<scope>): <제목>`. 타입은 CONTRIBUTING.md 표 참고.
- 커밋 작성자(author/committer)는 agent를 띄운 사람 본인 계정이어야 한다. 커밋 전에 `git config user.name`/`user.email`을 확인한다.
- `Co-Authored-By:` 등 agent trailer나 세션 링크를 커밋 메시지·PR에 넣지 않는다. contributor에 agent가 보이면 안 된다.
- force-push, 히스토리 재작성은 자기 브랜치에서만.
- 비밀값(API 키, 토큰, `.env`)을 커밋하지 않는다.
- 사용자가 요청하지 않으면 PR을 만들지 않는다. 만들 때는 `.github/pull_request_template.md` 형식을 따른다.

## 작업 방식

- UI는 [docs/design-guide.md](docs/design-guide.md)(인스케이프 제공 기준)를 무조건 따른다. SEED Design은 보조로만 쓰고, 둘이 다르면 인스케이프 기준을 따른다. 자세한 규칙은 [docs/design-system.md](docs/design-system.md). 문구·알림·버튼 자리·화면 상태는 [docs/ui-conventions.md](docs/ui-conventions.md)(화면 규약)를 따른다.

- 기획·설계 기준은 [docs/plan/](docs/plan/README.md)이고, 그 안에서 최종 범위는 [17-final-scope.md](docs/plan/17-final-scope.md)다. 해커톤 당일 문서(`docs/archive/hackathon/`)와 대체된 옛 명세(`docs/plan/archive/`)는 기록으로만 두고 고치지 않는다.
- 해커톤 때 팀 역할은 [team-plan.md](docs/archive/hackathon/planning/team-plan.md)에 있다. 내 영역 밖 파일은 담당자에게 먼저 말한다.

## 공용 스킬

`.claude/skills/`에 팀이 같이 쓰는 스킬을 넣어 두었다. Claude Code는 이 저장소를 열면 자동으로 불러온다. 다른 도구는 해당 폴더의 `SKILL.md`를 직접 읽고 따른다.

| 스킬 | 언제 | 출처 |
| --- | --- | --- |
| `better-interface` | 화면·흐름 전체 리뷰(아래 better-* 를 묶어 한 번에 점검) | jakubkrehel/skills, MIT |
| `better-ui` · `better-layout` · `better-typography` · `better-colors` · `better-motion` | 표면·아이콘, 배치, 글씨, 색 대비, 움직임 | 같음 |
| `better-writing` · `better-accessibility` | 화면 문구, 접근성(키보드·포커스·스크린리더) | 같음 |
| `ui-ux-pro-max` | 대시보드·폼·표 같은 화면 패턴과 UX 규칙 검색 | nextlevelbuilder/ui-ux-pro-max-skill, MIT |
| `seed-web` | SEED Design Web 컴포넌트·토큰 문서 조회(문서 사본 포함) | daangn/seed-design 문서, Apache-2.0 |
| `uiux-planning-harness` | 기획서·IA·기능정의·화면설계·예외·상태 정리(FR/SCR ID 체계) | 팀 내부 공유용. 저장소 공개 전에 제거 |

스킬이 제안하는 색·모양·스타일이 [docs/design-guide.md](docs/design-guide.md)와 다르면 항상 디자인 가이드를 따른다. 특히 ui-ux-pro-max가 추천하는 팔레트·글꼴·다크 모드·그라데이션은 쓰지 않는다.

- 작게 쪼개서 커밋한다. 한 커밋엔 한 가지 변경.
- 다른 사람 담당 영역을 크게 바꿔야 하면 먼저 사람에게 확인한다.
- 실행·테스트 명령이 생기면 이 파일 아래에 추가해 둔다.

## 명령어

- 실행 기본은 로컬(`docker-compose up`) + 사내 LLM. 공개 주소는 `./tools/tunnel.sh`. 자세한 내용은 [docs/deploy.md](docs/deploy.md), [docs/local-llm.md](docs/local-llm.md).
- 배포(예비): `dev`에 push → dev 서버, `main`에 push → prod 서버.
- 프론트엔드(`web/`, React + Vite + TypeScript, pnpm):
  - `pnpm --dir web install` → `pnpm --dir web dev` (http://localhost:5173, 가짜 데이터로 동작. `/api`는 로컬 8080으로 넘김)
  - `pnpm --dir web build` (타입 검사 + 빌드, 결과는 `web/dist`)
  - `pnpm --dir web check` (가짜 데이터 모드에서 화면 흐름·판정 점검)
  - 추출 결과 세 갈래 확인: 주소 뒤에 `?mock=low`, `?mock=none`, `?mock=trip`
- 화면 목업(`mockups/`): `./mockups/_kit/render.sh both mockups/<폴더>/<파일>.html` → `mockups/out/`에 모바일(390)·데스크톱(1440) PNG
- 서버(`server/`, Go 1.26): 로컬에 Go가 없으면 Docker로 테스트한다.
  `cd server && docker run --rm -v "$PWD":/src -w /src golang:1.26-alpine go test ./...`
- 전체 실행: 저장소 루트에서 `docker-compose up -d --build` → http://localhost:8080 (API + 화면). `.env`에 `AI_PROVIDER`·키를 넣는다(deploy.md).
