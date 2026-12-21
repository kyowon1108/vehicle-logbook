# Contributing

BreakHackathon 협업 규칙. 사람 4명과 각자의 AI agent가 같은 규칙을 따릅니다.

## 팀

| 이름 | 핸들 (브랜치·스코프에 사용) |
| --- | --- |
| 강동욱 | `dongwook` |
| 윤연서 | `yeonseo` |
| 이교원 | `kyowon` |
| 이지연 | `jiyeon` |

AI agent(Claude Code, Codex, Cursor 등)는 **자기를 띄운 사람의 작업**으로 취급합니다. agent가 만든 커밋·PR의 책임은 그 사람에게 있습니다.

## 처음 세팅

```bash
git clone https://github.com/kyowon1108/BreakHackathon.git
cd BreakHackathon
git config core.hooksPath .githooks   # 커밋 메시지 형식 검사
git config commit.template .gitmessage
```

## 브랜치

- `main`: 항상 데모 가능한 상태.
- **브랜치 보호는 편의상 꺼 두었습니다.** 막는 장치가 없으니 각자 알아서 지켜 주세요.
  - 기본은 작업 브랜치 → PR.
  - 오타·문서 같은 작은 수정은 `main`에 바로 push해도 됩니다.
  - `main` force-push는 하지 않습니다.
- 작업 브랜치는 `main`에서 따고, 이름은 아래 형식:

```
<type>/<handle>/<짧은-설명>
```

예시

```
feat/kyowon/login-page
fix/jiyeon/api-timeout
docs/yeonseo/readme-setup
chore/dongwook/eslint
```

- `type`은 아래 커밋 타입과 같습니다.
- 설명은 영어 소문자 + `-` (kebab-case).
- AI agent도 같은 형식을 씁니다. 도구가 브랜치 이름을 강제하면(예: `claude/...`) 그대로 두되, PR 본문에 담당자를 적습니다.
- 브랜치는 작게, 오래 살리지 않기. 머지되면 삭제.

## 커밋 메시지

[Conventional Commits](https://www.conventionalcommits.org/) 형식. 제목은 한국어/영어 모두 OK.

```
<type>(<scope>): <제목>

<본문: 무엇을, 왜 (선택)>

<trailer (선택)>
```

| type | 용도 |
| --- | --- |
| `feat` | 새 기능 |
| `fix` | 버그 수정 |
| `docs` | 문서 |
| `style` | 포맷, 세미콜론 등 동작 변화 없음 |
| `refactor` | 동작 변화 없는 구조 개선 |
| `test` | 테스트 추가/수정 |
| `chore` | 빌드, 설정, 의존성 등 잡일 |
| `design` | UI/스타일 변경 |
| `ci` | CI 설정 |
| `build` | 빌드 시스템, 패키지 |
| `perf` | 성능 개선 |

규칙

- 제목은 72자 이내, 끝에 마침표 없음. 명령형/현재형 ("추가", "수정", "add", "fix").
- `scope`는 선택: 모듈/영역 이름 (`api`, `web`, `auth` 등).
- 한 커밋엔 한 가지 변경.
- 예시

```
feat(auth): 카카오 로그인 추가
fix(api): 응답 타임아웃 10초로 늘림
docs: CONTRIBUTING에 브랜치 규칙 추가
```

### AI agent 커밋

- agent가 작성한 커밋도 **agent를 띄운 사람 본인 계정**으로만 남깁니다. contributor는 사람 4명만 보이게 합니다.
- `Co-Authored-By: Claude ...` 같은 agent trailer, 세션 링크는 넣지 않습니다.
- agent 사용 여부는 PR 템플릿의 "AI agent 사용" 칸에 적습니다.
- agent 환경에서 커밋하기 전에 git 작성자를 본인으로 맞춥니다.

```bash
git config user.name "<GitHub 아이디>"
git config user.email "<GitHub에 등록된 이메일 또는 noreply 이메일>"
```

## Pull Request

1. 브랜치에서 작업 → push → `main`으로 PR.
2. PR 제목도 커밋 형식: `feat(auth): 카카오 로그인 추가`.
3. 템플릿 채우기 (담당자, AI 사용 여부 포함).
4. 리뷰는 권장, **셀프 머지 OK**. 큰 변경이나 남의 영역을 건드린 PR은 팀 채팅에 알리고 한 명 봐 달라고 하기. AI가 만든 PR은 띄운 사람이 diff를 직접 읽고 머지.
5. 머지 방식은 **Squash and merge**. 머지 후 브랜치 삭제.

충돌이 나면 자기 브랜치에서 `main`을 merge 또는 rebase로 해결합니다. 남의 브랜치에 force-push 하지 않습니다.

## 이슈

- 할 일은 이슈로 만들고 담당자(assignee)를 지정합니다.
- PR 본문에 `Closes #번호`를 적어 이슈와 연결합니다.

## 금지

- `main` force-push, 히스토리 재작성
- API 키·토큰·`.env` 커밋
- 다른 사람 담당 파일을 말없이 대규모 수정
