# v2 운전자 핵심 흐름 목업

docs/plan/06-screens.md의 SCR-D01, D02, D03, D05, D09를 상태별로 그렸습니다. 기준 폭은 휴대폰(390)이고, 데스크톱(1440)에서도 깨지지 않게 맞췄습니다.

- 차 앞: 고르기 → (필요할 때만) 찍기 → 저장. 숫자는 큰 글씨 하나만 보입니다.
- 책상: 정리하기 한 화면에 카드 여러 장. 카드마다 사진, 큰 숫자, 도착지, 들른 곳, 주유가 있습니다.

그리기: 저장소 루트에서 `./mockups/_kit/render.sh both mockups/driver/<파일>.html`을 실행합니다. 긴 화면은 `MH=`와 `DH=`를 줍니다(아래 표의 높이).

| 파일 | 화면 | 상태 | 쓴 문구 ID | 그릴 높이(MH / DH) |
| --- | --- | --- | --- | --- |
| 01-home-ready.html | SCR-D01 홈 | ① 운행 전. 주요 버튼 "운행 시작" | 10.6 7번 인사 | 860 / 900 |
| 01b-home-driving.html | SCR-D01 홈 | ② 운행 중. 운행 카드에 "도착 기록", "운행 취소" | 10.6 3번 인사 | 920 / 900 |
| 01c-home-to-tidy.html | SCR-D01 홈 | ③ 정리할 기록 3건. 한 건은 읽는 중 | V2-57, V2-58, V2-22 | 1092 / 900 |
| 01d-home-fill-request.html | SCR-D01 홈 | ④ 다음 운행 출발값으로 닫혀 보완 요청. 정리할 기록 2건도 함께 | V2-56, V2-05, V2-22 | 1214 / 900 |
| 02-select-ready.html | SCR-D02 차 고르기 | ① 사진 없이 출발. 큰 출발값, 글자 버튼 "계기판 찍기", 돌아오는 날 | V2-01 | 1162 / 900 |
| 02b-select-photo-needed.html | SCR-D02 차 고르기 | ② 출발 사진이 필요함. 버튼 위 이유 한 줄, 버튼 "계기판 찍기" | V2-27 | 1008 / 900 |
| 02c-select-prev-open.html | SCR-D02 차 고르기 | ③ 앞 운행이 열려 있는 차 | V2-02 | 1096 / 900 |
| 02d-select-trip-away.html | SCR-D02 차 고르기 | ④ 출장 중인 차를 고름. 확인 창 | V2-35, V2-29 | 996 / 900 |
| 02e-select-empty.html | SCR-D02 차 고르기 | ⑤ 쓸 수 있는 차가 없음 | (새 문구) | 844 / 900 |
| 03-start-photo-reading.html | SCR-D03 출발 계기판 | ① 찍은 직후 읽는 중. 저장 버튼 켜짐 | V2-27, HINT-01, V2-26 | 844 / 900 |
| 03b-start-photo-read.html | SCR-D03 출발 계기판 | ② 값을 읽음. 사진에 읽은 자리 표시 | V2-27, HINT-01 | 844 / 900 |
| 03c-start-photo-trip.html | SCR-D03 출발 계기판 | ③ 구간 거리 화면이 찍힘 | V2-27, CAP-13 | 844 / 900 |
| 05-end-reading.html | SCR-D05 도착 기록 | ① 찍은 직후 읽는 중. 버튼 켜짐 | HINT-02(앞부분), V2-21, V2-26 | 1062 / 900 |
| 05b-end-read.html | SCR-D05 도착 기록 | ② 값을 읽음. 읽은 자리 표시, 큰 숫자, 출발과 이번 거리, 도착지 비움 | HINT-02, V2-21 | 1010 / 900 |
| 05c-end-unclear.html | SCR-D05 도착 기록 | ③ 숫자가 또렷하지 않음 | CAP-11, V2-21 | 1052 / 900 |
| 05d-end-fail.html | SCR-D05 도착 기록 | ④ 판독 실패 | CAP-15, HINT-02(앞부분), V2-21 | 1106 / 946 |
| 05e-end-lower.html | SCR-D05 도착 기록 | ⑤-가 읽은 값이 이어받은 출발값보다 작음 | V2-08, V2-21 | 1072 / 916 |
| 05f-end-fix-start.html | SCR-D05 도착 기록 | ⑤-나 "출발값 고치기"로 출발값 칸을 연 상태(FR-105) | HINT-02, VAL-06, V2-21 | 1132 / 968 |
| 09-tidy.html | SCR-D09 정리하기 | ① 카드 3장. 사진, 큰 숫자, 주행거리, 미리 채운 도착지, 들른 곳, 주유 | V2-22, HINT-02, LOC-06 | 1618 / 1728 |
| 09b-tidy-mixed.html | SCR-D09 정리하기 | ② 판독 실패 카드와 읽는 중 카드가 섞임 | V2-22, HINT-02, V2-23, LOC-06 | 1826 / 1734 |
| 09c-tidy-empty.html | SCR-D09 정리하기 | ③ 빈 상태 | V2-25 | 844 / 900 |

버튼 이름(운행 시작, 다녀온 기록, 개인차량 기록, 정리하기, 채우기, 이 차로 출발, 계기판 찍기, 출발 저장, 도착 저장, 정리 저장, 출발값 고치기, 들른 곳 추가, 주유 기록, 다시 찍기, 직접 입력)은 06-screens.md 2절 버튼 표와 화면 규약 3장에 있는 그대로 씁니다.

## 표에 없는 문구

| 자리 | 문구 | 이유 |
| --- | --- | --- |
| 홈 묶음 제목(보완 요청) | 채울 도착 기록 {N}건 | V2-05는 인사 보조 줄로 쓰고(06-screens 5-1), 묶음에는 V2-22와 같은 꼴의 제목만 둡니다 |
| 차 고르기 빈 상태 | 지금 쓸 수 있는 차가 없습니다 | 화면 규약 2장 빈 상태 꼴(가운데 한 줄 + 다음 행동 버튼 "예약하기") |
| 정리하기 도착지 도움말 | 예약 목적지입니다. | 예약에서 가져와 미리 채운 경우. 직전 운행 도착지(LOC-06)와 출처를 구분합니다 |
| 홈 목록 줄 보조 글자 | 도착지 없음 | 정리할 기록, 채울 기록 줄에서 비어 있는 칸을 짧게 알립니다 |

## screen.css

mockups/hackathon-driver/screen.css를 복사하고 아래 "v2 추가" 부분을 붙였습니다. 색과 그림자는 토큰만 씁니다.

- 껍데기: `drv-shell`, `drv-topbar`(640 이상에서만 보임), `drv-only-mobile`, `tab-topbar`, `tabbar`, `has-tabs`
- 홈: `home-head`, `home-hello`, `home-grid`/`home-main`/`home-side`, `home-start`, `home-card`, `home-tiles`, `grp-fill`/`grp-tidy`/`grp-recent`(휴대폰 순서용), 목록 줄 `lrow-*`
- 차 고르기: `sel-who`, `choice.is-busy`, `choice-reason`, `start-odo`, `input-picker`, `empty-block`, 휴대폰 아래 시트(`.modal`)
- 계기판 화면: `reason-line`, `hint-row`, `odo-box`/`odo-box-label`(읽은 자리), `odo-panel`, `odo-panel-stack`, `split`/`split-col`(데스크톱 두 단), `extra-row`
- 정리하기: `tidy-count`, `tidy-card`, `tidy-head`, `tidy-body`(사진 | 숫자), `tidy-body-wide`(판독 실패 카드는 사진을 크게), `tidy-photo`, `tidy-num`, `tidy-rest`
