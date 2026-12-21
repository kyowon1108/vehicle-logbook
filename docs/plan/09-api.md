# 09. 서버 API 변경 (v2 운행 흐름)

[05-functions.md](05-functions.md)와 [06-screens.md](06-screens.md)를 서버에 옮기면서 바뀌거나 새로 생긴 API입니다. 화면 작업자는 이 문서만 보고 v2 화면을 붙일 수 있어야 합니다. 해커톤 판의 API 정의는 [docs/archive/hackathon/planning/api-contract.md](../archive/hackathon/planning/api-contract.md)에 그대로 있고, 여기에 없는 엔드포인트와 필드는 바뀌지 않았습니다 `[관찰]` (server/internal/api).

- 시각은 모두 KST, `2006-01-02T15:04:05+09:00` 형식입니다. 날짜만 쓰는 칸(`returnDate`)은 `YYYY-MM-DD`입니다.
- 오류 본문은 지금과 같은 `{code, message, field?}`이고, 이 문서에서 몇 가지 칸(`prevTrip`, `conditions`, `trip`)이 더해집니다.
- 이 문서는 필드 이름과 코드 값을 그대로 적습니다. 화면 문구는 06-screens.md의 ID(V2-xx)를 가리킵니다. 최종 범위 기준은 [17-final-scope.md](17-final-scope.md)를 따릅니다.

## 1. 한눈에 보기

| 엔드포인트 | 무엇 | 관련 |
| --- | --- | --- |
| `GET /api/vehicles/{id}/start-check` | 새로 생김. 이 차로 지금 출발하면 사진이 필요한지, 이유, 이어받을 출발값, 앞 열린 운행 | POL-201, FR-101, FR-102, FR-121, FR-126 |
| `POST /api/trips/start` | 바뀜. 사진 없는 출발(이어받기), 사진만으로 출발, 돌아오는 날, 앞 운행 닫기, 409 재검사 | FR-101, FR-102, FR-106, POL-202, POL-212 |
| `POST /api/trips/{id}/end` | 바뀜. `employeeId` 필수(소유자 검사), 사진만으로 도착, 출발값 바로잡기, 들른 곳·주유 목록 | FR-105, FR-106, FR-122, FR-123 |
| `POST /api/trips` | 바뀜. 다녀온 기록. 중복 저장 방지가 붙음 | FR-141, POL-214, NFR-405 |
| `PATCH /api/trips/{id}` | 새로 생김. 운행 중 들른 곳·주유·돌아오는 날 바꾸기, 본인 운행 출발·도착 일시 고치기 | FR-115, FR-122, FR-123, FR-125 |
| `GET /api/trips/organize` | 새로 생김. 내 정리할 기록과 보완할 기록 | FR-108, FR-112 |
| `POST /api/trips/organize` | 새로 생김. 여러 건 정리 저장(출발·도착 일시 수정 포함, 일부만 실패할 수 있음) | FR-108, FR-105, FR-115, V2-44 |
| `POST /api/trips/{id}/supplement` | 새로 생김. 다음 값으로 닫힌 운행을 앞 사용자가 보완(출발·도착 일시 수정 포함) | FR-112, FR-115, POL-209 |
| `POST /api/admin/trips/{id}/close` | 새로 생김. 담당자가 열린 운행 닫기 | FR-113, V2-18, V2-48 |
| `POST /api/odometer/extract` | 바뀜. `wait=false`(기다리지 않음), `replaces`(다시 찍기) | NFR-407, FR-107 |
| `GET /api/photos/{id}/reading` | 새로 생김. 사진 판독 상태 조회 | NFR-407, FR-109 |
| `POST /api/photos/{id}/reading/cancel` | 새로 생김. 화면이 포기한 판독 멈추기 | NFR-407 |
| `GET /api/config/reading` | 새로 생김. 판독 시간 값(한 곳에서 정함) | NFR-407 ④ |
| `GET`/`PUT /api/admin/settings` | 바뀜. 출발 사진 정책, 조건부 시간, 하루 장거리 기준, 정리 기한 | FR-114, DR-309 |
| `GET /api/trips` | 바뀜. `organizeStatus` 필터 | SCR-A01 |
| `PATCH /api/admin/trips/{id}` | 동작 보충. 누적 주행거리와 출발·도착 일시(`startedAt`·`endedAt`) 수정 및 앞뒤 운행 재판정. 이어받은 출발값을 고치면 처음 값을 남김 | FR-105, FR-115, POL-209 |
| `POST /api/trips/{id}/cancel` | 동작 보충. `employeeId` 필수(소유자 검사). 앞 운행을 닫은 운행을 취소하면 앞 운행에 V2-37 | POL-202 |
| `GET /api/trips/export` | 바뀜. 검토용 목록(`form=review`), 차량·사람·부서 여러 개 고르기, POL-213 파일 이름(14절) | FR-151~155, POL-207, POL-213 |
| `GET /api/trips/export/preview` | 새로 생김. 같은 질의로 파일에 들어갈 건수·시트·첫 줄(14절) | FR-152, EXP-01, V2-45 |
| `GET`/`POST /api/employees/{employeeId}/routes`, `DELETE …/routes/{routeId}` | 새로 생김. 개인차량 구간 목록(16절) | FR-131, FR-134, POL-206 |
| `POST /api/trips` + `route` | 새로 생김. 개인차량 구간 거리 운행 한 건(16절) | FR-132, FR-133, POL-206 |
| `GET /api/admin/who-drove` | 새로 생김. 시각·차량으로 그 시각 운전자·예약 찾기(17.2절) | WP-S S2 |
| `POST /api/admin/record-requests`, `GET /api/record-requests`, `GET /api/admin/record-requests` | 새로 생김. 기록 요청 묶기·조회·자동 닫힘(17.3절) | WP-S S3 |
| `GET /api/admin/overview` | 새로 생김. 월 현황(건수·확인 대기·기록 요청 대상·기록 공백·반납 지연·나가 있는 차·차량별·사람별, 17.4절) | WP-S S4 |
| `GET /api/stats`, `GET /api/trips/export/preview` | 바뀜. `basis`·`trips`·`review`·`gaps` 기준 통일, 시트별 실제 표(`table`)와 점검 줄(`warnings`) 추가(17.4~17.5절) | WP-S S4, S5 |
| `GET /api/maintenance/alerts` | 바뀜. 항목별 `group`(`legal` · `consumable` · `unknown_base`)과 소모품 `dueDateEstimate` 추가(15.1·17.6절) | WP-S S6 |
| `GET /api/admin/trips`, `GET /api/admin/trips/{id}`, `GET /api/trips/{id}` | 새로 생김·바뀜. `kind=corporate\|personal`(기본 `corporate`), `month=YYYY-MM`, 비알림 기준 `reasonWord`·`reasonMore`, 상세 전용 `prevEnd`(18.1절) | 17-final-scope 2.3·3.1 |
| `GET /api/admin/overview` | 바뀜. `kind` 기본값을 `corporate`로 고정, `info` 판정과 미출발을 경고·확인 대기에서 제외(17.4·18.1절) | 17-final-scope 2.2·3.1 |
| `GET /api/admin/dispatch` | 새로 생김. 법인차량 하루 배차 시간표(`bars`, `gaps`), 실시간 상태(`status`), 긴급 처리 목록(`todos`). 미출발(`not_started`)은 지연 경고 집계에서 제외(18.2절) | 17-final-scope 2.2·6 |
| `GET /api/admin/ledger`, `GET /api/admin/ledger/{vehicleId}` | 새로 생김. 월별 차량별 보기 목록(`state`: `todo`·`done`·`empty`, `confirmed`)과 차량 한 대 보기(`rows`, `remaining`, 평소 거리 `usualDistanceKm`)(18.3절) | 17-final-scope 2.3·3.3 |
| `POST /api/admin/ledger/{vehicleId}/gaps/ack` | 새로 생김. 5km 초과 기록 없는 구간 넘기기(`reason` 선택, 18.3절) | 17-final-scope 2.3·6 |
| `GET /api/admin/export`, `GET /api/admin/export/preview` (`GET /api/trips/export/preview`) | 별칭·바뀜. 시트별 `vehicleId`·`waiting`, `warnings: [{code, count, kind}]`(내려받기를 막지 않음) 통일(18.4절) | 17-final-scope 2.4 |

저장하는 POST(`/api/trips/start`, `/api/trips/{id}/end`, `/api/trips`, `/api/trips/organize`, `/api/reservations`)는 모두 요청 ID(`X-Request-Id` 머리글 또는 본문 `requestId`)를 받습니다. 멱등 키는 작업 이름·요청 ID에 더해 정규화된 요청 본문 해시(`employeeId` 포함)까지 묶으므로 다른 사용자나 다른 본문 요청과 응답이 섞이지 않습니다. 같은 키로 다시 보내면 처음 성공한 응답을 그대로 돌려주고 `Idempotent-Replay: true` 머리글을 붙입니다. 요청 ID 기록은 저장소에 24시간 남아 서버를 다시 켜도 유지됩니다(NFR-405). 첫 요청이 실패하거나 예외가 나면 기록이 남지 않고 대기 잠금이 즉시 풀리므로, 그동안 같은 키로 기다리던 요청 중 하나만 다시 처리하고 나머지는 그 응답을 받습니다.

## 2. 운행(Trip)에 더해진 필드

기존 필드는 이름과 뜻이 그대로입니다. 단, `startOdo`가 비어 있을 수 있게 되었습니다(5절).

| 필드 | 타입 | 뜻 |
| --- | --- | --- |
| `startOdo` | number \| null | 출발 누적 주행거리. 사진만으로 출발했고 판독이 끝나지 않았거나 실패하면 `null` |
| `startOdoSource` | string | `carried`(이어받음), `photo`(출발 사진), `manual`(직접 입력), `route`(개인차량 구간 거리. 출발값·도착값이 `null`, 16절) (DR-301) |
| `startOdoCarried` | number \| null | 이어받은 출발값을 고쳤을 때 처음 이어받은 값(V2-40). 고치지 않았으면 `null` |
| `endOdoSource` | string | `photo`, `manual`, `next_start`(다음 출발값으로 닫음), `admin`(담당자가 닫음), `route`(구간 거리, 16절). 도착 전이면 `""` (DR-302) |
| `route` | object | 구간 거리 운행에만 있음 `{routeId, oneWayKm, roundTrip}`. `routeId`는 고른 구간 ID 또는 `null`. 다른 운행에는 이 칸이 없음(16절, POL-206) |
| `startReading` | string | 출발 사진 판독을 이 운행에 반영한 상태: `""`(사진 없음), `pending`(읽는 중), `done`, `failed` |
| `endReading` | string | 도착 사진의 같은 값 |
| `closedBy` | object \| null | 다음 출발값이나 담당자가 닫았을 때 `{employeeId, employeeName, at, reason, tripId}`. `tripId`는 닫은 근거가 된 다음 운행(`next_start`일 때만), `reason`은 담당자가 적은 사유(`admin`일 때만) |
| `closeBlock` | object \| null | 다음 운행이 이 운행을 닫으려 했지만 못 닫았을 때 `{tripId, code, startOdo, startedAt}`. `code`는 `start_smaller`(V2-07), `start_not_later`(V2-39) |
| `objection` | object \| null | 앞 사용자가 남긴 이의 `{employeeId, employeeName, reason, at}` (V2-38) |
| `supplementedAt` | string \| null | 앞 사용자가 보완을 저장한 시각 |
| `needsSupplement` | boolean | 다음 출발값으로 닫혔고 앞 사용자가 아직 보완하지 않음(홈의 V2-05 묶음) |
| `stops` | string[] | 들른 곳, 순서대로(도착지는 넣지 않음). 열 곳까지. 늘 배열 |
| `fuels` | Fuel[] | 주유 건, 순서대로. 각 건은 기존 `fuel`과 같은 모양 `{liters, amount, card, receiptUrl, receiptPhotoId, aiLiters?, aiAmount?}`. 늘 배열 |
| `returnDate` | string | 돌아오는 날 `YYYY-MM-DD` (FR-121) |
| `returnDateHistory` | object[] | 돌아오는 날을 바꾼 기록 `{from, to, at, employeeId}` (FR-125) |
| `organizeStatus` | string | `in_use`(운행 중), `pending`(정리 전), `done`(정리 끝), 취소한 운행은 `""` (DR-307) |
| `organizedAt` | string \| null | 정리가 끝난 시각. 담당자가 마무리하거나 다음 출발값으로 닫힌 운행도, 그때 기록이 다 갖춰지면(`organizeStatus: done`) 그 시각이 들어감 |
| `startPhotoPolicy` | string | 출발할 때의 정책 `always`, `conditional`, `minimal` (DR-308) |
| `startPhotoConditions` | string[] | 출발할 때 걸린 조건 코드(3절의 표). 조건이 없었으면 빈 배열 |
| `conditionalHours` | number | 출발할 때의 조건부 시간. 정책이 조건부가 아니면 0 |
| `edits` | object[] | 출발 뒤에 고친 기록 `{at, employeeId, role, fields}`. `role`은 `driver` 또는 `admin` (POL-209) |
| `suggestedDestination` | string? | 예약에서 시작한 운행의 도착지가 아직 비어 있을 때 예약 목적지를 기본값으로 내려줌. 사람이 저장하기 전에는 저장소에 적지 않음(17.7절, S7) |
| `usualDistanceKm` | number? | 같은 목적지(공백·괄호 무시)의 **과거 180일 이내**(판정 대상 출발 시각 이전, 미래 운행 제외) 끝난 하루짜리 무경유 법인 운행이 3건 이상일 때 평소 거리 중앙값(반올림 km). `USUAL_FAR` 표시가 없어도 운행 응답(단건 상세 포함)과 차량별 보기(`rows[].trip.usualDistanceKm`)에 참고 값으로 내려줌(17.1·18.3절) |
| `reasonWord` | string | `info`를 제외한 판정(`mismatch` · `check`) 중 가장 무거운 항목 1개의 짧은 요약어([13-display-rules.md](13-display-rules.md) §4.10). 정상(`info`만 있는 운행 포함)·취소는 `""`(18.1절) |
| `reasonMore` | number | 첫 사유 외 나머지 비알림(`mismatch` · `check`) 판정 항목 수(0 이상, 화면 `외 N건`, `info` 제외, 18.1절) |
| `prevEnd` | object \| null | 단건 상세(`GET /api/trips/{id}`, `GET /api/admin/trips/{id}`)에만 포함되는 직전 완료 운행 도착 요약 `{odo, endedAt, employeeName}`. 직전 기록이 없거나 구간 거리 운행이면 `null`(18.1절) |

**판정 3등급과 `level`([17-final-scope.md](17-final-scope.md) 3장).** `checks[].level`은 `mismatch`(불일치) · `check`(확인 필요) · `info`(알림) 3등급입니다. 운행 전체 `level`(`ok` · `check` · `mismatch`)은 `info`를 무시해 정하므로 `info`만 있는 운행의 `level`은 `"ok"`이고 담당자 확인 대기에 들어가지 않습니다. 운전자용 운행 응답의 `checks`에는 `info` 항목이 그대로 포함됩니다.

**기존 칸과 목록의 동기화(DR-303).** 서버가 저장할 때 맞춥니다.

- `destination`은 도착지(마지막 곳), `waypoint`는 `stops`를 `, `로 이은 글입니다.
- `fuel`(한 건 칸)은 `fuels`의 주유량 합계, 금액 합계, 첫 건의 카드·영수증입니다. 주유가 없으면 `null`.
- 요청에 `stops`를 보내면 `waypoint`는 무시하고, `stops` 없이 `waypoint`만 보내면 그 글을 `,`와 `→`로 나눠 `stops`로 씁니다. `fuels`와 `fuel`도 같습니다(`fuel`만 보내면 한 건짜리 목록).

**정리 상태(DR-307).** 끝난 운행에서 출발값, 도착값, 도착지가 모두 채워지면 `done`입니다. 늦게 온 판독 때문에 불일치(`ODO_REVERSED`)가 새로 생기면 사람이 다시 볼 때까지 `pending`으로 돌아갑니다(FR-109). 다음 출발값으로 닫힌 운행은 보완(FR-112) 전까지 도착지가 비어 있어 `pending`이고 `needsSupplement`가 `true`입니다.

## 3. 출발 사진 판단 (POL-201)

### 3.1 `GET /api/vehicles/{id}/start-check?employeeId={사번}`

차 고르기(SCR-D02)에서 차를 고를 때 부릅니다. `employeeId`는 생략할 수 있지만, 넣어야 내 예약과 다른 사람 예약(⑤)을 구분합니다. `at`(ISO 시각)을 넣으면 그 시각 기준으로 계산합니다(다녀온 기록의 출발 시각). 저장하지 않습니다.

```json
{
  "vehicleId": "V01",
  "kind": "corporate",
  "policy": "conditional",
  "conditionalHours": 12,
  "photoRequired": true,
  "conditions": [
    {"code": "hours_passed", "message": "직전 도착 뒤 12시간이 지났습니다. 출발 계기판을 찍어 주세요."}
  ],
  "carriedOdo": 25143,
  "carriedFromTripId": "T02",
  "lastEndedAt": "2026-12-18T15:15:00+09:00",
  "prevTrip": null,
  "returnDate": "2026-12-19",
  "reservationId": "R05"
}
```

| 필드 | 뜻 |
| --- | --- |
| `photoRequired` | `true`면 주요 버튼이 "계기판 찍기", `false`면 "이 차로 출발" |
| `conditions` | 걸린 조건(아래 표). 순서대로 첫 줄을 버튼 위 한 줄로 쓰면 됩니다 |
| `carriedOdo` | 사진 없이 출발하면 저장될 출발값(V2-01 위 큰 숫자). 이 차의 끝난 운행 중 도착 시각이 가장 늦은 운행의 도착값, 운행이 없으면 등록 주행거리. 둘 다 없으면 `null`. 등록 주행거리는 언제 값인지 모르므로, 조회 시각(`at`) 뒤에 출발했거나 도착한 이 차의 운행이 있으면 쓰지 않음(과거 시각 조회·다녀온 기록에서 그 뒤에 읽은 값을 이어받지 않게) |
| `prevTrip` | 다른 사람의 열린 운행이나 도착값이 빈 앞 운행. `{tripId, employeeId, employeeName, startedAt, startOdo, returnDate, returnDatePassed, open}`. V2-02, V2-29, V2-35, V2-60에 씀 |
| `returnDate` | "돌아오는 날"의 기본값: 내 예약이 지금을 덮으면 예약 끝 날짜, 아니면 오늘 |
| `reservationId` | 출발하면 연결될 내 예약(지금과 같은 규칙: 이 차, 내 예약, 시작 1시간 전부터 끝까지) |

**조건 코드.** 법인차량에만 계산합니다. 개인차량은 늘 `photoRequired: true`, 조건 `always`입니다(해커톤 판과 같음).

| 코드 | POL-201 | 어느 정책에서 | `message` |
| --- | --- | --- | --- |
| `always` | 항상 | 항상 | V2-04 |
| `no_history` | ① 끝난 운행도 등록 주행거리도 없음(위 `carriedOdo`처럼 등록 주행거리를 쓰지 않는 경우 포함) | 셋 다 | V2-03 |
| `prev_open` | ② 앞 운행이 열려 있음 | 셋 다 | V2-02 (`{이름}`, `{일시}`는 `prevTrip`) |
| `prev_end_missing` | ② 앞 운행의 도착값이 비어 있음(POL-211) | 셋 다 | "{이름}님의 {일시} 출발 운행에 도착 누적 주행거리가 없습니다. 계기판을 찍으면 그 값으로 앞 운행을 마무리합니다." (새 문구, 6절) |
| `hours_passed` | ④ 직전 도착 뒤 설정 시간이 지남 | 조건부 | V2-27 (`{N}`은 설정 시간) |
| `unrecorded_reservation` | ⑤ 직전 도착과 지금 사이 다른 사람의 예약에 운행 기록이 없음 | 조건부 | V2-28 (`{시작}~{끝}`은 `12/19 14:00~16:00`) |
| `user_opened` | ③ 사용자가 "계기판 찍기"를 직접 엶 | 셋 다 | 미리 보기에는 나오지 않음. 조건 없이 사진을 붙여 출발하면 서버가 운행에 이 코드를 남김 |

FR-126(출장 중인 차): `prevTrip.open`이 `true`이고 `returnDatePassed`가 `false`면 확인 창 V2-29, `true`면 경고 띠 V2-02입니다.

### 3.2 차량 응답에 더해진 필드

`GET /api/vehicles`, `GET /api/vehicles/{id}`의 각 차량에 `openTrip`이 더해집니다. 열린 운행이 없으면 `null`.

```json
"openTrip": {"tripId": "T11", "employeeId": "E04", "employeeName": "…", "startedAt": "2026-12-19T11:00:00+09:00",
             "startOdo": 15260, "returnDate": "2026-12-19", "returnDatePassed": false, "open": true}
```

차 목록에서 흐린 사유(SEL-02, 출장 중이면 V2-35)를 그릴 때 씁니다. `lastOdo`와 `lastDestination`은 이제 도착 시각이 가장 늦은 끝난 운행(도착값이 있는 것)에서 가져옵니다(NFR-404). 지금까지는 출발 시각이 가장 늦은 운행이었습니다 `[관찰]` (views.go).

## 4. 출발과 도착

### 4.1 `POST /api/trips/start`

| 필드 | 타입 | 바뀐 점 |
| --- | --- | --- |
| `startOdo` | number? | 이제 생략할 수 있음(아래 세 경우) |
| `startPhotoId` | string? | 그대로 |
| `manualReason` | string? | 그대로 |
| `returnDate` | string? | 새로 생김. `YYYY-MM-DD`. 생략하면 연결된 예약의 끝 날짜, 없으면 출발한 날. 출발한 날보다 앞이면 400 `BAD_REQUEST`(field `returnDate`) |
| `vehicleId`, `employeeId`, `reservationId`, `origin`, `originLat`, `originLng`, `projectCode`, `projectName`, `usage`, `startedAt` | | `reservationId`를 명시하면 같은 차량·본인 소유의 활성(`active`, 미연결) 예약인지 검증(타인 403 `NOT_OWNER`, 타 차량·비활성 400 `reservationId`). `originLat`(`-90~90`)·`originLng`(`-180~180`) 범위 밖 값은 400 |

**세 가지 출발.**

| 보낸 것 | 출처 | 동작 |
| --- | --- | --- |
| `startPhotoId` (+ `startOdo` 선택) | `photo` | 사진만 보내면 그 사진의 판독 결과로 출발값을 채움. 판독이 끝나지 않았으면 `startOdo: null`, `startReading: "pending"`으로 저장하고, 끝나는 대로 채움(FR-109). 값을 함께 보내면 그 값이 최종값이고 AI 값은 `odoAi.start`에 남음. 단, `startOdo`를 `null`/빈 문자열로 명시해 보내거나 화면 입력(`startEntryMs` 포함)에서 판독이 끝난 사진의 출발값을 비워 보내면 400 `BAD_REQUEST`(field `startOdo`)로 막음 |
| `startOdo` + `manualReason` (사진 없음) | `manual` | 해커톤 판과 같음. `startOdo`가 비어 있으면 400(field `startOdo`), 사유가 없으면 400 `BAD_REQUEST`(field `manualReason`) |
| 아무 값도 사진도 없음 | `carried` | FR-101. 법인차량만. 서버가 같은 처리 안에서 3.1의 판단을 다시 함. 통과하면 `startOdo = carriedOdo`로 저장 |

**이어받기 출발의 409.** 저장 직전 재검사에서 걸리면 저장하지 않습니다.

```json
409 {"code": "PREV_TRIP_OPEN",
     "message": "…님의 12/19 11:00 출발 운행에 도착 기록이 없습니다. 계기판을 찍으면 그 값으로 앞 운행을 마무리합니다.",
     "prevTrip": {"tripId": "T11", "employeeId": "E04", "employeeName": "…", "startedAt": "…", "startOdo": 15260,
                  "returnDate": "2026-12-19", "returnDatePassed": false, "open": true}}

409 {"code": "START_PHOTO_REQUIRED", "message": "직전 도착 뒤 12시간이 지났습니다. 출발 계기판을 찍어 주세요.",
     "conditions": [{"code": "hours_passed", "message": "…"}]}
```

`PREV_TRIP_OPEN`은 다른 사람의 열린 운행이 있을 때(POL-212), `START_PHOTO_REQUIRED`는 그 밖의 조건(①, 도착값 빈 앞 운행, ④, ⑤, 정책 "항상")이 그사이 생겼을 때입니다. 화면은 둘 다 출발 사진 흐름(SCR-D03)으로 바꾸고 고른 값을 유지합니다. 개인차량에 사진도 값도 없으면 지금처럼 400(field `startOdo`)입니다.

**앞 운행 닫기(POL-202).** 출발 사진이 있고 출발값이 정해지면(바로든 판독이 끝난 뒤든) 같은 차의 앞 운행을 닫습니다. 앞 운행은 다른 사람의 열린 운행, 또는 도착값이 빈 끝난 운행(POL-211)입니다.

| 경우 | 앞 운행에 일어나는 일 |
| --- | --- |
| 출발값 ≥ 앞 운행 출발값, 출발 시각 > 앞 운행 출발 시각 | `endOdo` = 이 출발값, `endedAt` = 이 출발 시각(이미 도착 시각이 있으면 그대로), `endOdoSource: "next_start"`, `closedBy`, 연결된 예약은 `returned`, 판정 `CLOSED_BY_NEXT`. 같은 값이면 `ZERO_DISTANCE`도 붙음 |
| 출발값 < 앞 운행 출발값 | 닫지 않음. `closeBlock.code = "start_smaller"`, 판정 `CLOSE_FAILED`(V2-07) |
| 출발 시각 ≤ 앞 운행 출발 시각 | 닫지 않음. `closeBlock.code = "start_not_later"`, 판정 `CLOSE_FAILED`(V2-39) |
| 출발값이 아직 없음(읽는 중, 판독 실패) | 값이 정해질 때까지 닫지 않음(POL-211) |

`CLOSE_FAILED`는 판정할 때마다 두 운행의 지금 값으로 다시 봅니다. 담당자가 다음 운행의 출발값이나 시각을 고쳐 막힌 이유가 풀리면 `CLOSE_FAILED`는 사라지고, 앞 운행은 저절로 닫히지 않으니 `OPEN_TOO_LONG`(다음 운행이 출발함)이 대신 붙습니다. 이유 문구의 일시·값도 고친 값으로 바뀝니다.

사진 없이 사유로 출발한 운행(`manual`)은 앞 운행을 닫지 않습니다(6.2절).

### 4.2 `POST /api/trips/{id}/end`

| 필드 | 타입 | 바뀐 점 |
| --- | --- | --- |
| `endOdo` | number? | `endPhotoId`가 있으면 생략 가능(FR-106). 사진도 값도 없으면 지금처럼 400(field `endOdo`) |
| `endPhotoId` | string? | 그대로. 사진만 보내면 판독 결과로 채움(읽는 중이면 나중에) |
| `destination` | string? | 비어도 저장됨(지금도 같음). 비면 정리하기에 올라감 |
| `startOdo` | number? | 새로 생김. 출발값 바로잡기(FR-105). 4.3절 |
| `stops` | string[]? | 새로 생김. 열 곳 초과면 400 `STOPS_LIMIT`(field `stops`) |
| `fuels` | Fuel[]? | 새로 생김. 각 건은 `0 < liters ≤ 2000`, `amount ≥ 0`을 검증하며(필드 이름은 `fuels[0].liters`처럼 옴), `POST /api/photos`(`side=receipt&read=1`)로 판독한 영수증을 연결하면 AI 원값(`aiLiters`, `aiAmount`)을 자동 보존 |
| `employeeId` | string | **필수**(빈 값이면 400 `field: "employeeId"`). 운행 주인과 다르면 403 `NOT_OWNER`. `POST /api/trips/{id}/cancel`도 동일하게 `employeeId` 필수·소유자 검사 적용. 관리자가 취소한 예약(`cancelled_by_admin`)은 도착·마무리 시 `returned`로 덮어쓰지 않음 |
| 나머지(`fuel`, `waypoint`, `endPhotoMissingReason`, `endedAt`, `destinationLat`, `destinationLng` 등) | | 위경도 범위(`-90~90`, `-180~180`) 검증 외 그대로 |

도착값이 출발값보다 작을 때:

| 출발값 출처 | 동작 |
| --- | --- |
| `photo`, `manual` | 지금처럼 400 `ODO_NOT_INCREASING`(VAL-01) |
| `carried` | 저장하고 불일치 `ODO_REVERSED`(V2-08을 무시하고 저장한 경우) |

### 4.3 출발값 바로잡기 (FR-105)

도착(`/end`의 `startOdo`), 정리하기(`/organize`의 `startOdo`), 다녀온 기록(`/api/trips`의 `startOdo`)에서 출발값을 바꾸면:

- 출처가 `carried`였으면 `startOdoCarried`에 처음 값을 남기고 출처를 `manual`로 바꿉니다.
- 출처가 `photo`면 출처는 그대로 두고 AI 값과 다르면 `AI_EDITED`가 붙습니다(차이 2km 이하 `info`, 3~999km `check`, 1,000km 이상 `mismatch`, 8절).
- 고친 값이 직전 도착값보다 **5km 넘게** 크면 그 차이가 `ODO_GAP`(기록 없는 구간, 5km 이하는 표시 없음), **1km 넘게** 작으면 `ODO_BACKWARD`(`mismatch`, 1km 이하 차이는 계기판 반올림으로 보아 표시하지 않음)입니다(POL-203, [17-final-scope.md](17-final-scope.md) 3.2). 직전 운행은 같은 차에서 도착 시각이 가장 늦은 끝난 운행입니다. 그 운행의 도착값이 비어 있으면 기록 없는 구간은 따지지 않고, 도착값이 있는 가장 가까운 앞 운행보다 1km 넘게 작은지만 봅니다(8.2절).

### 4.4 `POST /api/trips` (다녀온 기록, FR-141)

요청 ID를 받습니다(NFR-405). 필드는 출발·도착을 합친 지금과 같고, 다음이 바뀝니다. 본문에 `route`가 있으면 개인차량 구간 거리 운행이고 아래 표 대신 16절을 따릅니다.

| 보낸 것 | 동작 |
| --- | --- |
| `startPhotoId` 또는 `startOdo` + `manualReason` | 해커톤 판과 같음 |
| `startOdo`만(사진·사유 없음) | 출처 `manual`. 이어받을 값과 다르면 `startOdoCarried`에 남김. 같으면 `carried`로 봄 |
| 출발값 없음 | 이어받기. 그 차에 열린 운행이 있거나 POL-201 조건(`startedAt` 기준)에 걸리면 409 `START_ODO_REQUIRED` |

```json
409 {"code": "START_ODO_REQUIRED", "field": "startOdo",
     "message": "…님의 12/19 11:00 출발 운행이 끝나지 않아 출발값을 이어받지 못했습니다. 출발할 때 누적 주행거리를 입력해 주세요.",
     "prevTrip": {…}, "conditions": [{"code": "prev_open", "message": "…"}]}
```

`message`는 열린 운행이면 V2-31, 그 밖의 조건이면 V2-32입니다. 화면은 출발값 칸을 열고, 넣은 값으로 다시 보냅니다. 그때 출처는 `manual`이고 `START_PHOTO_MISSING`(확인 필요)이 붙습니다. 앞 운행은 닫지 않습니다(POL-214). 계기판 사진은 `endPhotoId`로 보내고, `endOdo`는 생략할 수 있습니다(판독 결과로 채움). `returnDate`는 출발한 날입니다.

### 4.5 `PATCH /api/trips/{id}` (단건 수정, FR-115·122·123·125)

```json
{"employeeId": "E01", "startedAt": "2026-12-19T09:10:00+09:00", "endedAt": "2026-12-19T11:30:00+09:00", "stops": ["대전 연구소", "세종 지사"], "fuels": [{"liters": 30.5, "amount": 52000, "card": "corporate"}], "returnDate": "2026-12-22"}
```

- 보낸 칸만 바꿉니다. `stops`, `fuels`는 목록 전체를 보낸 것으로 바꿉니다(추가·삭제 모두 이것으로).
- `employeeId`는 필수이고 운행 주인이어야 합니다(403 `NOT_OWNER`). 취소한 운행은 400.
- `startedAt`·`endedAt`(선택, FR-115): 본인 운행(사진 운행 포함)의 출발·도착 일시를 고칩니다. 열린 운행에 `endedAt`을 보내면 409 `TRIP_NOT_ENDED`, 도착 ≤ 출발이면 400 `TIME_REVERSED`, 현재 시각보다 10분 넘게 뒤면 400 `TIME_IN_FUTURE`, 다음 출발값으로 닫힌 운행에서 다음 운행 출발보다 늦으면 400 `END_AFTER_NEXT_START`입니다. 시간 겹침은 저장 후 `TIME_OVERLAP`으로 판정하며, 일시를 바꾸면 `edits`에 남기고 변경 전후 앞뒤·겹침 운행도 다시 판정합니다.
- `returnDate`는 운행 중일 때만(아니면 409 `TRIP_NOT_OPEN`), 오늘보다 앞이면 400 `RETURN_DATE_PAST`(field `returnDate`). 바꾸면 `returnDateHistory`에 남습니다.
- 응답은 운행(Trip).

## 5. 정리하기와 보완

### 5.1 `GET /api/trips/organize?employeeId={사번}`

```json
{
  "pending": [ {…Trip, "suggestedDestination": "판교"} ],
  "supplement": [ {…Trip} ],
  "count": 3,
  "oldestEndedAt": "2026-12-18T15:15:00+09:00"
}
```

- `pending`: 내 운행 중 `organizeStatus`가 `pending`이고 보완 대상이 아닌 것, 그리고 운행 중이지만 출발값이 빈 것(출발 사진 판독이 끝나지 않았거나 실패, FR-108). 도착 시각이 이른 순, 운행 중인 것은 맨 뒤.
- `suggestedDestination`: 연결된 예약의 목적지가 있을 때만 채우고, 예약 목적지가 없으면 직전 운행 도착지를 대신 넣지 않고 `""`로 둡니다(AX-04).
- `supplement`: `needsSupplement`가 `true`인 내 운행(V2-05).
- `count`는 `pending` 수(V2-22, V2-57), `oldestEndedAt`은 V2-58의 날짜. 없으면 `null`.
- 카드의 숫자 칸: `startReading`/`endReading`이 `pending`이면 CAP-04, `failed`면 V2-23입니다.

### 5.2 `POST /api/trips/organize`

요청 ID를 받습니다. 한 번에 여러 건을 보내고, 건마다 따로 저장합니다.

```json
{"employeeId": "E01", "requestId": "…",
 "items": [
   {"tripId": "T21", "destination": "판교", "stops": ["수원"], "fuels": []},
   {"tripId": "T22", "endOdo": 25310, "destination": "본사"},
   {"tripId": "T23", "startOdo": 25300}
 ]}
```

| 항목 칸 | 동작 |
| --- | --- |
| `startOdo` | 4.3절 |
| `endOdo` | 끝난 운행만. 출처는 도착 사진이 있으면 `photo`, 없으면 `manual`. 다음 출발값이나 담당자가 닫은 운행은 409 `END_LOCKED`(POL-209). 출발값보다 작으면 4.2절 표대로 |
| `startedAt`, `endedAt` | 선택(FR-115). `endedAt`은 끝난 운행만(열린 운행은 409 `TRIP_NOT_ENDED`). 도착 ≤ 출발이면 400 `TIME_REVERSED`, 현재 시각 + 10분 초과면 400 `TIME_IN_FUTURE`, 다음 출발값으로 닫힌 운행에서 다음 출발보다 늦으면 400 `END_AFTER_NEXT_START`. 다른 운행과의 시간 겹침은 저장 후 `TIME_OVERLAP`으로 판정하며, 고치면 `edits`에 기록하고 변경 전후 앞뒤·겹침 운행도 다시 판정 |
| `destination`, `stops`, `fuels` | 보낸 것만 바꿈 |

응답은 늘 200입니다.

```json
{"saved": 2, "failed": 1,
 "results": [
   {"tripId": "T21", "ok": true, "trip": {…}},
   {"tripId": "T22", "ok": false, "error": {"code": "ODO_NOT_INCREASING", "message": "…", "field": "endOdo"}},
   {"tripId": "T23", "ok": true, "trip": {…}}
 ]}
```

`failed`가 1 이상이면 V2-44를 띄우고 실패한 카드만 남깁니다. 항목 오류 코드: `NOT_FOUND`, `NOT_OWNER`(403과 같은 뜻), `TRIP_NOT_ENDED`, `END_LOCKED`, `ODO_NOT_INCREASING`, `TIME_REVERSED`, `TIME_IN_FUTURE`, `END_AFTER_NEXT_START`, `STOPS_LIMIT`, `BAD_REQUEST`. `employeeId`나 `items`가 없으면 요청 전체가 400입니다.

### 5.3 `POST /api/trips/{id}/supplement` (FR-112, FR-115)

다음 출발값으로 닫힌 운행을 앞 사용자가 보완합니다.

```json
{"employeeId": "E02", "destination": "판교", "startedAt": "2026-12-19T10:15:00+09:00", "endedAt": "2026-12-19T13:40:00+09:00", "objection": "실제로는 25,180km였습니다"}
```

| 경우 | 응답 |
| --- | --- |
| 정상 | 200 운행. `supplementedAt`이 채워지고 `needsSupplement: false`. `objection`을 적었으면 판정 `END_DISPUTED`(V2-38). 일시가 바뀌면 `edits`에 `startedAt`·`endedAt`을 남기고 변경 전후 앞뒤 운행도 다시 판정 |
| 운행 주인이 아님 | 403 `NOT_OWNER` |
| 다음 출발값으로 닫힌 운행이 아님 | 409 `NOT_CLOSED_BY_NEXT` |
| `destination`이 빔 | 400 `BAD_REQUEST`(field `destination`) |
| `endedAt` ≤ 출발 시각(`startedAt` 반영 뒤) | 400 `TIME_REVERSED`(field `endedAt` / `startedAt`, VAL-02) |
| `endedAt` > 닫은 다음 운행의 출발 시각 | 400 `END_AFTER_NEXT_START`(field `endedAt`, V2-61) |
| `startedAt` 또는 `endedAt`이 현재 시각 + 10분 초과 | 400 `TIME_IN_FUTURE`(field `startedAt` / `endedAt`) |

도착값은 바꿀 수 없습니다(본문에 `endOdo`가 있어도 무시). `startedAt`·`endedAt`을 생략하면 지금 값을 둡니다.

### 5.4 `POST /api/admin/trips/{id}/close` (FR-113)

```json
{"employeeId": "E06", "endOdo": 15320, "reason": "사용자 확인: 계기판 사진 분실", "startOdo": 15260, "endedAt": "2026-12-19T17:00:00+09:00"}
```

| 경우 | 응답 |
| --- | --- |
| 정상 | 200 운행. `endOdoSource: "admin"`, `closedBy`에 닫은 담당자·사유·시각, 판정 `CLOSED_BY_ADMIN`, 확인 상태는 `unconfirmed`, 연결된 예약은 `returned` |
| `reason` 또는 `endOdo`가 빔 | 400 `BAD_REQUEST`(field `reason` / `endOdo`) |
| 도착값 < 출발값(고친 출발값 기준) | 400 `ODO_NOT_INCREASING`(VAL-01) |
| 그사이 본인이 도착을 기록했거나 취소함 | 409 `TRIP_CHANGED`, 본문 `trip`에 최신 운행(V2-48) |

닫을 수 있는 운행은 열린 운행과, 끝났지만 도착값이 빈 운행입니다. `startOdo`를 함께 보내면 4.3절처럼 처리하고 `edits`에 남깁니다. `endedAt`을 생략하면 지금입니다.

### 5.5 `PATCH /api/admin/trips/{id}` (담당자 값·일시 수정, FR-105·115·POL-209)

```json
{"employeeId": "E06", "startOdo": 25100, "endOdo": 25143, "startedAt": "2026-12-18T13:10:00+09:00", "endedAt": "2026-12-18T15:15:00+09:00"}
```

- 누적 주행거리(`startOdo`·`endOdo`)와 출발·도착 일시(`startedAt`·`endedAt`)를 함께 또는 따로 보낼 수 있습니다(구간 거리 운행에는 누적 주행거리를 보낼 수 없으나 `startedAt`·`endedAt` 단독 수정은 허용).
- 열린 운행에 `endOdo` 또는 `endedAt`을 보내면 400 `BAD_REQUEST`, 도착 ≤ 출발이면 400 `TIME_REVERSED`, 현재 시각 + 10분 초과면 400 `TIME_IN_FUTURE`입니다. 다른 운행과의 시간 겹침은 막지 않고 저장 뒤 `TIME_OVERLAP`으로 판정합니다.
- 바뀐 칸(`startOdo`, `endOdo`, `startedAt`, `endedAt`)을 `edits`(`role: "admin"`)에 남기고, 확인 상태를 `unconfirmed`로 되돌리며, 변경 전후 앞뒤·겹침 운행도 모두 다시 판정합니다.

## 6. 판독을 요청과 떼기 (NFR-407)

### 6.1 시간 값: `GET /api/config/reading`

```json
{"slowMs": 5000, "manualMs": 10000, "giveUpMs": 30000, "requestTimeoutMs": 35000, "serverTimeoutMs": 60000, "pollMs": 1000}
```

화면 단계(07-ai.md: 5초, 10초, 30초), 브라우저 요청 제한(`requestTimeoutMs`), 서버 판독 제한(`serverTimeoutMs`, 환경 변수 `AI_TIMEOUT_SEC`)을 이 한 곳에서 정합니다. 화면은 숫자를 코드에 박지 말고 이 값을 씁니다.

### 6.2 사진 올리기: `POST /api/odometer/extract`

| 새 폼 칸 | 뜻 |
| --- | --- |
| `wait` | `false`(또는 `0`)면 판독을 기다리지 않고 바로 답함. 생략하거나 `true`(`1`)면 지금처럼 결과까지 기다림. 그 밖의 값은 400(field `wait`) |
| `replaces` | 같은 칸에서 다시 찍기 전 사진 ID. 그 사진의 판독을 멈춤(운행에 이미 붙은 사진이면 멈추지 않음) |

`wait=false`의 응답(200):

```json
{"photoId": "PH…", "photoHash": "…", "duplicateTripId": null, "takenAt": null,
 "odoAi": {"value": null, "confidence": "", "displayRead": "", "rawText": "", "box": null},
 "retakeReason": "", "readStatus": "pending"}
```

`wait`를 생략한 응답은 지금과 같은 OdoExtract이고 칸도 그대로입니다(`readStatus`도 붙지 않음). 판독이 아주 빨리 끝나 `wait=false`의 답을 쓰기 전에 끝났으면 `readStatus`가 `done`이고 결과가 함께 옵니다.

**멈추는 길과 끝까지 가는 길.** 서버는 모든 판독을 요청과 떨어진 작업으로 돌립니다.

| 상황 | 판독 |
| --- | --- |
| 화면이 30초에 포기(`POST /api/photos/{id}/reading/cancel`, 또는 기다리던 요청을 끊음) | 그 사진이 아직 운행에 붙지 않았으면 멈춤 |
| 같은 칸 다시 찍기(`replaces`) | 위와 같음 |
| 읽는 중에 출발·도착·다녀온 기록을 저장함 | 사진이 운행에 붙었으므로 멈추지 않고 끝까지 함. 끝나면 운행에 값을 채우고 다시 판정(FR-109) |
| 서버 판독 제한(`serverTimeoutMs`) 초과 | `failed` |
| `wait=false` 답을 쓰기 전에 그 요청이 이미 끊김 | 사진 ID를 받은 화면이 없으므로 멈춤(운행에 붙은 사진이면 멈추지 않음). 끊긴 것을 서버가 알아챌 수 있는 때만(답을 다 쓴 뒤 끊긴 것은 알 수 없음) |
| 서버가 꺼짐 | 운행에 붙지 않은 판독은 바로 멈춤. 운행에 붙은 판독은 HTTP 종료와 따로 판독 한 번 길이(`AI_TIMEOUT_SEC` + 5초)까지 기다림. 컨테이너의 종료 유예 시간을 넘기면 강제로 끝나므로 그 판독은 `pending`으로 남을 수 있음 |

운행마다 원본 사진, AI가 처음 읽은 값(`odoAi`), 최종 값(`startOdo`·`endOdo`)을 그대로 보관하며, 별도 AI 호출 기록 저장소나 차 상태 추가 호출은 두지 않습니다(15.2절).

### 6.3 `GET /api/photos/{id}/reading`

6.2의 `wait=false` 응답과 같은 모양이고 `readStatus`가 바뀝니다.

| `readStatus` | 뜻 | 함께 오는 칸 |
| --- | --- | --- |
| `pending` | 읽는 중 | |
| `done` | 끝남 | `odoAi`, `retakeReason` |
| `failed` | 실패나 시간 초과 | `extractError {code: AI_FAILED \| AI_TIMEOUT, message}` |
| `cancelled` | 화면이 포기하거나 다시 찍어 멈춤 | `extractError {code: AI_FAILED, message}` (기다리던 요청이 끊긴 경우의 답과 같게) |
| `skipped` | HEIC처럼 읽지 않음 | `retakeReason` |

`pollMs`마다 부르면 됩니다. 없는 사진은 404. `duplicateTripId`는 같은 사진을 쓰는 다른 운행이고, 이 사진을 붙인 운행 자신은 빼고 셉니다.

### 6.4 `POST /api/photos/{id}/reading/cancel`

응답 200 `{"photoId": "PH…", "readStatus": "cancelled" | "pending" | "done" | …, "kept": true | false}`. `kept: true`는 사진이 이미 운행에 붙어 있어 멈추지 않았다는 뜻입니다. 이미 끝난 판독은 그대로입니다.

### 6.5 늦게 온 판독 반영 (FR-109)

판독이 끝나면 그 사진이 붙은 운행마다:

- 값이 비어 있으면 읽은 값으로 채우고 `startReading`/`endReading`을 `done`으로 바꿉니다. 누적거리 화면이 아니거나(`TRIP`, `RANGE`, `NONE`) 숫자가 없거나 판독이 실패하면 값은 비운 채 `failed`입니다.
- 사람이 먼저 값을 넣었으면 덮어쓰지 않고 `odoAi`만 채웁니다(다르면 `AI_EDITED`).
- 출발값이 채워지면 앞 운행 닫기(4.1)를 그때 합니다.
- 다시 판정합니다. 늦게 온 도착값이 사진에서 온 출발값보다 작으면 `ODO_REVERSED`(불일치)이고 정리하기에 올라갑니다.

## 7. 설정 (FR-114, DR-309)

`GET`/`PUT /api/admin/settings`에 네 칸이 더해집니다. `PUT`은 보낸 칸만 바꿉니다.

| 필드 | 타입 | 기본 | 범위(벗어나면 400, field는 그 칸, 메시지는 V2-52) |
| --- | --- | --- | --- |
| `startPhotoPolicy` | string | `conditional` | `always`, `conditional`, `minimal` |
| `conditionalHours` | number | 12 | 1~72 |
| `longTripDailyKm` | number | 700 | 100~2000 |
| `organizeDays` | number | 3 | 1~30 |
| `fuelRatePerKm`, `longTripKm` | number | 190, 700 | `fuelRatePerKm`은 1~10,000(원/km). `longTripKm`은 `longTripDailyKm`과 같은 값을 돌려주고, 어느 쪽으로 보내도 둘 다 바뀜(범위도 같음) |

메시지의 `{항목}`은 `출발 사진 조건 시간`, `장거리 하루 기준`, `정리 기한`입니다. 예: `출발 사진 조건 시간은(는) 1~72 사이로 입력해 주세요.` 정책 값이 셋 중 하나가 아니면 400(field `startPhotoPolicy`).

하루 장거리 기준의 기본값 700km는 수기 운행기록부 재생으로 정했습니다([research/logbook-observations.md](research/logbook-observations.md) 5절). 해커톤 판에서 관리자가 설정을 저장한 적이 있으면 저장된 `longTripKm`(예: 600)을 하루 기준으로 그대로 씁니다.

출발 사진 정책은 저장한 뒤에 출발하는 운행부터 적용됩니다. 이미 출발한 운행은 출발할 때 저장한 정책(`startPhotoPolicy`, `startPhotoConditions`)으로 판정합니다(POL-208).

## 8. 판정 등급과 코드의 변화

### 8.0 판정 3등급 ([17-final-scope.md](17-final-scope.md) 3장)

| 등급 | 뜻 | 담당자 숫자·확인 대기 |
| --- | --- | --- |
| `mismatch`(불일치) | 숫자가 어긋남 | 포함 |
| `check`(확인 필요) | 사람이 판단해야 함 | 포함 |
| `info`(알림) | 운전자가 할 일, 또는 단순 참고 | **제외** |

- `LevelOf(checks)`는 `info`를 무시합니다. `info` 항목만 있는 운행은 `level: "ok"`(정상)이고 `reasonWord: ""`, `reasonMore: 0`입니다.
- 확인 대기(`waiting`), 월 현황(`GET /api/admin/overview`), 통계(`GET /api/stats`), 배차 현황(`GET /api/admin/dispatch`), 차량별 보기(`GET /api/admin/ledger`), 엑셀 미리 보기(`GET /api/trips/export/preview`)와 검토용 목록(`form=review`) 사유 칸의 모든 담당자 집계는 `info`를 세지 않습니다.
- 운전자용 운행 응답(`GET /api/trips`, `GET /api/trips/{id}`)의 `checks` 배열에는 `info` 항목이 그대로 내려갑니다. 기록 요청 대상(`record_requests`)은 `ORGANIZE_OVERDUE`를 계속 대상으로 삼습니다(17.3절).

### 8.1 새 코드

| 코드 | 등급 | 언제 | 이유 문구 |
| --- | --- | --- | --- |
| `CLOSED_BY_NEXT` | `check` | 다음 출발값으로 닫힘 | V2-06. `{B}` = 도착값 |
| `CLOSE_FAILED` | `check` | 다음 운행이 닫으려 했지만 못 닫음(`closeBlock`) | `start_smaller`면 V2-07(`{일시}` = 다음 운행 출발 `12/19 14:00`, `{B}` 다음 출발값, `{A}` 이 운행 출발값), `start_not_later`면 V2-39 |
| `CLOSING_TRIP_CANCELLED` | `check` | 닫은 근거 운행이 취소됨 | V2-37 |
| `CLOSED_BY_ADMIN` | `check` | 담당자가 닫음 | "담당자가 도착 {B}km로 마무리했습니다. 사유: {사유}" (새 문구) |
| `END_DISPUTED` | `check` | 앞 사용자가 이의를 남김 | V2-38 |
| `ORGANIZE_OVERDUE` | `info` | 도착 뒤 정리 기한(설정)이 지났는데 도착지가 빔. 읽을 때 계산 | V2-24. `{D}` = 도착 뒤 지난 날 수 |
| `ODO_MISSING` | `check` | 출발값이나 도착값이 비어 있고 읽는 중이 아님 | "출발 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요." / "도착 …" / 둘 다 비면 한 줄로 "출발·도착 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요." (새 문구) |
| `ROUTE_FAR` | `check` | 개인차량 구간 거리 운행에서 넣은 편도가 도로 거리와 도로 거리의 20% + 2km 넘게 다름. 도로 거리를 아는 운행만(16절, POL-206) | "넣은 편도 {N}km가 도로 거리 {M}km와 {D}km 차이 납니다." (새 문구. `{M}`은 반올림한 도로 거리, `{D}` = `|N−M|`) |
| `USUAL_FAR` | `check` | 같은 목적지(공백·괄호 무시, 차종 구분 없음)의 **과거 180일 이내**(이 운행 출발 시각 이전, 미래 운행 제외) 끝난 하루짜리 무경유 법인 운행이 3건 이상이고, 중앙값이 20km 이상이고, 이번 하루짜리 무경유 법인 운행 거리가 중앙값보다 40%와 15km를 모두 넘게 김(17.1절, S1) | "{목적지} 운행은 보통 약 {중앙값}km인데 이번에는 {이번}km입니다." |

법인차량과 계기판 운행의 거리 검증은 바깥 지도 경로 거리를 부르지도 백필하지도 않으며(`ROUTE_SHORT` · `ROUTE_LONG` 삭제, 비구간 운행의 `routeKm` · `routeMinutes` · `routeProvider`는 항상 비어 있음), 평소 거리(`USUAL_FAR`), 사진 값 비교, 앞뒤 운행 연속성, 시간 대비 거리만으로 판정합니다([17-final-scope.md](17-final-scope.md) 3.3).

### 8.2 조건·등급이 바뀐 코드

| 코드 | 해커톤 판 `[관찰]` (rules.go) | 최종 범위(v2 · 17장) |
| --- | --- | --- |
| `AI_EDITED` | AI 값과 다르면 `check`(1,000km 이상 `mismatch`) | 차이 **2km 이하**는 `info`(상세 값 비교 표에는 그대로 표시), **3~999km**는 `check`, **1,000km 이상**은 `mismatch` |
| `DUPLICATE_PHOTO`, `DUPLICATE_TRIP`, `EXIF_MISMATCH` | 모두 `mismatch` | 한 운행 안에서 출발·도착에 같은 사진을 쓴 `DUPLICATE_PHOTO`만 `mismatch`(`/end`는 400 `SAME_PHOTO`)이고, **다른 운행과 같은 사진 `DUPLICATE_PHOTO` · 중복 운행 `DUPLICATE_TRIP` · 개인차량 촬영 시각 어긋남 `EXIF_MISMATCH`는 모두 `check`**([17-final-scope.md](17-final-scope.md) 3.2) |
| `LONG_TRIP` | 법인차량 한 건이 `longTripKm` 초과 | 법인차량은 `longTripDailyKm × 운행 일수` 초과. 운행 일수는 출발부터 도착까지를 24시간 단위로 올린 값, 최소 1. 이유는 V2-09(`{D}`일, `{N}`km, `{L}`km). 개인차량 300km, 30분 안에 300km 초과, 평균 시속 110km 초과는 그대로(문구도 그대로) |
| `OPEN_TOO_LONG` | 출발일 19시, 12시간, 예약 끝 + 30분, 같은 차 다음 운행 출발 | 단일 지연 기준 헬퍼(`CheckReturn`) 사용: **연결된 활성 예약이 있으면 예약 끝 + 30분 경과**("예약 끝({시각})에서 {실제 경과 시간}이 지났는데 도착 기록이 없습니다. 사용자에게 도착 기록이나 취소를 요청해 주세요."), **활성 예약이 없으면 돌아오는 날 18:00 KST 경과**("돌아오는 날({날짜} 18:00)에서 {실제 경과 시간}이 지났는데 도착 기록이 없습니다. 사용자에게 도착 기록이나 취소를 요청해 주세요."), 그다음 같은 차 다음 운행이 출발했는데 닫지 못함("다음 운행({일시} 출발)이 시작됐는데 도착 기록이 없습니다. 사용자에게 도착 기록이나 취소를 요청해 주세요."). 경과 시간은 `N분` / `N시간 N분` / `N일 N시간`으로 계산하며, `CLOSE_FAILED`가 있거나 다음 운행의 출발값을 아직 읽는 중이면 세 번째 이유는 붙이지 않음 |
| `START_PHOTO_MISSING` | 출발 사진이 없으면 늘 | 출발할 때의 정책에서 사진이 필요했는데(정책 "항상"이거나 `user_opened` 말고 걸린 조건이 있음) 사진 없이 저장한 경우만. 이어받은 출발값에는 붙지 않음. 정책이 없는 기존 운행은 "항상"으로 봄 |
| `ODO_GAP`, `ODO_BACKWARD` | 직전 운행 = 출발 시각이 가장 늦은 끝난 운행, 1km 초과 시 `ODO_GAP` | 직전 운행 = 도착 시각이 가장 늦은 끝난 운행(NFR-404). 앞 운행 도착값보다 **5km 초과**(`startOdo − prev.endOdo > 5`)일 때만 `ODO_GAP`(`check`)을 붙이고 **5km 이하는 표시하지 않음**. 앞 운행보다 작은 값은 **1km 이하 차이는 표시하지 않고**(계기판 반올림), **1km 초과(`prev.endOdo − startOdo > 1`)일 때만 `ODO_BACKWARD`(`mismatch`)**를 붙임. 그 운행의 도착값이 비어 있으면 `ODO_GAP`은 따지지 않고 도착값이 있는 가장 가까운 앞 운행보다 1km 넘게 작을 때만 `ODO_BACKWARD`("출발 누적 주행거리 {N}km가 앞 운행({일시} 도착) {M}km보다 작습니다.", `mismatch`). 출발값이 이어받은 값이거나 비어 있으면 비교하지 않음 |
| `ODO_ORDER` | 다음 운행 출발값보다 크면 늘(`check`) | 다음 운행 = 이 운행 뒤에 출발한 운행 중 출발값이 있는 첫 운행(출발값이 빈 운행은 건너뜀). **1km 이하 차이는 표시하지 않고 1km 초과면 `mismatch`**. 한 곳의 어긋남은 뒤쪽 운행 한 줄에만 붙이므로, 다음 운행의 직전 운행(그 직전 운행의 도착값이 비었으면 도착값이 있는 앞 운행)이 이 운행이거나 두 운행의 시간이 겹치면(`TIME_OVERLAP`) 이 운행에는 붙이지 않음 |
| `MANUAL_ODO`(도착) | 도착 사진이 없으면 | 다음 출발값이나 담당자가 닫은 운행에는 붙이지 않음(`CLOSED_BY_NEXT`, `CLOSED_BY_ADMIN`이 대신함). 도착 사진은 있는데 읽지 못한 경우도 같음 |
| `TIME_OVERLAP` | 두 운행 모두 도착값이 있을 때 | 두 운행 모두 도착 시각이 있으면(도착값이 비어도) 봄. `DUPLICATE_TRIP`은 그대로 두 도착값이 다 있어야 함 |
| `LONG_TRIP`(30분 안에 300km 초과) | 도착 시각 − 출발 시각이 30분 이하 | 도착 시각이 출발 시각보다 뒤일 때만. 시각이 거꾸로면 `TIME_REVERSED`만 붙음 |

판정 정렬 순서는 등급(`mismatch` → `check` → `info`)이 먼저이고, 같은 등급 안에서는 아래 코드 순서입니다.

`ODO_REVERSED, TIME_REVERSED, DUPLICATE_PHOTO, TIME_OVERLAP, DUPLICATE_TRIP, ODO_GAP, ODO_BACKWARD, ODO_ORDER, AI_EDITED, LOW_CONFIDENCE, MANUAL_ODO, START_PHOTO_MISSING, LONG_TRIP, ZERO_DISTANCE, EXIF_MISMATCH, EXIF_MISSING, OPEN_TOO_LONG, CLOSE_FAILED, CLOSED_BY_NEXT, CLOSING_TRIP_CANCELLED, CLOSED_BY_ADMIN, END_DISPUTED, ODO_MISSING, ORGANIZE_OVERDUE, ROUTE_FAR, USUAL_FAR`

## 9. 엑셀 (FR-124의 최소 변경)

새 양식(검토용 목록), 여러 개 고르기, 미리 보기, 파일 이름은 14절에 있습니다. 기존 두 양식에서:

- 회사 양식에는 끝나지 않은 운행과 출발값·도착값이 빈 운행을 넣지 않습니다(POL-207).
- 운행기록부의 목적지 칸에는 들른 곳과 도착지를 순서대로 한 줄씩, 주유 칸과 카드 칸에는 주유 건마다 같은 순서로 한 줄씩 적습니다. 여러 줄이면 그 칸만 줄바꿈 표시를 켜고 행 높이를 늘립니다(NFR-406).
- 며칠짜리 운행은 한 줄이고, 출발 날짜·시각과 도착 날짜·시각 칸을 그대로 채웁니다.
- 통계(`GET /api/stats`)는 `fuels` 목록을 건마다 셉니다. 카드 구분이 없는 주유(금액만 넣은 건)는 주유 합계에는 들어가고 법인카드·개인카드(`fuelByCard`) 어느 쪽에도 넣지 않습니다(검토용 목록의 카드별 칸과 같음).

## 10. 기존 화면 영향

기존 화면(`web/`)이 부르는 방식(사진과 값을 함께 보내는 출발·도착, 값과 사유로 하는 출발)은 그대로 동작합니다. 응답 칸은 더하기만 했습니다. 다만 아래는 보이는 결과가 달라집니다.

| 바뀜 | 기존 화면에서 보이는 것 |
| --- | --- |
| `startOdo`가 `null`일 수 있음 | v2 흐름(사진만으로 출발)으로 만든 운행에서만 생김. 기존 화면은 늘 값을 보내므로 기존 화면이 만든 운행에는 없음. 목록·상세가 숫자를 가정하면 v2 운행을 그릴 때 빈칸 처리가 필요 |
| `endOdo`가 끝난 운행에서도 `null`일 수 있음 | 사진만으로 도착한 운행. 같음 |
| `OPEN_TOO_LONG`이 저녁 7시나 12시간으로는 붙지 않음 | 홈의 HOME-02와 관리자 목록의 도착 미기록 표시가 돌아오는 날이 지나야 보임. 이유 문구가 "도착 미기록"에서 위 문장으로 바뀜 |
| `START_PHOTO_MISSING`이 덜 붙음 | 기본 정책(조건부)에서 조건이 없을 때 사유로 출발하면 붙지 않음 |
| `ODO_ORDER`가 덜 붙음 | 앞뒤 두 줄에 함께 보이던 표시가 뒤 줄(`ODO_BACKWARD`)에만 보임 |
| `LONG_TRIP` 문구 | 법인차량의 기준 초과 문구가 VAL-10에서 V2-09로 |
| `lastOdo` | 며칠짜리 운행 사이에 다른 운행이 끼면 값이 달라질 수 있음(도착 시각 기준) |
| 설정의 `longTripKm` | 뜻이 "한 건 기준"에서 "하루 기준"으로. 기본값이 600에서 700으로 바뀌어, 저장한 설정이 없으면 하루짜리 운행의 600~700km는 더 이상 `LONG_TRIP`이 아님 |
| 운행기록부 엑셀의 목적지 칸 | 들른 곳과 도착지를 한 줄씩 적음. 해커톤 판에서 만든 운행은 `waypoint` 글을 `,`와 `→`로 나눠 같은 방식으로 적으므로, 경유지를 적은 기존 운행의 칸 모양이 바뀜. 주유가 두 건 이상이면 주유·카드 칸도 여러 줄 |
| `ORGANIZE_OVERDUE`가 기존 운행에도 붙음 | 도착지가 빈 채 3일이 지난 운행(해커톤 판에서 만든 것 포함)에 읽을 때 알림(`info`)으로 붙음. `info`만 있으면 `level: "ok"`이므로 담당자 확인 대기 건수는 늘지 않고 운전자 홈과 기록 요청 대상에만 잡힘 |

## 11. 설계와 다른 점

설계 문서는 고치지 않았고, 구현이 다르거나 문서에 없던 것을 정한 곳입니다.

| 곳 | 설계 | 구현 | 이유 |
| --- | --- | --- | --- |
| 이어받기 출발의 재검사 | POL-212는 열린 운행만 다시 확인 | 열린 운행이면 `PREV_TRIP_OPEN`, 그 밖의 POL-201 조건이 그사이 생겼으면 `START_PHOTO_REQUIRED`도 돌려줌 | 화면이 미리 본 뒤에 다른 사람이 같은 차를 쓰고 들어오면(④·⑤) 사진 없는 출발이 정책을 벗어나므로 |
| 사유로 하는 출발(사진 없음)과 열린 앞 운행 | 문서에 없음 | 저장은 받고 앞 운행은 닫지 않음. 앞 운행에 `OPEN_TOO_LONG`(다음 운행 출발) | 기존 화면이 이 길을 씀. 계기판 사진이 없어 앞 운행이 어디서 끝났는지 모름(POL-214와 같은 이유) |
| 도착값 < 출발값, 출발값이 `manual` | FR-105는 `photo`면 막고 이어받은 값이면 받음 | `manual`도 막음 | 사용자가 직접 넣은 값이라 해커톤 판처럼 VAL-01로 바로 알려 주는 편이 맞음 |
| 새 판정 문구 | 06-screens.md에 없음 | `CLOSED_BY_ADMIN`, `ODO_MISSING`, `prev_end_missing`, `OPEN_TOO_LONG`의 예약·다음 운행 이유를 새로 씀(8절, 3.1절) | 담당자 목록에 이유가 있어야 하는데 정해진 문구가 없음. 화면 규약 6장에 옮길 때 고쳐도 됨 |
| 정리 상태와 `ODO_REVERSED` | DR-307은 세 값이 채워지면 정리 끝 | 늦게 온 판독으로 `ODO_REVERSED`가 생기면 사람이 다시 저장할 때까지 정리 전 | FR-109의 "정리하기에 올림"을 지키려고 |
| 운행 중 출발값이 빈 운행 | FR-108 "출발 사진 판독이 끝나지 않았거나 실패한 운행도 여기에" | 정리 목록(`pending`)에 넣되 `organizeStatus`는 `in_use` | 운행 중인 운행의 정리 상태는 DR-307에서 "운행 중"이라서 |
| `lastOdo`와 도착값이 빈 운행 | NFR-404는 둘 다 도착 시각이 가장 늦은 끝난 운행 | 판정은 그 운행의 도착값이 비면 비교하지 않고, `lastOdo`는 도착값이 있는 운행 중 가장 늦은 것을 보이며, 출발 판단은 `prev_end_missing`으로 사진을 요청 | 빈 값과 비교하면 거짓 `ODO_GAP`이 생기고, 기존 화면은 `lastOdo`를 숫자 힌트로 씀 |
| 영수증 판독 | NFR-407 ⑤ 영수증도 같음 | 이번에는 계기판만 요청과 뗌. 영수증(`POST /api/photos?read=1`)은 지금처럼 요청이 끊기면 멈춤(① ③은 지켜짐, ②는 아님) | 범위. 늦게 온 영수증 값을 주유 건에 채우는 규칙이 문서에 없음 |
| 요청 ID 기록 시점 | NFR-405 | 저장이 끝난 뒤 같은 요청 ID 기록을 별도 처리로 저장. 저장과 기록 사이에 서버가 꺼지면 그 한 번은 다시 저장될 수 있음 | 기존 저장 함수들을 고치지 않고 모든 저장 POST에 같은 방식으로 붙이려고 |
| 통계의 운행 일수 | 문서에 없음 | 며칠짜리 운행은 지나는 평일마다 사용일로 셈(`activeDays`). 출발일도 평일일 때만 셈 | 출발일 하루만 세면 가동률이 낮게 나옴. 주말은 영업일 분모에 없으므로 출발일이든 그 뒤 날이든 뺌 |
| 검토 응답의 "구현할 때 주의할 점" | 요청서가 [review/design-review-response.md](review/design-review-response.md) 맨 아래 절을 가리킴 | 그 절이 파일에 없음. 검토 원문(design-review-antigravity.md)의 코드 지적(POST /api/trips 중복 저장, 메모리 요청 ID, lastOdo 기준, 예약 반납, 도착 주인 확인, OPEN_TOO_LONG의 다음 운행)을 반영 | |

## 12. 화면에서 눌러 볼 데이터 (seed)

서버가 처음 켜질 때(운영 `APP_ENV=prod`가 아니면, 또는 `SEED_SCENARIOS=true`) v2 흐름을 눌러 볼 운행을 한 번 넣습니다. 날짜는 켜진 날 기준이고, 사람은 기존 가상 사원(E01~E04)입니다. 이미 넣었거나 그 차 번호가 쓰이고 있거나 ERP 사원으로 바뀌어 E01~E04가 없으면 넣지 않습니다. `SEED_SCENARIOS=false`면 넣지 않습니다.

| 차 | 상황 | 볼 화면 |
| --- | --- | --- |
| `V07` | E01이 어제 다녀왔고 도착지가 빔 | E01의 정리하기(`pending`) |
| `V08` | E01이 그제 출발하고 도착을 안 남김 → 어제 E03의 출발 사진 값으로 닫힘 | E01의 보완(`supplement`, V2-05), 관리자 목록의 `CLOSED_BY_NEXT` |
| `V09` | E03이 어제 출발한 출장, 돌아오는 날은 내일, 들른 곳 1곳과 주유 1건 | 차 고르기의 출장 중(V2-35), 다른 사람이 고르면 V2-29 |
| `V10` | E04가 그제 출발, 돌아오는 날이 지났는데 열려 있음 | 차 고르기의 `prev_open`(V2-02), 관리자 닫기(FR-113), `OPEN_TOO_LONG` |

## 13. 화면 개발용 가짜 응답

`pnpm --dir web dev`는 기본으로 서버 없이 가짜 데이터(fixtures)로 돕니다(`VITE_USE_FIXTURES=false`면 실제 `/api`). 가짜 데이터 모드는 이 문서의 엔드포인트를 모두 같은 뜻으로 흉내 냅니다(409 본문, 요청 ID 재전송, 판독 상태, 정리 저장의 건별 결과, 판정 규칙). 코드는 `web/src/api/flowFixtures.ts`(엔드포인트)와 `web/src/api/rules.ts`(판정, rules.go·startcheck.go와 같은 규칙)이고, 사용법은 [10-web-notes.md](10-web-notes.md)입니다.

- 데이터는 브라우저 localStorage(`break.fixtures.v5`)에 남습니다. 처음 상태로 돌리려면 주소 뒤에 `?fixtures=reset`.
- 날짜와 시각은 가짜 데이터를 처음 만든 때 기준입니다(예: V11의 "조건 없음"은 직전 도착 2시간 뒤로 만듦). 몇 시간 지나 상태가 달라졌으면 `?fixtures=reset`. 사람은 기존 가상 사원이고, v2 흐름을 눌러 볼 사람은 **E01**(`V2_DEMO_EMPLOYEE_ID`)입니다. 관리자 동작은 E06으로 남습니다.
- 점검: `pnpm --dir web check`(브라우저 없이 아래 차와 갈래를 눌러 봄).

**차와 상태.** V07~V10은 12절의 서버 seed와 같고, V11~V14는 가짜 데이터에만 있습니다.

| 차 | 상태 | 눌러 볼 것 |
| --- | --- | --- |
| `V07` 아반떼 | E01이 어제 다녀옴, 도착지 빔(T31). 직전 도착 뒤 12시간 지남 | 정리하기, 차 고르기 `hours_passed`(V2-27) |
| `V08` 쏘나타 | E01의 운행(T32)이 E03의 출발 사진 값으로 닫힘(T33) | 보완(V2-05, V2-19, V2-61), 관리자 `CLOSED_BY_NEXT` |
| `V09` 카니발 | E03 출장 중(T34), 돌아오는 날 내일, 들른 곳 1곳·주유 1건 | 차 고르기 V2-35·V2-29, 다녀온 기록 `START_ODO_REQUIRED`(V2-31) |
| `V10` 스타리아 | E04 운행(T35)이 돌아오는 날 지났는데 열림 | `prev_open`(V2-02), 이어받기 출발 409 `PREV_TRIP_OPEN`, 관리자 닫기 |
| `V11` 그랜저 | 조건 없음. 이어받을 값 31,250. E01의 며칠짜리 운행(T36: 들른 곳 3곳, 주유 2건), 정리 기한 지난 운행(T37), 예약에서 온 운행(T38) | 사진 없이 출발("이 차로 출발"), 며칠짜리 일시, `ORGANIZE_OVERDUE` |
| `V12` 투싼 | E01 운행(T40)의 도착 사진을 계속 읽는 중 | 정리하기의 읽는 중 카드(CAP-04) |
| `V13` 레이 | E01 운행(T41)의 도착 사진 판독 실패(시간 초과) | 정리하기의 판독 실패 카드(V2-23) |
| `V14` K8 | 운행 기록도 등록 주행거리도 없음 | `no_history`(V2-03), 이어받기 출발 409 `START_PHOTO_REQUIRED` |

**주소 뒤 `?mock=` 갈래.** 판독 결과와 시간, 저장 중 생기는 일을 바꿉니다. 판독은 기본 0.9초 뒤 끝나고 누적 주행거리를 높은 확신으로 읽습니다.

| 값 | 무엇이 일어남 | 볼 화면 상태 |
| --- | --- | --- |
| `low` | 값을 읽었지만 확신 낮음 | CAP-11 |
| `none` | 숫자를 찾지 못함(`NONE`) | CAP-12 |
| `trip` | 구간 거리 화면(`TRIP`) | CAP-13 |
| `range` | 주행 가능 거리 화면(`RANGE`) | CAP-14 |
| `fail` | 기다리지 않는 판독은 실패(`failed`, `AI_FAILED`). 기다리는 예전 추출(`extractOdometer`)은 요청 자체가 실패 | CAP-15 |
| `slow` | 12초 뒤 끝남 | 5초 CAP-03, 10초 "직접 입력", 그 뒤 값 |
| `late` | 20초 뒤 끝남 | 읽는 중에 저장하면 운행에 값이 나중에 채워짐(FR-109), 정리하기에서 보임 |
| `hang` | 60초(서버 판독 제한) 뒤 `failed`, `AI_TIMEOUT` | 30초에 화면이 포기하고 판독 취소. 저장에 붙인 사진이면 끝까지 가서 시간 초과 |
| `race-open` | 이어받기 출발·다녀온 기록을 저장하는 순간 다른 사람이 같은 차를 엶 | 409 `PREV_TRIP_OPEN` / `START_ODO_REQUIRED`(V2-31) |
| `race-photo` | 저장하는 순간 직전 도착 뒤 다른 사람의 예약(기록 없음)이 생김 | 409 `START_PHOTO_REQUIRED`(V2-28) / `START_ODO_REQUIRED`(V2-32) |
| `changed` | 담당자가 닫기 직전 본인이 도착을 기록함 | 409 `TRIP_CHANGED` + `trip`(V2-48) |
| `partial` | 정리 저장에서 둘째·넷째… 카드가 한 번 실패(`INTERNAL`) | V2-44, 실패한 카드만 남음. 새 요청 ID로 다시 보내면 저장됨 |

갈래는 주소에 `?mock=`이 붙어 있는 동안만 적용됩니다. 화면을 옮기면 빠지므로 그 화면 주소 뒤에 다시 붙입니다(`?mock=late&fixtures=reset`처럼 함께 써도 됨).

## 14. 엑셀 내보내기 (FR-151~155, POL-207, POL-213)

`GET /api/trips/export`는 파일을, `GET /api/trips/export/preview`는 같은 질의로 그 파일에 무엇이 들어가는지를 JSON으로 돌려줍니다. 둘은 같은 선택 함수(`buildExport`, server/internal/api/export.go)를 거치므로 미리 보기의 숫자와 시트·첫 줄은 받은 파일과 같습니다.

### 14.1 질의 (두 엔드포인트 같음)

| 이름 | 값 | 없을 때 |
| --- | --- | --- |
| `form` | `logbook`(운행기록부) · `personal`(개인차량 정산서) · `review`(검토용 목록) | `kind=personal`이면 `personal`, 아니면 `logbook` |
| `from`, `to` | `YYYY-MM-DD`(시각을 보내도 됨). 출발 시각이 `from` 00:00부터 `to` 날짜가 끝날 때까지(KST, 23:59:59의 1초 안쪽까지 포함)인 운행 | 이번 달 1일 ~ 오늘 |
| `kind` | `corporate` · `personal` | `logbook`은 `corporate`, `personal`은 `personal`, `review`는 둘 다 |
| `vehicleIds` | 차량 ID를 쉼표로 이은 목록(`V01,V02`) | 전체 |
| `employeeIds` | 사번 목록 | 전체 |
| `departments` | 부서 이름 목록. 운행에 남은 부서로 고르고, 운행에 부서가 없으면 사원의 부서 | 전체 |
| `confirmedOnly` | `true`·`1`이면 확인 완료(`reviewStatus=confirmed`)만 | 확인 안 된 운행도 넣음 |
| `vehicleId`, `employeeId` | 예전 단수 질의. 그대로 동작하고 위 목록에 더해짐 | |

- 서로 다른 조건은 모두 맞아야 하고(그리고), 한 조건 안의 여러 값은 하나만 맞으면 됩니다(또는). 빈 값과 반복은 무시합니다.
- 잘못된 값은 400 `BAD_REQUEST`, `field`는 `form`, `from`, `to`(`to`가 `from`보다 빠르거나 조회 기간이 **최대 1년(366일)**을 넘을 때 포함 — `/api/trips`, `/api/reservations`, `/api/vehicles/{id}/availability`, `/api/stats`, `/api/trips/export(/preview)` 공통), `kind`, `confirmedOnly`.
- 이름에 쉼표가 든 부서는 고를 수 없습니다(쉼표가 구분자).

### 14.2 들어가는 운행 (POL-207)

1. 출발 시각이 기간 안. 며칠짜리 운행은 출발한 날(달)에 들어갑니다.
2. 차량·사람·부서·구분이 맞음.
3. 취소한 운행은 어디에도 넣지 않습니다(검토용 목록의 조건 시트에만 건수를 적음).
4. `confirmedOnly`면 확인 완료만.
5. 회사 양식(`logbook`, `personal`)은 끝나지 않은 운행과 출발값·도착값이 빈 운행을 넣지 않고 `excluded`로 셉니다(V2-45). 개인차량 정산서에서 구간 거리로 만든 운행(POL-206)은 거리만 있으면 넣습니다.
6. 검토용 목록은 끝나지 않은 운행도 넣고 도착 칸을 비웁니다. 그래서 `excluded`는 늘 0입니다.

### 14.3 파일 `GET /api/trips/export`

- `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
- `Content-Disposition: attachment; filename="{영문 이름}"; filename*=UTF-8''{한글 이름을 %로 인코딩}`. 화면은 `filename*`를 읽습니다.
- 한글 이름(POL-213): `{양식}_{시작일}_{끝일}[_{범위}][_확인완료만].xlsx`. 양식은 운행기록부·개인차량정산서·검토목록, 날짜는 `YYYYMMDD`. 범위는 고른 것만 차량, 부서, 사람 순으로 잇고, 하나면 차량번호·부서 이름·사람 이름, 여럿이면 `차량{N}대`·`부서{N}곳`·`{N}명`. `\ / : * ? " < > |`는 `-`로 바꾸고, 80자를 넘으면 범위를 `범위지정`으로 줄입니다.
- 영문 이름: `{form}_{YYYYMMDD}_{YYYYMMDD}[_confirmed].xlsx`.
- 직원 본인 받기(FR-154): 단수 `employeeId` 하나만 보내고 `employeeIds`·`vehicleIds`·`departments`·`confirmedOnly`가 없으면 `{양식}_{이름}_{시작일}_{끝일}.xlsx`. 내 기록 화면이 지금 이렇게 부릅니다. **관리자 화면은 사람을 하나만 골라도 `employeeIds`를 씁니다**(범위가 붙은 이름이 됨).

| 질의 | 한글 파일 이름 |
| --- | --- |
| `form=review&from=2026-12-01&to=2026-12-31` | `검토목록_20261201_20261231.xlsx` |
| `form=logbook&vehicleIds=V01` | `운행기록부_20261201_20261219_12가3456.xlsx` |
| `form=review&vehicleIds=V01,V02&confirmedOnly=true` | `검토목록_20261201_20261219_차량2대_확인완료만.xlsx` |
| `form=review&employeeIds=E01,E02,E03&vehicleIds=V01` | `검토목록_20261201_20261219_12가3456_3명.xlsx` |
| `form=personal&employeeId=E01`(본인 받기) | `개인차량정산서_한서진_20261201_20261219.xlsx` |

### 14.4 미리 보기 `GET /api/trips/export/preview`

```json
{
  "form": "review", "from": "2026-12-01", "to": "2026-12-19",
  "count": 4, "totalKm": 118, "unconfirmed": 2, "emptyDestination": 0, "multiDay": 0, "excluded": 0,
  "fileName": "검토목록_20261201_20261219_차량2대.xlsx",
  "sheets": [
    {"name": "목록", "rows": 4, "note": "운행 하나에 한 줄"},
    {"name": "차량별", "rows": 2, "note": "차량마다 한 줄"},
    {"name": "사람별", "rows": 3, "note": "사람마다 한 줄"},
    {"name": "조건", "rows": 16, "note": "이 파일을 만든 조건"}
  ],
  "head": {
    "sheet": "목록",
    "columns": ["구분", "출발 일시", "도착 일시", "…48칸…", "운행 ID"],
    "rows": [["법인차량", "2026-12-18 08:30", "2026-12-18 10:30", "1", "K5", "12가3456", "…", "T01"]]
  }
}
```

| 필드 | 뜻 |
| --- | --- |
| `form` | 실제로 쓴 양식(기본값을 채운 값) |
| `from`, `to` | 실제로 쓴 기간, `YYYY-MM-DD` |
| `count` | 파일에 들어가는 운행 수. 검토용 목록은 목록 시트의 줄 수, 회사 양식은 시트들의 줄 합 |
| `totalKm` | 그 운행들의 주행거리 합(값이 빈 운행은 더하지 않으며 역전 운행 거리는 0으로 클램프). 검토용 목록 1행의 주행거리 합계와 같음 |
| `unconfirmed` | **확인 대기 건수**(`review.waiting`과 동일): 끝난 운행 중 `level`이 `check` 또는 `mismatch`이면서 아직 `confirmed`가 아닌 운행 수(정상 `ok`·`info` 단독·운행 중·취소 제외). `stats.summary.unconfirmed`도 같은 정의로 통일 |
| `emptyDestination` | 그중 끝난 운행인데 도착지(`destination`)가 빈 운행. 끝나지 않은 운행은 세지 않음(POL-210) |
| `multiDay` | 그중 끝난 운행인데 출발 날짜와 도착 날짜(KST)가 다른 운행 |
| `excluded` | 기간·범위·확인 조건에는 맞지만 이 양식이라서 빠지는 운행: 회사 양식에서 끝나지 않았거나 출발값·도착값이 빈 운행. 검토용 목록은 0. 취소한 운행은 세지 않음 |
| `fileName` | 내려받을 때의 한글 파일 이름(`filename*`와 같음) |
| `sheets` | 파일의 시트를 순서대로 `{name, rows, note}`. `rows`는 머리줄·합계 줄을 뺀 데이터 줄 수. `note`는 운행기록부는 차종, 정산서는 "부서 이름", 검토용 목록은 시트 설명. 운행이 없으면 회사 양식은 시트 하나에 `rows: 0`, `note: "운행 없음"`. 개인차량 정산서의 숨은 드롭다운 시트(`목록`)는 넣지 않음 |
| `head` | 첫 시트의 머리글(`columns`)과 첫 다섯 줄(`rows`). 칸은 모두 글자이고 엑셀에서 보이는 모양 그대로(검토용 목록의 날짜는 `2026-12-18 08:30`, 숫자는 `25,000`, 빈 값은 `""`). 운행이 없으면 `rows: []` |

배열(`sheets`, `columns`, `rows`)은 비어도 `null`이 아니라 `[]`입니다.

### 14.5 검토용 목록 파일 (`form=review`)

시트 네 장: **목록, 차량별, 사람별, 조건**. 칸 정의는 [05-functions.md](05-functions.md) 1.1절, 순서는 [목업 검토 결정](review/mockup-review-response.md) R-41~R-43.

- **목록**: 운행 하나에 한 줄, 차량번호 → 출발 일시 순. 1행 합계(`SUBTOTAL(109,…)`, 자동 필터로 거른 줄만 더함. 누적 주행거리 칸은 더하지 않음), 2행 머리줄, 3행부터 운행. 자동 필터는 2행부터 마지막 줄까지, 틀 고정은 1~2행과 A~G(구분~사용자). 48칸이고 운행 ID가 맨 끝(AV).
- 날짜는 엑셀 날짜 값(`yyyy-mm-dd hh:mm`), 숫자는 숫자 값(`#,##0`, ℓ과 도로 거리는 `#,##0.0`). 값이 없는 칸은 0이 아니라 빈칸. 판정은 늘 "정상·확인 필요·불일치" 글자로 쓰고 글자색은 그 뜻을 거듭할 뿐입니다. 판정 이유는 화면 문장을 심한 순서로 한 줄씩.
- **차량별**: 차량마다 한 줄. 차종, 차량번호, 구분, 운행 건수, 총 주행거리, 일반 업무 거리, 출퇴근 거리, 일반 업무 비율(%), 기록 없는 구간 합계, 주유 건수·주유량·주유 금액·법인카드 금액·개인카드 금액, 확인 필요·불일치·미확인 건수, 기간 첫 출발값, 기간 마지막 도착값. 1행 합계(업무 비율은 합계 줄의 업무 거리 ÷ 총 주행거리). 주유량은 목록처럼 운행마다 소수 둘째 자리로 반올림한 값을 더하므로 목록 합계와 같습니다.
- **사람별**: 사람마다 한 줄. 사용자, 부서, 법인차량 운행 건수, 개인차량 운행 건수, 총 주행거리, 일반 업무 거리, 출퇴근 거리, 개인차량 경비 합계, 정리 전 건수, 확인 필요·불일치·미확인 건수. 1행 합계. 부서는 기간 안 그 사람의 가장 늦은 출발 운행에 남은 부서입니다(부서를 옮긴 사람은 새 부서). 개인차량 경비 합계는 목록에서 경비가 있는 운행이 하나도 없으면 0이 아니라 빈칸입니다.
- **조건**: 양식, 기간, 기간 기준(출발일), 구분, 차량, 사람, 부서, 확인 상태, 만든 시각, 유류 단가, 들어간 운행 수, 그중 끝나지 않은 운행, 넣지 않은 운행(취소), 그리고 기록 없는 구간·업무 비율·개인차량 유류비의 계산 방법.
- 인쇄는 가로, 폭 한 쪽, 1~2행 반복. 조건 시트도 가로, 폭 한 쪽이고 1행(머리줄)을 반복합니다.
- `고쳤는지` 칸은 AI가 읽은 값과 저장된 값이 같은 쪽(출발 또는 도착)에 함께 있을 때만 채웁니다. AI가 읽은 출발만 있고 출발값이 비어 있으면 빈칸입니다.

운행기록부·개인차량 정산서는 회사 양식이라 칸을 바꾸지 않았습니다. 여러 개 고르기, 파일 이름, 미리 보기만 더했습니다. 운행기록부는 차량마다, 정산서는 사람이 둘 이상이면 사람마다 시트입니다. 시트 이름은 엑셀 한도 31자 안으로 줄이고, 같은 이름이 겹치면 `(2)`, `(3)`…을 붙입니다(붙인 뒤에도 31자 안).

## 15. 정비 소모품 예상 도래일과 사진·판독 값 보관

### 15.1 정비 알림의 `dueDateEstimate` (`GET /api/maintenance/alerts`)

```json
{"vehicleId": "V02", "kind": "consumable", "item": "엔진오일·필터", "dueAt": "2027-03-01", "dueOdo": 40500,
 "remainingDays": 72, "remainingKm": 392, "level": "check", "dueDateEstimate": "2027-01-31", "…": "…"}
```

`YYYY-MM-DD`(KST). 오늘 + ⌈남은 km ÷ 하루 평균 km⌉일. 하루 평균은 최근 90일 동안 끝난 그 차 운행(취소 제외, 출발·도착값이 있는 것)의 주행거리 합 ÷ 90입니다. **없는 경우**(키가 빠짐): 소모품 알림이 아님(검사·보험), 남은 거리가 없거나 이미 넘김, 최근 90일 운행이 3건 미만, 평균이 0, 그 소모품의 `dueAt`이 예상 날짜와 같거나 더 이름. 주행 추세로 어림한 예상 날짜이므로 화면에서는 법정·권장 기한(`dueAt`)과 구별해 표시합니다.

### 15.2 사진 원본·초기 판독 값 보관과 `cmd/odo-eval` ([17-final-scope.md](17-final-scope.md) 3.3·6장)

- 각 운행은 원본 계기판 사진(`startPhotoId`·`endPhotoId` / `photoUrl`), AI가 처음 읽은 값(`odoAi.start`·`odoAi.end`), 최종 저장 값(`startOdo`·`endOdo`)을 보관합니다.
- 계기판 사진 업로드 시 누적 주행거리 판독 한 번만 수행하며, 연료·주행 가능 거리·경고등 같은 차 상태 추가 호출이나 별도 AI 호출 기록·품질 집계 저장소는 두지 않습니다.
- 오프라인 판독 평가 도구(`server/cmd/odo-eval`)는 `POST /api/odometer/extract`에 `eval=1`을 보낼 때 응답에만 일회성으로 실리는 `eval` 메타데이터(지연 시간·토큰·원문)를 읽어 측정하며 저장소에 기록을 남기지 않습니다.

## 16. 개인차량 구간 거리 (FR-131~134, POL-206, DR-306)

개인차량으로 다녀온 출장은 계기판을 보지 않고 정해 둔 구간 거리로 정산합니다. 서버가 사람별 구간 목록을 저장하고, `POST /api/trips`가 `route`를 받아 누적 주행거리 없는 운행 한 건을 만듭니다 `[관찰]` (api/personal_routes.go, api/trips.go `buildRouteTrip`, rules.go). 이 절의 예시는 테스트 서버(가상 사원 E01, 가상 개인차량 V05)의 실제 응답입니다.

### 16.1 구간 목록

| 엔드포인트 | 응답 |
| --- | --- |
| `GET /api/employees/{employeeId}/routes` | 200 `{"routes": [Route]}`. 최근에 쓰거나 저장한 순 |
| `POST /api/employees/{employeeId}/routes` | 새 구간이면 201 `Route`. 같은 출발지·도착지(앞뒤 공백 무시)가 있으면 그 구간의 `oneWayKm`만 바꾸고 200 `Route` |
| `DELETE /api/employees/{employeeId}/routes/{routeId}` | 204, 본문 없음. 이 구간으로 만든 운행은 그대로(운행이 거리와 `routeId`를 따로 가짐) |

```json
POST /api/employees/E01/routes
{"from": "용인 본사", "to": "오창 사업장", "oneWayKm": 93}

201 {"id": "RT01", "from": "용인 본사", "to": "오창 사업장", "oneWayKm": 93,
     "roadKm": null, "roadChecked": false, "farFromRoad": false, "lastUsedAt": null}
```

같은 출발지·도착지로 `oneWayKm: 92`를 다시 보내면 200이고 `id`는 `RT01` 그대로입니다. 거꾸로 된 방향(오창 사업장 → 용인 본사)은 다른 구간입니다.

| `Route` 필드 | 타입 | 뜻 |
| --- | --- | --- |
| `id` | string | `RT01`, `RT02`… 지운 구간의 ID는 다시 쓰지 않음 |
| `from`, `to` | string | 앞뒤 공백을 뗀 출발지·도착지 |
| `oneWayKm` | number | 편도 거리, 1~1000의 정수 |
| `roadKm` | number \| null | 서버가 조회한 편도 도로 거리(소수 한 자리). 조회하지 않았거나 못 했으면 `null` (FR-134) |
| `roadChecked` | boolean | `roadKm`이 있으면 `true` |
| `farFromRoad` | boolean | `|oneWayKm − roadKm| > roadKm × 0.2 + 2`. `roadKm`이 없으면 `false` (POL-206) |
| `lastUsedAt` | string \| null | 이 구간을 `routeId`로 고른 운행을 마지막으로 저장한 시각 |

**도로 거리 조회(FR-134).** 서버에 있는 도로 거리 조회(운행의 `routeKm`을 채우는 것과 같은 것, Kakao 또는 OSRM)는 좌표로만 찾습니다. 그래서 요청에 좌표 네 칸 `fromLat`, `fromLng`, `toLat`, `toLng`을 **모두** 보냈을 때만 저장하기 전에 한 번 조회합니다(최대 8초). 좌표가 없거나, 조회가 꺼져 있거나, 실패하면 `roadKm: null`, `roadChecked: false`이고 저장은 받습니다. 좌표 없이 다시 저장하면 전에 조회한 도로 거리를 그대로 둡니다. 계약에 없던 칸이라 보내지 않아도 됩니다 `[관찰]` (api/personal_routes.go).

```json
POST /api/employees/E01/routes
{"from": "용인 본사", "to": "청주 협력사", "oneWayKm": 93,
 "fromLat": 37.24, "fromLng": 127.17, "toLat": 36.64, "toLng": 127.49}

201 {"id": "RT02", "from": "용인 본사", "to": "청주 협력사", "oneWayKm": 93,
     "roadKm": 71.6, "roadChecked": true, "farFromRoad": true, "lastUsedAt": null}
```

(이 예시의 71.6km는 테스트용 가짜 조회기의 값입니다.)

**정렬.** `lastUsedAt`과 마지막 저장 시각 중 늦은 쪽이 최근인 순, 같으면 ID가 큰 순입니다.

**오류.**

| 경우 | 상태 | `code` | `field` | `message` |
| --- | --- | --- | --- | --- |
| 출발지가 비었거나 공백 | 400 | `BAD_REQUEST` | `from` | 출발지를 입력해 주세요. |
| 도착지가 비었거나 공백 | 400 | `BAD_REQUEST` | `to` | 도착지를 입력해 주세요. |
| `oneWayKm` 없음 | 400 | `BAD_REQUEST` | `oneWayKm` | 편도 거리를 입력해 주세요. |
| `oneWayKm` ≤ 0 | 400 | `BAD_REQUEST` | `oneWayKm` | 편도 거리는 1km 이상으로 입력해 주세요. (V2-43) |
| `oneWayKm` > 1000 | 400 | `BAD_REQUEST` | `oneWayKm` | 편도 거리는 1,000km 이하로 입력해 주세요. |
| `oneWayKm`이 정수가 아님(12.5, 글자) | 400 | `BAD_REQUEST` | `oneWayKm` | 형식 오류 |
| 좌표를 일부만 보냄 | 400 | `BAD_REQUEST` | 빠진 첫 칸(`fromLat`…) | 좌표는 네 칸을 모두 보내야 합니다 |
| 없는 사원 | 404 | `NOT_FOUND` | | |
| 지울 구간이 없거나 다른 사람의 구간 | 404 | `NOT_FOUND` | | |

### 16.2 구간 거리 운행 `POST /api/trips` + `route`

```json
POST /api/trips
{"requestId": "…날마다 다른 값…", "employeeId": "E01", "vehicleId": "V05",
 "route": {"routeId": "RT01", "from": "용인 본사", "to": "오창 사업장", "oneWayKm": 92, "roundTrip": true},
 "startedAt": "2026-12-19T08:30:00+09:00", "endedAt": "2026-12-19T12:10:00+09:00",
 "tripType": "국내출장", "clientName": "가상정밀", "tollCost": 6800, "projectCode": "P01"}

200 {"id": "T91", "vehicleId": "V05", "kind": "personal", "employeeId": "E01",
     "origin": "용인 본사", "destination": "오창 사업장",
     "startOdo": null, "endOdo": null, "startOdoSource": "route", "endOdoSource": "route",
     "distanceKm": 184, "routeKm": null,
     "route": {"routeId": "RT01", "oneWayKm": 92, "roundTrip": true},
     "checks": [], "level": "ok", "status": "completed",
     "organizeStatus": "done", "organizedAt": "2026-12-19T13:00:00+09:00",
     "returnDate": "2026-12-19", "tripType": "국내출장", "clientName": "가상정밀", "tollCost": 6800, …}
```

- **한 번 부르면 한 건.** 여러 날을 고르면 화면이 날마다 다른 `requestId`로 한 번씩 부릅니다(FR-132, NFR-405). 같은 `requestId`로 다시 보내면 처음 응답을 그대로 돌려주고 `Idempotent-Replay: true`를 붙입니다(새 운행을 만들지 않음).
- **개인차량만.** 법인차량이면 400 `ROUTE_PERSONAL_ONLY`. 다른 사람의 개인차량이면 지금처럼 403 `PERSONAL_NOT_OWNER`.
- **누적 주행거리 쪽 칸은 거부합니다(무시하지 않음).** `startOdo`, `endOdo`, `startPhotoId`, `endPhotoId`, `manualReason`, `endPhotoMissingReason` 중 하나라도 값이 있으면 400 `ROUTE_NO_ODO`, `field`는 그 칸 이름. 빈 글자나 `null`은 보내지 않은 것으로 봅니다.
- **시각.** `startedAt`, `endedAt`이 둘 다 필요합니다(없으면 400 `BAD_REQUEST`, `field` 그 칸). 미래면 `TIME_IN_FUTURE`, 도착이 출발보다 늦지 않으면 `TIME_REVERSED`(4.4절과 같음).
- **구간 칸.** `route.from`, `route.to`, `route.oneWayKm`은 16.1절과 같은 규칙이고 오류의 `field`는 `route.from`, `route.to`, `route.oneWayKm`입니다. `routeId`는 빼거나 `null`이어도 됩니다. 보냈는데 이 사람의 구간이 아니면 400 `BAD_REQUEST`, `field: "route.routeId"`.
- **운행에 남는 것.** `startOdo`·`endOdo`는 `null`, 출처는 둘 다 `route`, `distanceKm` = `oneWayKm` × (왕복이면 2), `origin` = `from`, `destination` = `to`, `route` = `{routeId, oneWayKm, roundTrip}`(`routeId`는 보낸 값 또는 `null`). 도착지가 있으므로 바로 `organizeStatus: done`입니다. 거리는 운행이 따로 가지므로 나중에 구간을 고치거나 지워도 이 운행은 그대로입니다.
- **`routeId`를 보내면** 그 구간의 `lastUsedAt`이 저장 시각으로 바뀝니다. 보내지 않으면 구간 목록은 바뀌지 않습니다.
- **도로 거리.** 이 사람의 구간 중 출발지·도착지가 같은 구간(보낸 `routeId`의 구간이 같으면 그것)에 `roadKm`이 있으면 운행의 `routeKm`(편도 도로 거리)과 좌표에 옮겨 적고 `ROUTE_FAR`를 판정합니다. 운행을 만들 때 따로 조회하지 않습니다.
- **나머지 칸**(`projectCode`·`projectName`·`tripType`·`clientName`·`tollCost`·`parkingCost`·`dailyAllowance`·`holidayPay`·`etcCost`·`expenseAccount`·`accountTitle`·`docNo`·`memo`·`stops`/`waypoint`·`fuels`/`fuel`·`usage`)은 4.4절과 같이 받고 같은 검사를 합니다. 예약(`reservationId`)은 쓰지 않습니다. `returnDate`는 출발한 날입니다.
- 같은 사람·같은 차·같은 날의 구간 거리 운행이 이미 있어도 받습니다. 판정에 표시하지 않으니 화면이 저장 전에 V2-13으로 알립니다.

**오류 코드 정리.**

| 상태 | `code` | `field` | 언제 |
| --- | --- | --- | --- |
| 400 | `ROUTE_PERSONAL_ONLY` | `vehicleId` | 법인차량. message "구간 거리는 개인차량 기록에만 쓸 수 있습니다. 내 개인차량을 골라 주세요." |
| 400 | `ROUTE_NO_ODO` | 보낸 칸 | 누적 주행거리·사진·사유 칸이 있음. message "구간 거리로 기록하는 운행에는 누적 주행거리, 계기판 사진, 사유를 넣지 않습니다." |
| 403 | `PERSONAL_NOT_OWNER` | `vehicleId` | 다른 사람의 개인차량 |
| 400 | `BAD_REQUEST` | `route.from`, `route.to`, `route.oneWayKm`, `route.routeId`, `startedAt`, `endedAt`, `vehicleId`, `employeeId` | 칸 검사 |
| 400 | `TIME_IN_FUTURE`, `TIME_REVERSED` | `startedAt`/`endedAt` | 시각 |

**만든 뒤에도 누적 주행거리는 넣지 못합니다.** 관리자 수정(`PATCH /api/admin/trips/{id}`), 담당자 닫기(`POST /api/admin/trips/{id}/close`), 정리하기의 `startOdo`·`endOdo`는 구간 거리 운행에 400 `ROUTE_NO_ODO`입니다. 정리하기에서 도착지·들른 곳·주유를 고치는 것과 `PATCH /api/trips/{id}`의 들른 곳·주유는 됩니다(돌아오는 날은 운행 중일 때만이라 409). 끝난 운행이라 취소(`/cancel`)는 다른 끝난 운행처럼 되지 않습니다. 서버에 목적(`purpose`) 칸은 없어 보내도 무시합니다(용도는 `tripType`·`memo`).

### 16.3 판정 (POL-206)

| | 구간 거리 운행에 |
| --- | --- |
| 붙지 않음 | `ODO_GAP`, `ODO_BACKWARD`, `ODO_ORDER`, `ODO_MISSING`, `ODO_REVERSED`, `ZERO_DISTANCE`, `MANUAL_ODO`, `START_PHOTO_MISSING`, `AI_EDITED`, `LOW_CONFIDENCE`, `EXIF_MISSING`, `EXIF_MISMATCH`, `LONG_TRIP`(거리·속도 모두), `ORGANIZE_OVERDUE`, `OPEN_TOO_LONG` |
| 붙음 | `TIME_REVERSED`(저장 전에 막으므로 사실상 없음), `TIME_OVERLAP`(같은 사람의 다른 운행과 겹침), `ROUTE_FAR` |

- **`ROUTE_FAR`**(확인 필요 `check`): 도로 거리를 아는 운행에서 `|oneWayKm − routeKm| > routeKm × 0.2 + 2`. 문구 "넣은 편도 {N}km가 도로 거리 {M}km와 {D}km 차이 납니다." `{M}`은 반올림한 도로 거리, `{D}` = `|N − M|`. 왕복이어도 편도로 비교합니다. 예: 편도 93km, 도로 71.6km → "넣은 편도 93km가 도로 거리 72km와 21km 차이 납니다." 도로 50km면 편도 38~62km는 붙지 않고 37km·63km부터 붙습니다.
- **`TIME_OVERLAP`**: 같은 사람이 어느 차로든 남긴 누적 주행거리 운행(도착한 것)과 시간이 겹치면 **구간 거리 운행에** 붙습니다(불일치). 이유 문구는 내부 운행 ID 없이 시각과 차종(또는 차량번호)으로 "{같은 날 HH:MM | M/D HH:MM} {차량} 운행과 시간이 겹칩니다. 일시를 확인해 주세요."입니다(S8). 상대 운행에는 붙지 않습니다. 구간 거리 운행끼리는 비교하지 않습니다(하루 두 번을 허용하므로).
- **다른 운행에 미치는 영향 없음**: 같은 차의 다른 운행은 구간 거리 운행을 직전 운행·다음 운행으로 보지 않습니다. 연속성(`ODO_GAP`·`ODO_BACKWARD`), 순서(`ODO_ORDER`), 같은 차 시간 겹침·같은 운행, 도착 미기록(`OPEN_TOO_LONG`) 모두 구간 거리 운행이 없는 것처럼 판정합니다. 출발 판단(`start-check`)의 이어받을 출발값과 `prevTrip`, 차의 `lastOdo`도 구간 거리 운행을 건너뛴 마지막 누적 주행거리 운행에서 나옵니다.

### 16.4 엑셀·통계

- **개인차량 정산서**: 들어갑니다. 출발지 = `from`, 도착지 = `to`, 소요거리 = `distanceKm`(왕복이면 편도 × 2). 출발값·도착값이 없어도 `excluded`로 세지 않습니다(14.2절 5).
- **검토용 목록**: 들어갑니다. 출발·도착 누적 주행거리는 빈칸, 출발 출처·도착 출처는 "구간 거리", 주행거리는 `distanceKm`, AN칸 편도·왕복은 "편도" 또는 "왕복". 누적 주행거리로 남긴 개인차량 운행과 법인차량 운행의 편도·왕복 칸은 빈칸입니다. 기록 없는 구간은 비교하지 않으므로 빈칸, 도로 거리 칸은 운행의 `routeKm`(편도). 미리 보기도 같습니다.
- **운행기록부**: 들어가지 않습니다(법인차량 양식). `kind=personal`로 운행기록부를 부르면 `excluded`로 셉니다.
- **통계(`GET /api/stats`)**: 끝난 구간 거리 운행은 `distanceKm`으로 차량·사람·부서의 운행 건수와 거리에 들어갑니다(개인차량 유류비는 지금처럼 거리 × 단가). 기록 없는 구간 합계에는 들어가지 않습니다.

### 16.5 화면 작업자가 알아야 할 점

- **누적 주행거리를 지어내 보내지 않습니다.** 지금 화면은 다녀온 기록에 가짜 출발값·도착값을 넣어 보내는데, `route`를 보내면 그 값들이 있을 때 400 `ROUTE_NO_ODO`입니다. 사유 칸(`manualReason`, `endPhotoMissingReason`)에 메모를 넣던 것도 같은 이유로 거부되니 메모는 `memo`로 보냅니다.
- **`roundTrip`을 꼭 보냅니다.** 빠지면 편도(`false`)입니다.
- **`oneWayKm`은 정수입니다.** 소수는 400입니다.
- **도로 거리.** 좌표를 보내지 않으면 `roadKm`은 늘 `null`이고 V2-12("도로 거리와 대조하지 못했습니다.")를 보여 주면 됩니다. `farFromRoad`가 `true`면 V2-11. 운행을 만든 뒤 판정에 `ROUTE_FAR`가 붙는 것도 같은 조건입니다.
- **화면에서 구간 목록을 따로 만들지 않습니다.** 지금 화면이 운행 목록에서 구간과 도로 거리를 어림하는 대신 `GET …/routes`를 씁니다. 구간을 고친 뒤 저장한 운행만 새 거리를 씁니다.
- **같은 날 두 번.** 서버는 막지도 표시하지도 않습니다. V2-13은 화면이 이미 그 날에 구간 거리 운행이 있는지 보고 보여 줍니다(`GET /api/trips?employeeId=…&vehicleId=…`의 `startOdoSource: "route"`).
- **목록·상세에서** `startOdo`·`endOdo`가 `null`이고 `startOdoSource`가 `route`이면 누적 주행거리 대신 "구간 거리 {oneWayKm}km · 편도/왕복"으로 그립니다. 이 운행의 `startPhotoPolicy`(빈 기존 값을 읽는 규칙 때문에 `always`로 나옴)와 사진 칸은 뜻이 없으니 그리지 않습니다.
- **`web/src/api/rules.ts`** 가짜 데이터 판정에 `ROUTE_FAR`와 위 판정 차이를 맞춰야 합니다.

### 16.6 눌러 볼 데이터 (seed)

12절과 따로 한 번 넣습니다(따로 표시해 둠). 가상 사원 E01과 E01의 개인차량 V05가 있고 E01의 구간이 하나도 없을 때만 넣습니다. 값은 모두 가상입니다.

| 무엇 | 내용 |
| --- | --- |
| 구간 | E01의 "용인 본사 → 평택 협력사", 편도 56km. 도로 거리는 지어내지 않음(`roadKm: null`) |
| 운행 | V05로 닷새 전 08:40~17:00 왕복 112km(`routeId` 있음), 나흘 전 09:30~10:50 편도 56km(`routeId` 있음), 같은 날 16:10~17:35 돌아오는 편도 56km(반대 방향이라 `routeId: null`). 모두 정리 끝, 판정 없음 |

## 17. 업무 사이트 다듬기 ([17-final-scope.md](17-final-scope.md) §2~§3)

### 17.1 평소 거리 대조 `USUAL_FAR` (S1, [17-final-scope.md](17-final-scope.md) 3.3)

- **모집단**: 취소되지 않고 끝난 법인차량(`kind != "personal"`, 구간 거리 제외) 운행 가운데, **이 운행 출발 시각 이전 180일 이내**(미래 운행 제외)이고, 들른 곳(`stops`/`waypoint`)이 없으며, 출발일과 도착일(KST `YYYY-MM-DD`)이 같은 하루짜리 양수 거리 운행 중 정규화 목적지(공백과 괄호 `()[]{}（）【】` 제거·소문자 변환)가 같은 다른 운행이 **3건 이상**일 때 거리 중앙값을 구합니다. 차종·차량은 구분하지 않습니다.
- **판정**: 판정 대상 운행 역시 끝난 하루짜리 무경유 법인 운행이고, 중앙값이 20km 이상이고 이번 거리가 중앙값보다 **40%와 15km를 모두 넘게** 길면(`거리 − 중앙값 > 중앙값 × 0.4` 그리고 `거리 − 중앙값 > 15`) `USUAL_FAR`(등급 `check`)를 붙입니다. 평소보다 짧은 운행과 평소 거리 20km 미만 목적지는 판정하지 않습니다. 법인차량 검증에는 바깥 지도 경로 거리를 쓰지 않습니다.
- **이유 문구**: `"{목적지} 운행은 보통 약 {반올림 중앙값}km인데 이번에는 {거리}km입니다."`
- **응답 필드**: 기준 모집단이 3건 이상이면 `USUAL_FAR` 판정이 붙지 않은 정상 운행이라도 운행 응답(단건 상세 `GET /api/trips/{id}`, `GET /api/admin/trips/{id}` 포함)과 차량별 보기(`GET /api/admin/ledger/{vehicleId}`의 `rows[].trip.usualDistanceKm`)에 `usualDistanceKm`(반올림 정수 km)을 참고 값으로 내려줍니다(저장소에는 적지 않음).

### 17.2 운전자 찾기 `GET /api/admin/who-drove` (S2)

- **질의**: `at`(필수, ISO 8601 또는 `2026-12-18T14:20`, 없으면 400 `field: "at"`), `plate`(선택, 공백·하이픈 무시), `vehicleId`(선택). 차량을 지정하지 않으면 전체 차량에서 찾고 `vehicle`은 `null`입니다.
- **운행 매칭**: 취소된 운행은 빼고, `at`을 포함하는 운행(`startAt <= at <= endAt`, 열린 운행은 현재 시각 또는 돌아오는 날 끝까지)이 있으면 모두 `match: "covering"`으로 돌려줍니다. 포함하는 운행이 하나도 없을 때만 앞뒤 3시간 안의 가장 가까운 운행 1건을 `match: "nearest"`로 돌려줍니다.
- **예약 매칭**: 취소되지 않은 예약 중 `startAt <= at <= endAt`인 예약을 함께 돌려줍니다.

```json
{
  "at": "2026-12-18T14:20:00+09:00",
  "vehicle": {"id": "V01", "plateNo": "12가3456", "model": "K5", "...": "..."},
  "trips": [
    {
      "tripId": "T02",
      "vehicleId": "V01",
      "plateNo": "12가3456",
      "plate": "12가3456",
      "model": "K5",
      "employeeId": "E03",
      "employeeName": "이수아",
      "department": "기술지원팀",
      "startAt": "2026-12-18T14:00:00+09:00",
      "endAt": "2026-12-18T15:15:00+09:00",
      "origin": "평택 사업장",
      "destination": "용인 본사",
      "stops": [],
      "status": "completed",
      "match": "covering"
    }
  ],
  "reservations": [
    {
      "id": "R02",
      "vehicleId": "V01",
      "plateNo": "12가3456",
      "plate": "12가3456",
      "model": "K5",
      "employeeId": "E03",
      "employeeName": "이수아",
      "department": "기술지원팀",
      "startAt": "2026-12-18T13:30:00+09:00",
      "endAt": "2026-12-18T15:30:00+09:00",
      "destination": "용인 본사",
      "status": "returned"
    }
  ]
}
```

### 17.3 기록 요청 (S3)

- **`POST /api/admin/record-requests`**: `{tripIds: string[], note?: string}`을 받아 사원(`employeeId`)별로 묶어 저장하고 `{requests: [...]}`를 돌려줍니다. `tripIds`가 비었거나 취소된 운행이 있으면 400, 없는 운행이면 404입니다. 같은 직원의 기존 열린 요청에 남은 미해소 운행이 새 요청에 모두 포함되면 기존 열린 요청을 닫아 중복 표시를 막습니다.
- **`kind` 분류**:
  - `arrival_missing`: 열린 운행 (`"{MM.DD} {차종} 도착 기록 없음"`)
  - `supplement`: 다음 출발값으로 마무리되어 보완이 필요한 운행 (`"{MM.DD} {차종} 보완 전"`)
  - `organize_overdue`: 정리 기한이 지난 도착지 빈칸 운행 (`"{MM.DD} {차종} 정리 기한 지남"` — 판정 등급은 `info`여서 확인 대기에서는 빠지지만 기록 요청 대상에는 계속 포함됨)
  - `destination_empty`: 도착지가 비어 있는 끝난 운행 (`"{MM.DD} {차종} 도착지 비어 있음"`)
  - `mismatch`: 그 밖의 숫자 확인 필요 운행 (`"{MM.DD} {차종} 숫자 확인 필요"`)
- **`POST /api/admin/reservations/{id}/check-request`** (12/21): 출발 시각이 지나도 출발하지 않은 예약(배차 현황 "미출발")의 예약자에게 확인을 요청합니다. 본문 `{note?}`. 기록 요청 하나(`tripIds: []`, `items: [{reservationId, kind: "reservation_check", label: "{MM.DD HH:MM} {차종} 예약 출발 확인"}]`)를 만들어 `{request}`로 돌려주고, 직원 홈의 담당자 요청(`GET /api/record-requests`)에 함께 실립니다. 같은 예약의 열린 요청은 새 요청으로 바뀝니다. 예약이 `active`가 아니게 되면(출발·반납·취소) 저절로 닫힙니다. 배차 현황의 미출발 상태·할 일에 `requestedAt`이 붙습니다. `active`가 아니면 `409 RESERVATION_NOT_ACTIVE`, 없는 예약은 404.
- **`GET /api/record-requests?employeeId=`**: 해당 직원의 열린 요청(`resolvedAt == null`)만 `{requests: [...]}`로 돌려줍니다.
- **`GET /api/admin/record-requests?month=YYYY-MM`**: 월(요청 생성월 또는 대상 운행 출발월, 생략하면 전체)의 요청 목록 `{requests: [...]}`를 돌려줍니다.
- **자동 닫힘**: 조회할 때 요청 안의 모든 항목 조건이 풀렸으면(도착 기록, 보완 저장, 도착지 입력, 불일치 해소·관련 칸(`startOdo`·`endOdo`·`startedAt`·`endedAt`·`destination`·`objection`) 수정·확인 완료, 또는 운행 취소; 주유·돌아오는 날 등 무관한 편집은 제외) `resolvedAt`에 시각을 기록해 자동으로 닫습니다.

### 17.4 월 현황 `GET /api/admin/overview` 및 집계 기준 통일 (S4)

- **기준(`basis`)**: `"출발일 기준 · 취소 제외"`. KST 출발 시각이 해당 월(`?month=YYYY-MM`, 생략하면 이번 달) 안에 있는 운행을 세며, `?kind=corporate|personal`(기본값 `corporate`, 18.1절)로 구분을 거릅니다. `GET /api/stats`는 종료일(`to`, `?month=`의 월말 포함)이 오늘(KST)보다 미래이면 **오늘(KST)로 제한**해 영업일 수(`businessDays`)와 가동률이 미래 평일로 부풀지 않게 하며, 이때 `period.requestedTo`(요청한 원래 종료일)와 `period.clampedToToday: true`를 함께 내려줍니다.
- **확인 대기(`isWaitingTrip`) 한 줄 정의**: 취소되지 않고 아직 확인 완료(`confirmed`)가 아닌 운행 가운데 판정 등급(`level`)이 `mismatch` 또는 `check`인 건수를 셉니다(지연 등 열린 운행 포함, 정상 `ok`·`info` 전용 운행 제외).
- **운행 중(`classifyOpenTrip`) 한 줄 정의**: 취소되지 않은 열린 운행(`endedAt == null`)을 단일 반납 지연 기준(`CheckReturn`)으로 나누어 기한 경과 전은 `inUse`(운행 중), 기한 경과 후는 `late`(반납 지연), 둘을 합친 전체 열린 운행은 `inProgress`(`= inUse + late`)로 셉니다.
- **다섯 곳 집계 일치**: 배차 현황 요약(`GET /api/admin/dispatch`), 예약 목록 요약(`GET /api/admin/reservations` 및 `dispatch.reservationSummary`), 운행 기록 메뉴 숫자(`GET /api/admin/overview`), 엑셀 받기 시트의 확인 대기(`GET /api/admin/export/preview` · `GET /api/trips/export/preview`), 통계(`GET /api/stats`, 그리고 `GET /api/admin/ledger`)가 모두 위 두 단일 함수(`isWaitingTrip`, `classifyOpenTrip`)를 공유하여 같은 범위에서 동일한 숫자를 반환합니다.
- **주행거리 합계(`tripDistanceKm`)**: 끝난 운행(`completed`)의 실제 주행거리(`endOdo - startOdo`, 개인 구간 기록은 `distanceKm`)만 더하며, 앞 운행과의 기록 없는 구간(`ODO_GAP`)은 `gaps.km`에만 집계되고 주행거리 합계에는 절대 섞이지 않습니다(AX-02).
- **`gaps`와 `overdueReturns`**: `gaps`는 앞 운행 도착값과 **5km 초과** 차이가 나고 아직 넘기기(`ack`)하지 않은 기록 없는 구간만 셉니다. `overdueReturns`는 단일 지연 기준(활성 예약이 있으면 **예약 종료 + 30분**, 없으면 **돌아오는 날 18:00 KST**)을 넘긴 열린 운행의 예약만 담으며, 아직 출발하지 않은 예약(미출발)은 지연 경고에 넣지 않습니다.
- **응답 모양**:
  `{ month, basis, totalKm, trips:{total, done, inProgress, inUse, late, cancelled, confirmed}, review:{waiting, mismatch, check}, requestTargets:{count, people, byKind:{arrival_missing, destination_empty, supplement, organize_overdue, mismatch}, tripIds}, gaps:{count, km}, overdueReturns:[{reservationId, tripId?, vehicleId, plate, model, employeeId, employeeName, department, endAt, minutesLate}], outNow:[{tripId, vehicleId, plate, model, employeeId, employeeName, department, startAt, destination, returnDue, overdue}], vehicles:[{vehicleId, plate, model, kind, trips, inProgress, km, waiting, gaps, requestTargets}], people:[{employeeId, name, department, trips, inProgress, km, waiting, requestTargets}], legalAlertCount }`
- **`GET /api/stats`·`GET /api/trips/export/preview`·`GET /api/admin/ledger` 일치**: 같은 달·구분(`kind=corporate`)으로 부르면 `basis`, `trips`, `review`(`waiting`), `gaps`, 주행거리 합계(`overview.totalKm` = `stats.summary.distanceKm` = `preview.totalKm`), 완료 건수(`overview.trips.done` = `stats.summary.trips`), 차량별 보기 `waiting` 합이 모두 `summarizePeriodTrips` 한 함수로 집계되어 일치합니다.

### 17.5 엑셀 실제 표 미리 보기 `GET /api/trips/export/preview` (S5)

- 기존 필드(`sheets`, `head`, `count`, `excluded` 등)를 그대로 두고 `table`과 `warnings`를 더했습니다(`GET /api/admin/export/preview`도 같은 핸들러로 동작, 18.4절).
- `?sheet=`로 시트 이름을 고르면(생략하거나 목록에 없는 이름이면 첫 시트) 실제 엑셀 작성기와 같은 셀 함수로 처음 50행과 전체 합계 줄을 돌려줍니다:
  `table: { sheet, totalRows, truncated, columns:[{key, label, align:"left"|"right"}], rows:[[...]], totals:[...] }`
- `warnings` 모양은 R-S(18.4절)에서 `[{code, count, kind}]`(`code`: `waiting` · `no_destination` · `gap`, `kind`: `corporate` · `personal`)로 통일했습니다.

### 17.6 정비 알림 묶기 `GET /api/maintenance/alerts` (S6)

- 각 알림 항목에 `group` 칸이 더해집니다:
  - `legal`: 정기검사(`inspection`)·의무보험(`insurance`)
  - `consumable`: 정비·교환 기록이 있는 소모품
  - `unknown_base`: 교환 기록이 없어 차량 등록일·0km 기준으로 계산한 소모품
- 메뉴 배지 수(`X-Legal-Alert-Count` 머리글 및 `overview.legalAlertCount`)는 `group == "legal"`이면서 등급이 `mismatch`(지남) 또는 `check`(임박)인 항목만 셉니다(`info` 제외).

### 17.7 예약 목적지 기본값과 내부 ID 제거 (S7, S8)

- **예약 목적지 기본값(S7)**: 예약에서 시작한 운행의 `destination`이 비어 있으면 운행 응답(`POST /api/trips/start`, `GET /api/trips`, `GET /api/trips/{id}`, `GET /api/trips/organize`의 `pending`·`supplement`)에 `suggestedDestination`으로 예약 목적지를 내려줍니다. 저장소의 `destination`은 운전자가 도착·정리·보완을 저장하거나 관리자가 수정할 때만 적힙니다.
- **내부 번호 제거(S8)**: 판정 이유(`TIME_OVERLAP`, `DUPLICATE_PHOTO`, `DUPLICATE_TRIP`, `ODO_ORDER`)와 운행·예약 충돌 오류 메시지(`VEHICLE_IN_USE`, `TRIP_NOT_COMPLETED`, `RESERVATION_CONFLICT`)에서 `T01`·`R05` 같은 내부 ID를 빼고 `"같은 날 09:00 K5 운행과 시간이 겹칩니다. 일시를 확인해 주세요."`처럼 시각과 차량으로 안내합니다.
- **시연 데이터 보강**: 기존 가상 사원(E02, E03, E05)과 가상 법인차(`V17` 그랜저, `V18` 스포티지)로 `"평택 사업장"` 평소 거리(46km) 대조용 운행 3건 + `USUAL_FAR` 운행 1건(132km), 정리 기한이 지난 도착지 빈칸 운행 1건을 `seed-scenarios-redesign` 플래그로 한 번 넣습니다.

## 18. 관리자 화면 최종 범위 반영 ([17-final-scope.md](17-final-scope.md) §2~§3)

[17-final-scope.md](17-final-scope.md) 2~3장(마감·잠금 제거, 판정 3등급, 5km 초과 기록 없는 구간, 미출발 경고 집계 제외)과 [13-display-rules.md](13-display-rules.md) §4.10을 서버에 반영한 엔드포인트와 응답 규칙입니다.

### 18.1 운행 목록·상세 요약어, 직전 종료값, 법인 기본값

- **운행 응답 추가 필드** (`GET /api/trips`, `GET /api/admin/trips`, `GET /api/trips/{id}`, `GET /api/admin/trips/{id}`, 저장 응답 모두):
  - `reasonWord`: `info`를 뺀 `checks`의 첫 항목(가장 무거운 판정)을 짧은 단어로 바꾼 값(`"누적거리 역전"`, `"기록 없는 구간 43km"`, `"시간 겹침"`, `"직접 입력"`, `"값 수정"`, `"도착 기록 없음"`, `"평소보다 김(약 46km)"`, `"장거리 320km"`, `"다음 값으로 마무리"` 등). 정상(`info`만 있는 운행 포함)·취소는 `""`.
  - `reasonMore`: 첫 항목 외 나머지 비알림(`mismatch` · `check`) 판정 항목 개수(`0` 이상).
  - `usualDistanceKm`: 평소 거리 모집단(3건 이상)이 있으면 `USUAL_FAR` 표시가 없어도 단건 상세와 차량별 보기 줄에 참고 값으로 내려갑니다(17.1절).
- **단건 상세 전용 `prevEnd`** (`GET /api/trips/{id}`, `GET /api/admin/trips/{id}`):
  - 같은 차량에서 이 운행 출발 전 가장 늦게 도착한 값 있는 운행의 `{ "odo": 25058, "endedAt": "2026-12-18T10:30:00+09:00", "employeeName": "한서진" }` 또는 `null`(목록 응답에는 넣지 않음).
- **법인·개인 분리**:
  - `GET /api/admin/trips`와 `GET /api/admin/overview`는 `kind=corporate|personal` 질의를 받으며 기본값은 `corporate`입니다(그 밖의 값은 `400`). `?month=YYYY-MM` 질의도 지원합니다.
  - 같은 달 법인 기준 `확인 대기`(`waiting`)는 `overview.review.waiting`, `stats.review.waiting`(`stats.summary.waiting`), `export/preview.review.waiting`, `export/preview.sheets[].waiting` 합, `ledger.vehicles[].waiting` 합이 모두 `summarizePeriodTrips`로 일치하며 `info`를 세지 않습니다.

### 18.2 배차 현황 `GET /api/admin/dispatch?date=YYYY-MM-DD` (§2.2)

`date`를 생략하면 오늘(KST)이며, 형식이 어긋나면 `400`입니다. 삭제되지 않은 법인차량 전체(기본 시드 기준 12대)를 차량 ID 오름차순으로 고정 반환합니다.

- **예정 종료 시각(`plannedEndAt`)과 단일 지연 기준·미출발 구분**:
  - 연결된 활성 예약이 있으면 `plannedEndAt`은 예약 `endAt`이고 **예약 `endAt` + 30분**부터 지연(`late`)이며, 활성 예약이 없으면 `plannedEndAt`은 운행 `returnDate` 당일 **18:00 KST**이고 **18:00 KST 경과 시** 지연(`late`)입니다(`OPEN_TOO_LONG` · `overview`와 동일 헬퍼).
  - 지연 기준을 넘긴 열린 운행은 예약 유무와 관계없이 막대 `state: "late"`와 차량 `status.kind: "late"`로 잡히고 `summary.late`(지연 경고 집계)에 들어갑니다(`lateMinutes`는 `plannedEndAt`으로부터 경과한 분).
  - 운행으로 이어진 예약은 운행 막대 하나에 `tripId`와 `reservationId`를 함께 담아 중복 막대를 만들지 않습니다.
  - 운행이 없는 활성 예약은 `now >= startAt + 30분`이면 `not_started`, 그 전이면 `scheduled`입니다. **미출발(`not_started`)은 `bars`, `status`, `summary.notStarted`, `todos` 응답에는 그대로 담되 `summary.late`(지연 경고 집계)에는 넣지 않습니다.**
  - 끝난 운행은 도착지(`destination`)나 도착 누적거리(`endOdo == null`, 판독 대기 `endReading == "pending"` 포함)가 비어 있으면 `returned_untidy`, 모두 있으면 `returned`입니다.
  - 같은 차에서 시간 구간이 겹치는 막대는 `overlap: true`이고, `gaps`는 두 운행 사이 누적거리 차이가 **5km 초과**이면서 넘기기(`ack`)되지 않은 구간만 담습니다.
- **날짜(`date`)와 지금(`now`)의 분리**:
  - `bars`, `gaps`, `summary`(`{late, notStarted, inUse, inProgress, scheduled, returned, waiting}`)는 선택한 `date`의 하루 구간(`[00:00, 다음날 00:00)`)과 겹치는 막대·구간을 세며(`waiting`과 `reservationSummary`는 해당 월 법인 기준), 아직 반납되지 않은 지연(`late`) 운행은 오늘 이후 미래 날짜(`date > today`)를 조회할 때도 막대와 `summary.late`에 계속 포함됩니다.
  - 각 차량의 `status`와 하단 `todos`(최대 20건, `late` → `not_started` → `no_arrival` 순)는 날짜를 옮겨 봐도 항상 서버 현재 시각(`now`, `"지금"`) 기준으로 계산합니다.
- **`status.kind` 우선순위 (9단계)**:
  `late` → `not_started` → `no_arrival` → `in_use` → `returned` / `returned_untidy` → `maintenance` → `last_return` → `none`
- **법정 일정 배지(`legalAlert`)**: 정기검사·의무보험 중 기한 경과(`overdue`) 또는 30일 이내 임박(`due`)한 가장 급한 1건 `{level, label, date}`(없으면 `null`).

```json
{
  "date": "2026-12-21",
  "now": "2026-12-21T09:40:00+09:00",
  "summary": { "late": 2, "notStarted": 0, "inUse": 1, "scheduled": 4, "returned": 3 },
  "vehicles": [
    {
      "vehicleId": "V03",
      "model": "아이오닉 5",
      "plateNo": "56다7890",
      "legalAlert": null,
      "maintenance": false,
      "bars": [
        {
          "id": "T11",
          "tripId": "T11",
          "reservationId": "R04",
          "state": "late",
          "startAt": "2026-12-19T11:00:00+09:00",
          "endAt": null,
          "plannedEndAt": "2026-12-19T15:00:00+09:00",
          "employeeId": "E04",
          "employeeName": "최도윤",
          "department": "품질팀",
          "destination": "평택 사업장",
          "overlap": false
        }
      ],
      "gaps": [],
      "status": {
        "kind": "late",
        "at": "2026-12-19T15:00:00+09:00",
        "employeeName": "최도윤",
        "lateMinutes": 2560,
        "tripId": "T11",
        "reservationId": "R04",
        "next": { "startAt": "2026-12-21T11:00:00+09:00", "employeeName": "한서진" },
        "requestedAt": null
      }
    }
  ],
  "todos": [
    {
      "kind": "late",
      "at": "2026-12-19T15:00:00+09:00",
      "lateMinutes": 2560,
      "vehicleId": "V03",
      "model": "아이오닉 5",
      "plateNo": "56다7890",
      "employeeId": "E04",
      "employeeName": "최도윤",
      "department": "품질팀",
      "place": "평택 사업장",
      "tripId": "T11",
      "reservationId": "R04",
      "requestedAt": null
    }
  ]
}
```

### 18.3 운행 기록의 차량별 보기와 기록 없는 구간 넘기기 (§2.3)

차량별 월 마감·해제와 수정 잠금은 두지 않습니다. 저장소(`store`)의 `gap_acks`(`{vehicleId}:{afterTripId}:{beforeTripId}`) 테이블에만 기록 없는 구간 넘기기를 영속 저장합니다. 법인차량만 대상이며 없는 차량은 `404`, 개인차량은 `400`입니다.

1. **차량 목록 조회 `GET /api/admin/ledger?month=YYYY-MM`**:
   - 응답: `{ month, vehicles: [{ vehicleId, model, plateNo, tripCount, confirmed, waiting, gaps, state }] }`.
   - 차량 상태 `state`: `todo`(확인 대기 `waiting > 0`이거나 운행 중 `inUse > 0`, 도착지·주행거리 빈칸 `missing > 0`, 넘기지 않은 기록 없는 구간 `gaps > 0` 중 하나라도 있음) → `done`(운행 1건 이상이고 `waiting == 0 && inUse == 0 && missing == 0 && gaps == 0`) → `empty`(해당 월 운행 0건) 순으로 정렬하고, 같은 상태 안에서는 차량 ID 오름차순입니다.
   - `confirmed`는 해당 월 운행 중 확인 끝난 건수(`확인 n/m` 표시용), `gaps`는 앞 운행 도착값과 **5km 초과** 차이가 나고 아직 넘기기(`ack`)되지 않은 구간 수입니다.
2. **차량 한 대 보기 `GET /api/admin/ledger/{vehicleId}?month=YYYY-MM`**:
   - 응답: `{ vehicleId, model, plateNo, month, state, remaining: { waiting, mismatch, gaps, missing, inUse }, summary: { doneTrips, km, confirmed, gapCount, gapKm, lastOdo }, rows: [...] }`.
   - `remaining`은 남은 확인 대기(`waiting`), 불일치(`mismatch`), 미확인 기록 없는 구간(`gaps`), 도착지·주행거리 빈칸 완료 운행(`missing`), 운행 중(`inUse`) 숫자만 알려 주며 어떤 수정도 잠그지 않습니다.
   - `rows`는 출발 시각 오름차순으로 `{ "type": "trip", "trip": { ..., "usualDistanceKm"?: number } }`와 두 운행 사이 누적거리 차이가 **5km 초과**(`toOdo - fromOdo > 5`)일 때만 끼워 넣는 `{ "type": "gap", "afterTripId", "beforeTripId", "fromOdo", "toOdo", "km", "reservation", "requestedAt", "ack" }`로 구성됩니다(5km 이하는 구간 줄을 만들지 않음).
3. **기록 없는 구간 넘기기 `POST /api/admin/ledger/{vehicleId}/gaps/ack`**:
   - 요청 `{ "month": "2026-12", "afterTripId": "T01", "beforeTripId": "T02", "reason": "정비소 이동", "employeeId": "E06" }`.
   - `reason`은 **선택**(비워 두어도 저장됨)이고, 구간 기준은 **5km 초과**입니다. 해당 차량·월에 없는 구간(5km 이하 포함)이면 `404`입니다. 저장되면 갱신된 차량별 보기 본문을 돌려줍니다.

### 18.4 엑셀 미리 보기 차량별 확인 대기와 점검 알림 (§2.4)

- `GET /api/admin/export`와 `GET /api/admin/export/preview`를 기존 `/api/trips/export(/preview)`와 동일한 핸들러로 함께 제공합니다.
- 법인차 운행기록부(`form=logbook`) 미리 보기 응답의 각 시트(`sheets[]`)는 끝난 운행이 0건(`rows: 0`)인 활성 법인차량도 목록에 유지하며, `{ name, rows, note, vehicleId, waiting, state, inUse, late, gaps, missing }`을 내려줍니다. `state`는 `late`(반납 지연 있음) → `in_use`(운행 중 있음) → `todo`(확인 대기·미확인 기록 없는 구간·미정리 빈칸 중 하나라도 있음) → `empty`(해당 기간 운행 0건) → `done`(끝난 운행 1건 이상이고 미해결 항목 0건)으로 채워져, 운행 중·반납 지연·기록 없는 구간이 있는 차량이 `"done"`(확인 끝)으로 표시되지 않습니다. 또한 `warnings[waiting].count == preview.unconfirmed == preview.review.waiting == sum(sheets[].waiting) == sum(ledger.vehicles[].waiting) == overview.review.waiting` 항등식을 유지합니다.
- `warnings` 배열은 `{ "code": "waiting" | "no_destination" | "gap", "count": number, "kind": "corporate" | "personal" }` 구조입니다(`waiting`은 `info` 제외 확인 대기, `gap`은 5km 초과 미확인 구간만 집계). 확인 안 한 줄이나 점검 항목이 있어도 파일 내려받기는 막지 않습니다.
- 검토용 목록(`form=review`) 파일과 미리 보기 표의 판정 이유 칸에서도 `info` 등급 사유는 제외하며, 기록 없는 구간(`GapKm`) 칸도 5km 초과 양수 구간만 기록합니다.

### 18.5 시연 데이터 보강

- `seed-scenarios-admin-rework` 플래그로 기존 시드 테스트 불변조건을 깨지 않고 다음 상태를 함께 채웁니다:
  - **배차 현황(오늘)**: 반납 지연 2건(예약 있음 1, 예약 없음 1), 여러 날 운행 중 1건(`V09`), 오늘 예정 3~4건, 오늘 반납 3건(그중 도착지 빈칸 `returned_untidy` 1건), 오늘 기록 없는 구간 1건(`V08` 34km).
  - **차량별 보기(이번 달)**: 확인이 모두 끝난 차(`state: "done"`, `waiting: 0`) 1대(`V04`).

### 18.6 차량·예약·사진 입출력 검증 및 정리

- **차량(`GET`/`POST`/`PUT`/`DELETE /api/vehicles`, 정비 `POST /api/vehicles/{id}/maintenance`)**:
  - 차량 응답(`Vehicle`)에 법정 정기검사·의무보험 기한 경과 또는 30일 이내 임박 상태를 담는 `legalAlert`(`{ level: "overdue" | "due", kind: "inspection" | "insurance", label: "정기검사" | "의무보험", date: "YYYY-MM-DD", expired: boolean }`, 해당 없으면 생략)가 추가됩니다.
  - 전기차(`아이오닉 5` 등 `fleet.IsEV`)에는 `엔진오일·필터` 정비 항목 등록을 `400 BAD_REQUEST`(`field: "item"`)로 거부합니다.
  - `POST /api/vehicles`는 성공 시 **`201 Created`**를 반환하며, 관리자 차량 등록·수정에도 한국 차량번호 형식 검증(`400 PLATE_INVALID`)을 적용합니다.
  - `PUT /api/vehicles/{id}`는 `status: "in_use"` 입력을 허용하고, 열린 운행이 있는 차량을 수정할 때 `status: "available"`을 보내더라도 응답 `status`가 `"in_use"`로 유지되며 운행 종료 시 자동으로 `"available"`로 돌아옵니다.
  - `DELETE /api/vehicles/{id}`는 열린 운행이 있는 차량 삭제를 **`409 VEHICLE_IN_USE`**로 거부합니다.
- **예약(`GET`/`POST`/`PATCH /api/reservations`, `GET /api/admin/reservations`, `GET /api/vehicles/{id}/availability`)**:
  - `GET /api/reservations`는 직원·관리자 공용으로 기간 질의(`?from=YYYY-MM-DD&to=YYYY-MM-DD` 및 `?month=YYYY-MM`)를 받으며, 생략하면 전체 기간을 돌려줍니다. 관리자용 `GET /api/admin/reservations`(`?month=`, `?date=`, `?from=&to=`)는 예약 목록·예약 없는 열린 운행(`unreservedOpenTrips`)과 통일된 요약(`summary: { total, active, notStarted, inUse, late, inProgress, returned, cancelled, waiting }`)을 함께 돌려줍니다.
  - 활성(`status == "active"`) 예약의 차량이 앞 운행자의 반납 예정 경과 미반납 운행으로 묶여 있으면 예약 응답에 `blockedBy`(`{ tripId, employeeId, employeeName, department, startedAt, plannedEndAt, overdue, lateMinutes }`)를 더합니다(AX-20).
  - 같은 사원(`employeeId`)이 같은 시간대에 다른 차량을 겹쳐 예약·수정하려 하면 **`409 EMPLOYEE_RESERVATION_CONFLICT`**로 거부하며, 현재 열려 있는 운행 구간(`[startedAt, max(now, plannedEndAt))`)과 겹치는 예약도 **`409 RESERVATION_CONFLICT`**로 막습니다.
  - 법인차량(`kind == "corporate"`)만 예약·가용성 조회가 가능하며 개인차량은 `400 BAD_REQUEST`(`field: "vehicleId"`)를 반환합니다. `GET /api/vehicles/{id}/availability`는 정비·운행 불가 상태와 열린 운행(`openTrip`, 예약 없는 운행의 점유 구간, `conflict`)을 함께 반영합니다.
- **확인 취소·사진·미사용 엔드포인트**:
  - 취소된 운행은 `POST /api/admin/trips/{id}/confirm` · `unconfirm` 모두 `400 BAD_REQUEST`(`field: "status"`)로 거부합니다.
  - 사진 업로드(`POST /api/photos`, `POST /api/odometer/extract`)는 가로×세로 **4,000만 픽셀** 초과 이미지를 `413 PHOTO_TOO_LARGE`로 거부합니다.
  - 화면에서 쓰지 않는 `POST /api/admin/import`는 삭제했습니다.

## 19. 관리자 웹 dev 배포 준비 (12/21)

- **정비 끝 날짜**: 차량에 `maintenanceUntil`(`YYYY-MM-DD` 또는 `null`)이 붙습니다. `PUT /api/vehicles/{id}`에 `status: "maintenance"`와 함께 보내면 저장하고, 빼면 저장된 값을 두며, `""`이면 지웁니다. `status`가 `maintenance`가 아니면 항상 `null`. 형식이 틀리면 `400`(`field: "maintenanceUntil"`). 배차 현황 정비 중 차의 `status.at`에 이 날짜가 실려 "12.22(화)까지"로 보입니다.
- **주유 시각**: 주유 한 건(`fuels[]`)에 `at`(ISO 시각, KST로 바꿔 저장, 모르면 `null`)이 붙습니다. 도착·정리·`PATCH /api/trips/{id}`에서 받으며 형식이 틀리면 `400`(`field: "fuels[i].at"`). 운행 상세 주유 표의 "일시" 칸.
- **목업 데이터 시드(`SEED_DATA=worksite`)**: `APP_ENV=dev`의 기본값. 관리자·직원 목업(`mockups/work-site*`)과 같은 상황(지연 2·미출발 1·운행 중 1·정비 중 1·검사 만료 1·확인 대기·기록 없는 구간·개인차량)을 `fixtures/worksite.json`(`tools/worksite/gen.py`가 만듦)에서 읽어, 오늘·지금에 맞춰 날짜를 밀어(날 수 + 시각 차이 30분 단위, -3~+4시간) **운행이 하나도 없는 DB에 한 번만** 넣습니다. `RESET_DATA=true`면 DB를 비우고 다시 넣습니다. ERP가 켜져 있으면 첫 ERP 동기화 뒤에 넣으며, 가상 인물 7명을 ERP 직원에게(부서 이름의 영업·연구/개발·기술·품질·P&C/경영지원/인사/총무 순서로 첫 직원, 없으면 남은 사람 id 순), 가상 법인차 10대를 ERP 차량에게(같은 차종 먼저, "운행 중"·ERP 번호 순) 배정합니다. 같은 ERP 응답이면 늘 같은 결과입니다. 남는 ERP 차는 운행 없이 두고, ERP 차가 모자라면 가상 차를 새 id로 넣습니다. 그 밖의 환경은 예전처럼 `fixtures/*.json` + v2 시나리오(`SEED_DATA=fixtures`).
