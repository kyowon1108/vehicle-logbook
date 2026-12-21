# 배포

**기본은 로컬 실행입니다(12/19 11:50 결정).** 사내 LLM으로 동작하면 가산점인데, 사내 LLM은 사내 Wi-Fi에서만 접속되기 때문입니다. 클라우드 서버는 공개 주소와 예비용으로 씁니다.

| 환경 | 어디서 도는지 | AI 모델 | 주소 | 용도 |
| --- | --- | --- | --- | --- |
| **local** | 사내 Wi-Fi 노트북 (`docker-compose up`) | **사내 LLM** `qwen3.5:27b` | https://<local-배포-주소> (터널) 또는 `http://localhost:8080` | **제출·평가·시연** |
| prod | GCP 서울 VM, `main` push 시 자동 배포 | 외부 모델 | https://<배포-주소> | 노트북이 죽었을 때 예비 |
| dev | GCP 서울 VM, `dev` push 시 자동 배포 | 외부 모델 | https://<dev-배포-주소> | 합친 코드 확인용 |

세 환경은 DB와 사진 폴더가 따로입니다.

## 로컬에서 띄우고 공개 주소로 내보내기

1. 노트북을 사내 Wi-Fi `사내 Wi-Fi`에 연결합니다.
2. 저장소 루트에 `.env`를 만들고 사내 LLM 값을 넣습니다(`.env`는 git에 올라가지 않습니다). 값은 [local-llm.md](local-llm.md) 참고.
   ```
   AI_PROVIDER=local
   AI_BASE_URL=http://<사내-LLM-주소>/llm/v1
   AI_MODEL=qwen3.5:27b
   AI_API_KEY=전달받은 키
   ```
3. 앱을 띄웁니다: `APP_PORT=8080 DATA_DIR=./.data UPLOAD_DIR=./.uploads ENV_FILE=.env docker-compose up -d --build`
4. 공개 주소가 필요하면 터널을 엽니다: `./tools/tunnel.sh` (GCP 프로젝트 권한 필요, 지금은 팀장 노트북만 가능). 그러면 https://<local-배포-주소> 가 이 노트북의 8080으로 이어집니다. 휴대폰으로 열어 카메라 촬영을 시연할 때 씁니다.

터널은 12/19 11:50에 시험용 페이지로 동작을 확인했습니다. 노트북이 잠들거나 Wi-Fi가 끊기면 주소가 503을 돌려주므로, 평가·발표 중에는 노트북 절전을 끄고 전원을 연결해 둡니다.

## 클라우드 서버 (prod·dev)

GCP 서울 리전(asia-northeast3-a) VM 한 대에 prod와 dev를 같이 둡니다. **브랜치에 push하면 GitHub Actions가 배포합니다.** 팀원은 GCP 계정이 없어도 됩니다.

## 배포하는 법

1. 작업 브랜치를 `dev`에 합치고 push → 2~3분 뒤 dev 주소에 반영
2. dev에서 확인되면 `dev`를 `main`에 합치고 push → prod에 반영
3. 진행 상황은 GitHub 저장소의 Actions 탭 `deploy`에서 봅니다. 같은 탭의 "Run workflow"로 손으로 다시 돌릴 수도 있습니다.
4. Actions가 안 될 때(GCP 권한 있는 사람만): `./tools/deploy-manual.sh dev` (기본 `origin/dev`), `./tools/deploy-manual.sh prod` (기본 `origin/main`). 맥에 go·pnpm이 없으면 Docker로 빌드합니다.

같은 환경 배포는 줄을 섭니다(도중에 끊지 않음). 기다리는 중에 더 새 push가 오면 기다리던 것만 건너뛰고 가장 새 것이 배포됩니다. 앱이 안 떠 있으면 주소는 503 "app is not running yet"을 돌려줍니다.

## 배포 방식 (12/19 14:00 변경)

**서버에서 빌드하지 않습니다.** 13:35에 e2-small(2GB) 서버가 node·Go 빌드(배포 여러 개가 겹침) 중 메모리가 바닥나 SSH까지 멈췄습니다. 그 뒤로:

- GitHub Actions에서 [tools/deploy-build.sh](../tools/deploy-build.sh)가 프론트(`web/dist`)와 Go 실행 파일(linux/amd64, `CGO_ENABLED=0`)을 빌드합니다. 루트 `Dockerfile`과 같은 규칙입니다(타입 검사가 깨지면 `vite build`만, `fixtures/*.json`·`tools/odo-eval/prompt.txt` 내장).
- 결과물(`app`, `web/`, `REVISION`)과 [tools/deploy/Dockerfile.runtime](../tools/deploy/Dockerfile.runtime)(alpine에 결과물만 담음), [tools/deploy/compose.deploy.yaml](../tools/deploy/compose.deploy.yaml)만 서버 `/opt/break/<환경>/app/`에 올립니다. 서버의 이미지 빌드는 몇 초면 끝납니다.
- 서버 쪽 실행은 `flock`으로 잠가서 손 배포와 겹쳐도 하나씩 돕니다. SSH는 20초 안에 안 붙으면 실패합니다(전에는 15분 동안 매달렸음).
- 서버는 e2-medium(4GB)으로 올렸고 스왑 4GB(`/swapfile`, fstab에 등록)를 붙였습니다.
- 로컬 실행(`docker-compose up --build`)은 그대로 루트 `Dockerfile`·`compose.yaml`을 씁니다. **루트 Dockerfile에 빌드 단계를 추가하면 `tools/deploy-build.sh`에도 같이 넣어 주세요.**

## 앱이 지켜야 할 약속 (① 담당)

서버에서는 아래 환경 변수와 함께 `docker-compose -f compose.deploy.yaml up -d --build`를 실행합니다. 서버의 docker-compose는 1.29라서 `docker compose`(띄어쓰기) 전용 문법은 쓰지 않습니다.

| 환경 변수 | prod 값 | dev 값 | compose에서 쓸 곳 |
| --- | --- | --- | --- |
| `APP_PORT` | 8080 | 8081 | `ports: ["127.0.0.1:${APP_PORT}:8080"]` |
| `DATA_DIR` | `/opt/break/prod/data` | `/opt/break/dev/data` | DB 파일 볼륨 |
| `UPLOAD_DIR` | `/opt/break/prod/uploads` | `/opt/break/dev/uploads` | 사진 볼륨 |
| `ENV_FILE` | `/opt/break/prod/.env` | `/opt/break/dev/.env` | `env_file: ["${ENV_FILE}"]` |
| `APP_ENV` | prod | dev | 필요하면 앱에 전달 |

- 컨테이너는 8080에서 듣고, 프론트엔드 빌드 결과도 같은 서버가 내보내면 주소 하나로 끝납니다(제안).
- 서버에는 빌드 결과물만 올라갑니다. 엑셀 양식처럼 앱이 실행 중에 읽어야 하는 파일은 Go에 내장(`go:embed`)하세요. 단, 고객사 이름이 든 `목록` 시트는 저장소 공개 전에 정리해야 합니다.
- Caddy가 HTTPS 인증서를 자동으로 받고, 업로드는 요청당 30MB까지 받습니다.

## 비밀값

API 키는 저장소에 올리지 않습니다. 서버의 `/opt/break/prod/.env`, `/opt/break/dev/.env`에만 둡니다. Anthropic 키는 GitHub Secrets의 `API_KEY`에 있고, 배포할 때마다 워크플로가 서버 `.env`에 `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY=…`로 써 넣습니다(로그에는 키 이름만 찍힘). 서버 코드는 `os.Getenv("ANTHROPIC_API_KEY")`로 읽습니다. 노트북에서는 저장소 루트 `.env`에 같은 이름으로 넣거나 사내 LLM 값(`AI_PROVIDER=local`)을 넣습니다.

**dev는 회사 ERP에 연결하지 않습니다(12/20 변경).** dev 주소는 로그인 없이 열리는데, 회사 조직도와 직원 이름은 해커톤 밖에서 보관·공유하지 않기로 했기 때문입니다. `dev`에 배포할 때 워크플로가 dev 서버 `.env`에서 `ERP_BASE_URL`·`ERP_API_KEY`를 지우고, 처음 한 번만 dev의 DB·ERP 사본·올린 사진을 비웁니다(서버의 `/opt/break/dev/.fictional-data` 파일이 그 표시). 그 뒤 dev는 저장소의 가상 데이터(`fixtures/`)로 뜹니다. prod는 그대로 ERP에 연결됩니다.

GitHub 저장소 Secrets에 `DEPLOY_SSH_KEY`, `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS`가 들어 있습니다. 배포 전용 계정(`deploy`)의 키이고 값은 저장소에 없습니다.

## 서버 정보

| 항목 | 값 |
| --- | --- |
| GCP 프로젝트 | `<GCP-프로젝트>` |
| VM | `break-server` (e2-medium 4GB + 스왑 4GB, Debian 12, 디스크 20GB) |
| 고정 IP | `<서버-IP>` |
| 열린 포트 | 80, 443, 22 |

서버에 직접 들어가 로그를 봐야 하면(GCP 권한 필요, 팀장에게 Google 계정 이메일 전달):

```bash
gcloud compute ssh break-server --zone asia-northeast3-a --project <GCP-프로젝트>
```

## 끝난 뒤

대회가 끝나면 GCP 프로젝트를 지웁니다(하루 $1 미만).

## 서버 실행 (서버 담당 메모)

- 한 컨테이너가 8080에서 API(`/api`), 사진(`/api/photos/{id}`, `/uploads/...`), 프론트 빌드(`/`, 없는 경로는 `index.html`)를 같이 내보냅니다. Dockerfile이 `web/`을 빌드하고 `fixtures/*.json`·`tools/odo-eval/prompt.txt`를 서버에 내장합니다.
- DB는 `DATA_DIR/app.db`(SQLite) 하나. 처음 뜰 때 픽스처를 넣습니다. 데이터를 픽스처로 되돌리려면 `.env`에 `RESET_DATA=true`를 넣고 한 번 띄운 뒤 지웁니다(또는 `DATA_DIR` 폴더를 비움).
- 상태 확인: `curl localhost:8080/api/health` → `{"status":"ok","env":"local","ai":"local|anthropic|mock"}`. `ai`가 실제로 쓰는 공급자입니다.
- Go 테스트(맥에 Go가 없으면 Docker로): `docker run --rm -v "$PWD/server":/src -w /src golang:1.26-alpine go test ./...`

| 환경 변수 | 기본값 | 설명 |
| --- | --- | --- |
| `AI_PROVIDER` | 키가 있으면 `anthropic`, 없으면 `mock` | `local`(사내 LLM) · `anthropic` · `mock`(가짜 값, 오프라인) |
| `LLM_BASE_URL` 또는 `AI_BASE_URL` | `http://<사내-LLM-주소>/llm/v1` | 사내 LLM(OpenAI 형식) 주소 |
| `LLM_KEY` 또는 `AI_API_KEY` | — | 사내 LLM 키 |
| `LLM_MODEL` 또는 `AI_MODEL` | `qwen3.5:27b` | 사내 LLM 모델 |
| `ANTHROPIC_API_KEY` 또는 `API_KEY` | — | `anthropic`일 때 키. 없으면 `mock`으로 내려감(로그에 남음) |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | |
| `AI_TIMEOUT_SEC` | 60 | 모델 한 번 호출 제한. 넘으면 504 `AI_TIMEOUT` |
| `KAKAO_REST_KEY` | — | 있으면 `/api/geo/reverse`가 카카오 주소 변환, 없으면 404(화면은 좌표로 표시) |
| `RESET_DATA` | — | `true`면 시작할 때 DB를 비우고 픽스처를 다시 넣음 |
| `ERP_BASE_URL`, `ERP_API_KEY` | — | 회사 ERP([planning/erp-api.md](archive/hackathon/planning/erp-api.md)). 둘 다 있으면 시작할 때와 10분마다 차량·조직도를 가져옴. 실패하면 `DATA_DIR/erp-cache`의 마지막 성공본, 그것도 없으면 픽스처. 상태는 `/api/health`·`/api/admin/settings`의 `erp`, 목록 응답 헤더 `X-Data-Source: erp\|cache\|fixture` |
