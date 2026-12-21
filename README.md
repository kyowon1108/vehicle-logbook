# 법인차량 운행일지

<p align="center">
  <strong>계기판 사진 두 장으로 쓰는 법인차량 운행기록</strong>
</p>

<p align="center">
  <img src="docs/assets/slides/page-01.png" alt="법인차량 운행일지 표지와 직원 화면" width="1000" />
</p>

직원은 출발할 때와 도착할 때 계기판을 찍고, 담당자는 확인이 필요한 기록만 보고, 운행기록부는 회사 양식 엑셀로 받습니다. 2026 홈그라운드247 × 인스케이프 AX 해커톤(12.19) 세션 2 "법인차량 운행일지" 제출작이며, 이 저장소에는 해커톤 당일 제출 이후 후속 진행 버전이 들어 있습니다.

## 문제에서 시작했습니다

회사가 예시로 준 수기 운행기록부 14개월치(법인차 한 대, 134줄)를 표로 옮겨 셌습니다. 도착 칸이 빈 줄이 14줄이었고, 시각의 75%는 정각이나 30분으로 어림해 적혀 있었습니다. 출발 때 숫자가 앞 운행 도착 숫자와 다른 곳이 10곳, 같은 차의 운행 시각이 겹친 곳이 3쌍이었습니다.

<p align="center">
  <img src="docs/assets/slides/page-03.png" alt="수기 운행기록부 14개월치에서 센 병목" width="49%" />
  <img src="docs/assets/slides/page-04.png" alt="군 운전병 복무 경험과 차량 업무 병목 대조" width="49%" />
</p>

## 세 가지 일을 이렇게 바꿨습니다

운행 기록의 작성, 검토, 제출을 나눠서 봤습니다.

<p align="center">
  <img src="docs/assets/slides/page-02.png" alt="작성, 검토, 제출 세 가지 일을 바꾼 방식" width="1000" />
</p>

| 일 | 누가 | 바꾼 방식 | 숫자 |
|---|---|---|---|
| 운행 기록 작성 | 직원 | 계기판 사진 두 장으로 기록 | 예약한 차 기준 출발 4번, 도착 6번 누르면 저장 |
| 운행 기록 검토 | 담당자 | 확인이 필요한 기록만 봄 | 수기 기록부 134줄 가운데 9곳과 3쌍 |
| 운행기록부 제출 | 담당자 | 회사 양식 엑셀로 받음 | 이번 달 운행기록부는 2번 |

## 핵심 경험

### 1. 직원은 사진 두 장으로 기록합니다

예약한 차는 홈에서 바로 출발합니다. 계기판을 찍으면 AI가 누적 주행거리를 읽고, 직원은 숫자가 맞는지만 봅니다. 도착은 사진, 어디, 주유 세 단계입니다.

<p align="center">
  <img src="docs/assets/slides/page-05.png" alt="홈에서 출발까지 화면 흐름" width="49%" />
  <img src="docs/assets/slides/page-06.png" alt="도착 세 단계 화면 흐름" width="49%" />
</p>

### 2. 틀린 값은 저장 전에 그 자리에서 고칩니다

숫자를 못 읽으면 다시 찍거나 바로 입력합니다. 도착 숫자가 출발 숫자보다 작으면 다음으로 넘어가지 않고, 같은 시간에 예약이 있으면 알려 줍니다.

<p align="center">
  <img src="docs/assets/slides/page-07.png" alt="숫자를 못 읽을 때, 값이 거꾸로일 때, 예약이 겹칠 때 화면" width="900" />
</p>

### 3. 예약에 적은 내용이 그대로 운행 기록이 됩니다

날짜와 시간, 차, 목적지를 한 화면에서 고릅니다. 쓸 수 없는 차는 이유와 함께 보이고, 예약한 목적지와 목적은 출발·도착 화면에 미리 들어갑니다.

<p align="center">
  <img src="docs/assets/slides/page-08.png" alt="새 예약과 내 기록 화면" width="900" />
</p>

### 4. 담당자는 확인이 필요한 기록만 봅니다

배차 현황은 차와 시간을 표 한 장으로 보여 주고, 늦은 반납은 그 자리에서 요청합니다. 운행거리는 사진, 앞뒤 운행, 같은 도착지의 평소 거리, 시간 네 가지로 먼저 맞춰 보고 안 맞는 기록만 이유와 숫자를 붙여 올립니다. 담당자가 보낸 요청은 직원 홈의 할 일에 뜨고, 직원은 그 운행 한 건을 고쳐 답합니다.

<p align="center">
  <img src="docs/assets/slides/page-09.png" alt="배차 현황" width="49%" />
  <img src="docs/assets/slides/page-10.png" alt="운행거리 검증 네 가지" width="49%" />
</p>
<p align="center">
  <img src="docs/assets/slides/page-11.png" alt="확인할 것 목록과 운행 상세" width="49%" />
  <img src="docs/assets/slides/page-12.png" alt="담당자 요청을 직원이 처리하는 화면" width="49%" />
</p>

### 5. 운행기록부는 회사 양식 엑셀로 받습니다

화면의 미리 보기와 받은 파일이 같습니다. 차마다 시트 하나로 나오고, 고른 양식의 모든 시트를 파일마다 묶어 받을 수 있습니다. 개인차량 경비 정산서도 같은 방식입니다.

<p align="center">
  <img src="docs/assets/slides/page-13.png" alt="엑셀 미리 보기와 받은 파일" width="49%" />
  <img src="docs/assets/slides/page-14.png" alt="개인차량 정산, 예약 수정과 취소, 차량 목록" width="49%" />
</p>

## AI 사진 읽기

계기판 사진과 주유 영수증을 읽습니다. 원본 사진, AI가 처음 읽은 값, 사람이 확정한 값을 따로 보관합니다. 회사가 준 평가용 계기판 사진 25장은 25장 모두 값이 일치했고(2026-12-21 측정, 판독 시간 중앙값 2.4초), 주유 영수증은 시험용으로 만든 그림 8장으로 확인했습니다. 측정 방법과 기록은 [docs/plan/07-ai.md](docs/plan/07-ai.md)에 있습니다.

<p align="center">
  <img src="docs/assets/slides/page-15.png" alt="계기판 25장 판독 결과와 판독 시간, 영수증 8장" width="49%" />
  <img src="docs/assets/slides/page-16.png" alt="작은 모델 두 개로 숫자를 읽는 실험의 흐름과 학습 지표" width="49%" />
</p>

서비스는 큰 모델이 사진을 한 번에 읽습니다. 숫자 줄을 찾는 모델과 숫자를 읽는 모델 두 개를 공개 계기판 사진으로 따로 학습해 본 실험은 Colab에서 학습과 검증까지 했고, 서비스에는 넣지 않았습니다.

## 구현된 기능

**직원 (휴대폰 · PC)**

- 이름으로 로그인, 예약한 차로 바로 출발, 차 고르기
- 출발·도착 계기판 사진 촬영 또는 앨범에서 고르기, AI 판독, 다시 찍기, 직접 입력
- 도착 3단계(사진 → 출발지·도착지·경유지·목적·프로젝트 → 주유), 나중에 입력
- 주유 영수증 여러 장 읽기, 주유량·금액·카드 구분
- 담당자 요청 처리(그 운행 한 건 수정, 답 남기기), 미입력 기록 채우기
- 법인차량 예약 등록·수정·취소, 겹침 안내, 쓸 수 없는 차와 이유
- 개인차량 등록, 유류비·통행료·주차비 정산, 정산서 엑셀 받기
- 내 기록(법인·개인)

**담당자 (PC)**

- 배차 현황 시간표, 반납 요청, 예약 목록과 취소
- 운행 기록의 확인할 것 모음, 차량별 보기, 운행 상세(사진, 사진에서 읽은 값, 기록 값), 값 수정, 확인 처리
- 기록 없는 구간을 탔을 사람에게 입력 요청
- 회사 양식 엑셀 미리 보기와 내려받기(운행기록부, 개인차량 경비 정산서), 시트별 묶음 받기
- 차량 등록·수정·삭제, 정기검사·보험 만료, 소모품 주기와 정비 이력
- 차량별·이용자별 운영 현황, 차량번호와 일시로 운전자 찾기

## 로컬 실행

Docker로 서버와 화면을 함께 띄웁니다.

```bash
docker-compose up -d --build   # http://localhost:8080
```

화면만 가짜 데이터로 볼 때는 Node와 pnpm으로 띄웁니다.

```bash
pnpm --dir web install
pnpm --dir web dev             # http://localhost:5173
```

- 타입 검사와 빌드: `pnpm --dir web build`
- 가짜 데이터 모드에서 화면 흐름과 판정 점검: `pnpm --dir web check`
- 서버 테스트: `cd server && go test ./...`

AI는 `.env`의 `AI_PROVIDER`로 고릅니다(`local` 사내 LLM, `anthropic`, `mock`). 키가 없으면 가짜 AI(mock)로 동작합니다. 값은 [docs/deploy.md](docs/deploy.md), [docs/local-llm.md](docs/local-llm.md)를 봅니다.

## 배포

배포 주소는 이 공개 저장소에 적지 않고 주최 측에 따로 전달합니다. 띄우는 방법과 환경 구성은 [docs/deploy.md](docs/deploy.md)에 있습니다.

## 기술 스택과 구성

| 영역 | 사용 기술 |
|---|---|
| Web | React 18, TypeScript, Vite 8, React Router 6, lucide-react |
| Server | Go 1.26, SQLite(modernc), excelize(엑셀 양식 출력) |
| AI | 사진 판독 제공자를 설정으로 전환: 사내 LLM(OpenAI 형식), Anthropic API, mock |
| 실행 | Docker Compose, 서버가 화면까지 함께 제공 |

| 폴더 | 내용 |
|---|---|
| `server/` | API: 운행, 예약, 판정 규칙, 엑셀, ERP 연결, 정비, 통계 |
| `web/` | 화면: 직원(휴대폰·PC), 예약, 내 기록, 담당자 |
| `fixtures/` | 가상 시드 데이터 |
| `docs/` | 기획, 규칙, 화면 규약, 조사 |
| `mockups/` | 화면 목업 |

## 문서

- [기획·설계 목록](docs/plan/README.md)
- [최종 범위](docs/plan/17-final-scope.md)
- [기능과 판정 규칙](docs/plan/05-functions.md)
- [AI 사진 읽기와 측정 기록](docs/plan/07-ai.md)
- [수기 운행기록부 관찰](docs/plan/research/logbook-observations.md)
- [화면 규약](docs/ui-conventions.md), [디자인 시스템](docs/design-system.md)
- [배포](docs/deploy.md), [사내 LLM 연결](docs/local-llm.md)
- [협업 가이드](CONTRIBUTING.md)

## 공개 저장소에서 뺀 것

주최 측 안내에 따라 아래는 넣지 않았습니다.

- 주최 측이 준 자료(계기판 사진, 운행기록부 예시, 과제 원문, 디자인 가이드, 회의록, ERP 안내)와 사진 정답표
- 사내 LLM 주소와 Wi-Fi 이름, 클라우드 프로젝트 이름, 배포 주소, 모든 API 키(`.env`는 커밋하지 않음)
- 엑셀 양식의 고객사 목록과 실제 차량번호(가짜 값으로 바꿈)

화면 그림과 시드 데이터의 이름·차량번호는 모두 가상입니다.

## 팀 해커톤을뿌수러왔습니다

강동욱 · 윤연서 · [이교원](https://github.com/kyowon1108) · 이지연

---

<p align="center">
  <strong>직원은 계기판을 찍고, 담당자는 확인이 필요한 기록만 봅니다.</strong>
</p>
