# v2 운전자 보조 화면 목업

[docs/plan/06-screens.md](../../docs/plan/06-screens.md)의 SCR-D04, D06, D07, D08을 상태와 예외별로 나눠 그렸습니다. 가짜 데이터만 씁니다. 오늘은 2026-12-18(금)로 둡니다.

그리기: 저장소 맨 위에서 `./mockups/_kit/render.sh both mockups/driver-more/<파일>.html`을 돌립니다. 화면이 길면 `MH=2300`(모바일)이나 `DH=1300`(데스크톱)을 붙입니다.

| 파일 | 화면 | 상태 | 쓴 문구 |
| --- | --- | --- | --- |
| 04-trip-multiday.html | SCR-D04 운행 중 | 며칠짜리 출장: 들른 곳 3곳, 주유 2건, 돌아오는 날 + "바꾸기" | — |
| 04b-trip-empty.html | SCR-D04 운행 중 | 빈 상태: 들른 곳·주유 패널에 제목과 보조 버튼만 | — |
| 04c-trip-return-change.html | SCR-D04 운행 중 | 돌아오는 날 바꾸기(FR-125): 달력 시트, 지난 날은 끔 | — |
| 04d-fuel-receipt-fail.html | SCR-D04 → 주유 기록 | 영수증을 못 읽음: 사진 아래 한 줄, 칸은 비워 둠 | RCP-03 |
| 06-quick-trip.html | SCR-D06 다녀온 기록 | 기본: 차, 사진, 자주 가는 곳 + 목적지, 출발 시각 "1시간 전" | HINT-02 |
| 06b-quick-trip-open-trip.html | SCR-D06 다녀온 기록 | 그 차에 열린 운행이 있음(POL-214): 출발값 칸을 엶 | V2-31, HINT-02 |
| 06c-quick-trip-start-check.html | SCR-D06 다녀온 기록 | 출발 사진 조건에 걸림(POL-214): 출발값 칸을 엶 | V2-32, HINT-02 |
| 06d-quick-trip-disabled.html | SCR-D06 다녀온 기록 | 비활성: 사진·목적지가 비어 "기록 저장"이 꺼짐 | CAP-01, FLD-01 |
| 07-personal-pick.html | SCR-D07 개인차량 기록 | 구간 고르기 + 9일 고르기, 총 거리, 예상 정산, "9일 저장" | — |
| 07b-personal-no-route.html | SCR-D07 개인차량 기록 | 빈 상태: 구간이 없어 구간 만들기부터, 버튼 꺼짐 + 버튼 위 이유 | — |
| 07c-personal-route-far.html | SCR-D07 개인차량 기록 | 편도 거리가 도로 거리와 크게 다름(저장 가능) | V2-11 |
| 07d-personal-dup-days.html | SCR-D07 개인차량 기록 | 이미 기록이 있는 날(3일·11일)이 섞임(저장 가능) | V2-13 |
| 08-records.html | SCR-D08 내 기록 | 법인차량 12월: 보완이 필요한 운행이 맨 위, 며칠짜리 운행은 "출발 ~ 도착" | V2-06, VAL-05, EXP-01 |
| 08b-fill.html | SCR-D08 → 도착 기록 보완 | 닫힌 운행 보완(FR-112): 도착 누적 주행거리는 읽기 전용 | V2-19 |
| 08c-fill-error.html | SCR-D08 → 도착 기록 보완 | 도착지가 비고 도착 시각이 다음 운행보다 늦음: 버튼 꺼짐 | V2-19, FLD-01, V2-61 |
| 08d-export.html | SCR-D08 내 기록 | 11월을 골라 기록부를 만드는 중(FR-154) | EXP-01 |
| 08e-empty.html | SCR-D08 내 기록 | 빈 상태: EMP-01 + "운행 시작", 받기 버튼 대신 한 줄 | EMP-01 |

## 달력 표시

여러 날을 고르는 달력(07)과 돌아오는 날 달력(04c)은 아래처럼 색이 아닌 표시로도 나눕니다.

- 고른 날: 칸 전체를 채움(모양) + `aria-pressed="true"`.
- 기록이 있는 날: 숫자 아래 점(모양) + `aria-label`에 "기록 있음".
- 오늘: 칸 테두리(모양) + `aria-label`에 "오늘". 오늘을 고르면 채운 칸 안쪽에 흰 테두리를 한 겹 더 둡니다.
- 고를 수 없는 날(04c의 지난 날): 흐리게 + `disabled`.
- 칸 크기: 모바일 폭 44px 이상 × 높이 48px, 데스크톱 높이 52px.

## 이 폴더에서 더한 것

`screen.css`는 `mockups/hackathon-driver/screen.css`를 복사하고 v2 보조 화면에 필요한 클래스만 더했습니다. 색과 그림자는 tokens.css 변수만 씁니다. 폭 640·1024 기준은 `mockups/driver/`와 맞췄습니다.
