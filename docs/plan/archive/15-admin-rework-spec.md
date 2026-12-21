# 15. 관리자 화면 재구성 명세 (배차 현황 · 운행 확인 · 차량별 장부 · 월말 제출)

> 17-final-scope.md 로 대체됨(2026-12-21). 기록으로만 둠. 지금 기준은 [17-final-scope.md](../17-final-scope.md).

하네스 단계: D. 화면의 요소·상태·예외는 [review/admin-dispatch-review-round2-antigravity.md](../review/admin-dispatch-review-round2-antigravity.md)의 "(d) 구현자용 최종 화면 명세"를 그대로 따릅니다. 이 문서는 그 위에 **범위, 정한 값, 서버와 화면이 주고받는 모양**을 정합니다. 표기는 [13-display-rules.md](../13-display-rules.md), 화면의 쓰임은 [14-screen-map.md](../14-screen-map.md)입니다. 셋이 다르면 이 문서 → 13 → 2차 검토 순서로 따릅니다.

## 1. 범위

| 넣음 | 뺌(다음) |
| --- | --- |
| 메뉴 재편: 배차 현황 · 운행 확인 · 차량별 장부 · 월말 제출 · 차량·정비 · 통계 + 아래쪽 [운전자 찾기] · 설정 · 들어온 사람 · [나가기] | 주간 보기, 단축키, 24시간 펼치기 |
| 배차 현황(일간 07~22시 타임테이블 12줄, 요약 5칸, 지금 상태 칸, 오늘 처리할 일, 예약 목록 탭, 새 예약, 상세 패널) | 대리 출발, 예약 없는 출발의 자동 연결 후보 |
| 운행 확인(법인·개인 탭, 얇은 거르기 줄, 9칸 표, 선택 막대가 거르기 줄을 대신함) | 계기판 대조 팝오버 |
| 차량별 장부(차량 목록, 9칸 장부, 기록 없는 구간 사이 줄, 사유 확인, 이 차 마감·마감 해제) | 12대 한꺼번에 마감 |
| 월말 제출(마감 진척 한 줄, 왼쪽 세로 목록, 실제 표, 미마감 포함 시 확인 창) | |
| 운행 상세(값 비교 표 하나, 사진 덧그림 없음, 마감된 달 잠금) | |
| 차량·정비, 통계, 설정, 운전자 찾기의 보완 요약 항목 | |

들어온 사람 표시는 지금 구현(`currentAdmin()`, [나가기] → `/login?as=admin`)을 유지합니다. 2차 검토의 `운전자 화면` 링크는 두지 않습니다.

## 2. 정한 값 `[가정]`

| 항목 | 값 |
| --- | --- |
| 줄 순서 | 차량 관리 표와 같은 고정 순서(서버가 주는 순서) |
| 돌아오는 날만 있는 여러 날 운행의 반납 예정 시각 | 그 날 18:00 |
| 미출발 | 예약 시작 뒤 30분이 지났는데 그 예약으로 출발한 운행이 없음 |
| 지연 | 반납 예정 시각이 지났고 도착 기록이 없음 |
| 기록 없는 구간 | 앞 운행의 도착값과 다음 운행의 출발값 차이가 1km 이상(지금 판정과 같음) |
| 세는 범위 | 기본 법인차량. 월은 출발일, 취소 제외 |
| 마감 조건 | 앞 달이 마감(또는 운행 0건), 운행 중 0, 불일치 0, 확인 대기 0, 확인 안 한 기록 없는 구간 0, 도착값·도착지 빈 운행 0 |
| 운행 0건인 차 | 상태 `empty`. 마감 분모에서 뺌(`마감 3/11대`가 아니라 운행 있는 차만 셈) |

## 3. 서버 응답 모양

시각은 모두 `+09:00` ISO. 화면 글자는 화면이 만듭니다(서버는 낱말이 아니라 값과 코드를 줌). 예외: `reasonWord`.

### 3.1 운행 목록 항목에 더하는 것

`GET /api/admin/trips` 항목과 운행 상세에 다음을 더합니다.

| 필드 | 뜻 |
| --- | --- |
| `reasonWord` | 가장 무거운 이유의 낱말(13-display-rules 4.10). 예: `누적거리 역전`, `기록 없는 구간 43km`, `직접 입력`, `값 수정`, `도착 기록 없음`, `정리 안 됨 3일`, `평소보다 김(약 46km)`, `장거리 812km`, `다음 값으로 마무리`, `시간 겹침`. 없으면 `""` |
| `reasonMore` | 나머지 이유 수(0 이상) |
| `monthClosed` | 그 차의 그 달(출발일 기준)이 마감됐는지 |
| `prevEnd` | 상세에만. 직전 운행의 `{ odo, endedAt, employeeName }` 또는 `null` |

`GET /api/admin/trips`와 `GET /api/admin/overview`는 `kind=corporate|personal`을 받고 기본은 `corporate`입니다. 통계·엑셀 미리 보기의 `확인 대기`도 같은 함수로 셉니다.

### 3.2 배차 현황 `GET /api/admin/dispatch?date=YYYY-MM-DD`

```json
{
  "date": "2026-12-21",
  "now": "2026-12-21T09:40:00+09:00",
  "summary": { "late": 2, "notStarted": 0, "inUse": 1, "scheduled": 4, "returned": 3 },
  "vehicles": [
    {
      "vehicleId": "V05", "model": "아이오닉 5", "plateNo": "56다7890",
      "legalAlert": { "level": "due", "label": "정기검사", "date": "2026-12-28" },
      "maintenance": false,
      "bars": [
        {
          "id": "T31", "tripId": "T31", "reservationId": "R12",
          "state": "late",
          "startAt": "2026-12-19T11:00:00+09:00",
          "endAt": null,
          "plannedEndAt": "2026-12-19T15:00:00+09:00",
          "employeeId": "E04", "employeeName": "최도윤", "department": "품질팀",
          "destination": "평택 사업장",
          "overlap": false
        }
      ],
      "gaps": [ { "afterTripId": "T02", "beforeTripId": "T07", "km": 43, "at": "2026-12-21T14:00:00+09:00" } ],
      "status": {
        "kind": "late",
        "at": "2026-12-19T15:00:00+09:00",
        "employeeName": "최도윤",
        "lateMinutes": 2560,
        "tripId": "T31", "reservationId": "R12",
        "next": { "startAt": "2026-12-21T11:00:00+09:00", "employeeName": "한서진" },
        "requestedAt": null
      }
    }
  ],
  "todos": [
    { "kind": "late", "at": "2026-12-19T15:00:00+09:00", "lateMinutes": 2560,
      "vehicleId": "V05", "model": "아이오닉 5", "plateNo": "56다7890",
      "employeeId": "E04", "employeeName": "최도윤", "department": "품질팀",
      "place": "평택 사업장", "tripId": "T31", "reservationId": "R12", "requestedAt": null }
  ]
}
```

- `bars[].state`: `scheduled`(예약, 출발 전) · `in_use` · `returned` · `returned_untidy`(도착했지만 도착지가 빔) · `late` · `not_started`. 취소된 예약은 넣지 않음. 운행으로 이어진 예약은 운행 막대 하나만(`reservationId`를 같이 줌).
- 막대는 선택한 날과 겹치는 것만. `startAt`·`endAt`은 실제 시각(하루 밖일 수 있음, 화면이 잘라 그림). `endAt`이 `null`이면 운행 중·지연. `plannedEndAt`은 예약 끝 또는 돌아오는 날 18:00.
- `overlap`: 같은 차의 다른 막대와 시간이 겹침.
- `legalAlert.level`: `overdue` | `due`. 없으면 `null`.
- `status.kind`: `late` | `not_started` | `no_arrival`(다음 사람이 이미 탔는데 앞 운행에 도착값 없음) | `in_use` | `returned` | `returned_untidy` | `maintenance` | `last_return` | `none`. 한 줄에 가장 급한 것 하나(이 순서). `at`은 그 상태의 기준 시각(지연은 반납 예정, 운행 중은 출발, 반납은 도착).
- `requestedAt`: 그 운행·예약에 열린 기록 요청이 있으면 그 시각.
- `todos`: 지연 → 미출발 → 도착값 없음 순, 최대 20건(화면은 5건까지 그림).
- 선택한 날이 오늘이 아니면 `status`는 그 날 끝 기준이 아니라 **지금 기준**으로 주고, `summary`는 그 날의 막대로 셉니다.

### 3.3 차량별 장부

`GET /api/admin/ledger?month=YYYY-MM`

```json
{
  "month": "2026-12", "closedCount": 3, "totalCount": 9,
  "vehicles": [
    { "vehicleId": "V01", "model": "K5", "plateNo": "12가3456",
      "tripCount": 3, "waiting": 2, "gaps": 1, "state": "todo" }
  ]
}
```

- `state`: `todo`(남은 일 있음) · `closable` · `closed` · `empty`. `totalCount`는 `empty`를 뺀 수.
- 순서: 서버가 `todo` → `closable` → `closed` → `empty`, 같은 상태 안에서는 차량 고정 순서로 줌.

`GET /api/admin/ledger/{vehicleId}?month=YYYY-MM`

```json
{
  "vehicleId": "V01", "model": "K5", "plateNo": "12가3456", "month": "2026-12",
  "state": "todo", "closable": false,
  "blockers": [ { "code": "waiting", "count": 2 }, { "code": "gap", "count": 1 } ],
  "closedAt": null, "closedByName": "",
  "summary": { "doneTrips": 2, "km": 100, "confirmed": 1, "gapCount": 1, "gapKm": 43, "lastOdo": 25143 },
  "rows": [
    { "type": "trip", "trip": {
        "id": "T01", "startedAt": "…", "endedAt": "…", "status": "completed",
        "employeeName": "한서진", "department": "영업1팀",
        "origin": "용인 본사", "destination": "평택 사업장", "usage": "general",
        "startOdo": 25000, "endOdo": 25058, "distanceKm": 58,
        "verdict": "ok", "reasonWord": "", "reasonMore": 0, "reviewStatus": "confirmed" } },
    { "type": "gap", "afterTripId": "T01", "beforeTripId": "T02",
      "fromOdo": 25058, "toOdo": 25101, "km": 43,
      "reservation": { "id": "R03", "employeeId": "E05", "employeeName": "이수아", "department": "기술지원팀" },
      "requestedAt": null,
      "ack": null }
  ]
}
```

- `rows`는 출발 시각 오름차순. 기록 없는 구간은 두 운행 사이에 끼움. 그 달 첫 운행 앞의 구간(앞 달 마지막 도착값과의 차이)도 넣음(`afterTripId`는 앞 달 운행).
- `blockers[].code`: `prev_month` · `in_use` · `mismatch` · `waiting` · `gap` · `missing`(도착값·도착지 빔). `closable`은 `blockers`가 비었을 때 참.
- `ack`: `{ "reason": "…", "byName": "박민재", "at": "…" }`.

바꾸는 요청(모두 `employeeId` = 관리자):

| 요청 | 본문 | 결과 |
| --- | --- | --- |
| `POST /api/admin/ledger/{vehicleId}/close` | `{ month, employeeId }` | 장부 응답. 조건이 안 되면 `409 NOT_CLOSABLE` + `blockers` |
| `POST /api/admin/ledger/{vehicleId}/reopen` | `{ month, employeeId, reason }` | 장부 응답. `reason` 없으면 `400`(field `reason`). 뒤 달이 마감돼 있으면 `409 NEXT_MONTH_CLOSED` |
| `POST /api/admin/ledger/{vehicleId}/gaps/ack` | `{ month, afterTripId, beforeTripId, reason, employeeId }` | 장부 응답. `reason` 없으면 `400` |

마감된 달의 운행은 운전자·관리자 모두 고칠 수 없음: `409 MONTH_CLOSED`(메시지: `마감된 달의 운행입니다. 차량별 장부에서 마감을 해제한 뒤 고쳐 주세요.`). 확인 되돌리기도 같음.

### 3.4 월말 제출

`GET /api/admin/export/preview`의 법인 양식 응답 `sheets[]`에 `vehicleId`, `ledgerState`(`todo`·`closable`·`closed`·`empty`)를 더하고, 맨 위에 `closedCount`, `totalCount`를 더합니다. `warnings[]`는 `{ code, count, kind }` 객체로 통일합니다(`code`: `waiting` · `no_destination` · `gap`).

### 3.5 가짜 데이터

화면의 `?mock` 모드는 위와 같은 모양을 `web/src/api/`의 가짜 데이터로 돌려줍니다. 시연용 운행(서버 `scenarios_*.go`, 화면 `flowFixtures.ts`)은 다음이 한 화면에 보이게 합니다: 지연 2대(예약 있는 것 1, 없는 것 1), 운행 중 1대(여러 날), 오늘 예정 3~4건, 오늘 반납 2~3건(하나는 도착지 없음), 기록 없는 구간 1건, 마감된 차 2~3대, 마감 가능한 차 1대.

## 4. 작업 묶음

| 묶음 | 범위 | 하는 일 |
| --- | --- | --- |
| R-S 서버 | `server/**`, `docs/plan/09-api.md` | 3장 전부, 테스트(같은 달 숫자 일치, 마감 조건, 마감된 달 잠금, 배차 상태 6가지, 예약 없는 지연), 시연 데이터 |
| R-A 화면 | `web/src/pages/admin/**`, `web/src/api/**`, `web/src/components/**`, `web/src/styles/**`, `web/src/format.ts`, `web/src/messages.ts`, `docs/ui-conventions.md`, `docs/plan/06-screens.md` | 2차 검토 (d) 화면 1~5와 보완 요약, 13-display-rules의 표기 함수, 가짜 데이터, 화면 점검 항목 |

## 5. 받아들일 기준

- 1440×900에서 배차 현황이 스크롤 없이 12줄 + 요약 + 처리할 일까지 보임.
- 메뉴 숫자, 운행 확인의 확인 대기, 장부의 남은 일 합, 월말 제출의 확인 대기, 통계의 확인 대기가 같은 달·법인 기준으로 같음.
- 사진 위에 덧그린 글자·테두리가 없음. 값 비교 표는 하나.
- 줄을 골라도 합계 줄·아래 막대가 줄을 가리지 않음.
- 빈 값이 `· - ·`로 보이는 곳이 없음.
- 서버 테스트, `pnpm --dir web build`, `pnpm --dir web check` 통과.
