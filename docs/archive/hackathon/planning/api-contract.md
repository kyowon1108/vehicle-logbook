# API·데이터 약속 (서버·프론트 공용)

> **12:55 메인 결정** (문서끼리 어긋나던 3가지)
> 1. 예약 상태 값은 이 문서 기준 `active | in_use | returned | cancelled | cancelled_by_admin`. "반납 지연"은 저장하지 않고 화면이 계산합니다(`in_use` + 반납 예정 + 30분 경과).
> 2. `ODO_BACKWARD`는 1km 이하 check, 1km 넘으면 mismatch ([decided-rules.md](decided-rules.md)와 같음).
> 4. 도착 = 출발(0km)은 막지 않고 `ZERO_DISTANCE`(check, VAL-11)로 표시합니다. 막는 건 도착 < 출발뿐입니다.
> 5. 숫자 기준값은 [decided-rules.md](decided-rules.md)가 이깁니다. `LONG_TRIP`: 법인차 한 건 > 600km(`longTripKm` 기본 600) 또는 평균 시속 > 110km/h, 개인차 한 건 > 300km.
> 6. **도착 안 한 운행(13:10)**: 출발을 저장하면 운행 상태는 `in_use`(운행 중). 도착이 없는 채로 ① 그날 19:00이 지나거나 ② 연결된 예약의 반납 시각 + 30분이 지나거나 ③ 출발 후 12시간이 지나면 판정 `OPEN_TOO_LONG`(check, 사유 "도착 미기록")을 붙입니다. 관리자 목록은 "운행 중" 배지 + 사유, 운전자 홈은 운행 중 묶음 아래 한 줄 "어제 출발한 운행입니다. 도착을 기록하거나 취소해 주세요"(HOME-02).
> 7. **같은 차를 다른 사람이 출발(13:10)**: 409로 막지 않습니다. 앞 운행은 도착 미기록(`OPEN_TOO_LONG`)으로 남기고 새 출발을 받습니다. `VEHICLE_IN_USE` 409는 **같은 사람**이 이미 운행 중인데 또 출발할 때만 씁니다.
> 8. **사진·취소(13:10)**: 운행에 연결되지 않은 사진(다시 찍기·출발 전 취소)은 지우지 않되 중복 사진 판정에서 뺍니다. 출발 저장 뒤 운행 취소는 삭제가 아니라 상태 `cancelled`(취소됨)로 남기고, 목록에서는 흐리게, 엑셀에서는 뺍니다. 운행 상태 값: `in_use | completed | cancelled`.
> 9. 로그인은 범위 밖(그대로).
> 10. **ERP 연결(13:20)**: 사원·차량·프로젝트·비용 계정은 회사 ERP API에서 가져옵니다. 응답 모양과 결정은 [erp-api.md](erp-api.md). `GET /api/projects`는 목록이 아니라 `?q=` 검색(2자 이상, 최대 10건)이고, 운행에 `projectName`도 저장합니다. `GET /api/expense-categories` 추가.
> 3. 판정 코드는 이 문서 이름(`ODO_GAP`, `ODO_REVERSED`, `AI_EDITED` …)이 기준입니다. 프론트의 `GAP`, `VAL-01`, `EDITED` 등은 이 이름으로 바꿉니다.

서버(`server/`, Go)와 프론트(`web/`, React)는 이 문서 하나를 따른다. team-plan.md 3장과 다르면 이 문서가 맞다. 필드를 바꾸려면 이 문서부터 고치고 팀에 알린다.

기준 데이터: `fixtures/*.json`(연서, `feat/yeonseo/session-2-fixtures`). 필드 이름은 픽스처를 그대로 쓴다.

## 0. 공통 규칙

| 항목 | 규칙 |
| --- | --- |
| 시각 | ISO 8601, 초까지, `+09:00` 붙임. 예 `2026-12-18T08:30:00+09:00`. 서버는 받은 값을 KST로 바꿔 저장·응답 |
| 날짜만 | `YYYY-MM-DD` (KST 하루 전체). `from`은 그날 00:00, `to`는 그날 23:59:59까지 포함 |
| km | 정수. 소수 없음 |
| 돈 | 원 단위 정수. 유류량(L)만 소수 1자리 숫자 |
| 없음 | 값이 없으면 `null`. 빈 글자 필드는 `""`(픽스처와 같음). 필드를 빼지 않는다 |
| ID | 문자열. 사원 `E01`, 차량 `V01`, 운행 `T01`, 예약 `R01`, 사진 `PH...` |
| 인코딩 | JSON은 `application/json; charset=utf-8`. 필드 이름은 camelCase |
| 로그인 | 없음. "본인"은 요청에 담긴 `employeeId`로만 판단 |

### 오류 응답

2xx가 아니면 본문은 항상 아래 모양이다. 프론트는 `message`를 그대로 띄우지 않고 `code`로 6장 문구 ID를 고른다. `message`는 로그·디버깅용.

```json
{ "code": "RESERVATION_CONFLICT", "message": "…", "conflict": { } }
```

| HTTP | code | 언제 | 화면 문구 ID |
| --- | --- | --- | --- |
| 400 | `BAD_REQUEST` | JSON·쿼리 형식 오류, 필수 필드 없음 | FLD-01 (`field`에 필드 이름) |
| 400 | `ODO_NOT_INCREASING` | 도착 < 출발 (같으면 막지 않고 `ZERO_DISTANCE` 판정) | VAL-01 |
| 400 | `TIME_NOT_INCREASING` | 도착 시각 ≤ 출발 시각 | VAL-02 |
| 400 | `SAME_PHOTO` | 출발·도착 사진 해시가 같음 | VAL-03 |
| 400 | `RESERVATION_END_BEFORE_START` | 반납 ≤ 출발 | FLD-04 |
| 400 | `RESERVATION_IN_PAST` | 지난 시각 예약 | FLD-05 |
| 403 | `NOT_OWNER` | 남의 예약 변경·취소 | 5장 문구("본인 예약만…") |
| 404 | `NOT_FOUND` | ID 없음 | ERR-02 |
| 409 | `RESERVATION_CONFLICT` | 예약 겹침. `conflict` 필드 추가 | RSV-01 |
| 409 | `PLATE_EXISTS` | 차량번호 중복 | FLD-06 |
| 409 | `VEHICLE_HAS_RESERVATIONS` | 앞으로 예약이 있는 차량 삭제. `count` 필드 추가 | 5장 문구 |
| 409 | `VEHICLE_IN_USE` | 운행 중 차량으로 출발 | ERR-01 |
| 409 | `VEHICLE_UNAVAILABLE` | 정비 중이거나 ERP에서 운행 불가인 차량 예약(새 예약, 변경에서 차량·출발 시각을 바꿀 때) | 서버 문구 그대로 |
| 413 | `PHOTO_TOO_LARGE` | 사진 10MB 초과 | CAP-15 |
| 415 | `PHOTO_TYPE` | jpeg/png/heic 외 | CAP-15 |
| 502 | `AI_FAILED` | LLM 호출 실패·JSON 파싱 실패 | CAP-15 |
| 504 | `AI_TIMEOUT` | LLM 60초 초과 | CAP-15 |
| 500 | `INTERNAL` | 그 밖 | 저장 ERR-01, 조회 ERR-02, 엑셀 ERR-03 |

`field`(문자열), `count`(정수), `conflict`(객체)는 해당 code일 때만 붙는다.

## 1. 엔티티

### Employee

| 필드 | 형식 | 필수 |
| --- | --- | --- |
| `id` | string | O |
| `name` | string | O |
| `department` | string | O |

### Vehicle

| 필드 | 형식 | 필수 | 설명 |
| --- | --- | --- | --- |
| `id` | string | O | |
| `plateNo` | string | O | `12가3456` |
| `model` | string | O | |
| `kind` | `corporate` \| `personal` | O | |
| `category` | `승용` \| `승합` \| `경차` | O | 픽스처에 없으면 서버가 `승용`으로 채움 |
| `status` | `available` \| `in_use` \| `maintenance` | O | `in_use`는 서버가 계산(도착 안 한 운행 있음). `maintenance`만 관리자가 지정 |
| `ownerEmployeeId` | string \| null | O | 개인차량 주인. 법인차량은 null |
| `lastOdo` | integer \| null | O | 출발 시각 기준 가장 늦은 운행의 도착값. 서버 계산 |
| `lastDestination` | string \| null | O | 같은 운행의 도착지. 출발지 미리 채우기(LOC-06) |
| `deletedAt` | string(시각) \| null | O | 삭제는 소프트 삭제. 목록 기본값에서 빠짐 |

### OdoAi (AI가 읽은 값 한 장)

| 필드 | 형식 | 필수 | 설명 |
| --- | --- | --- | --- |
| `value` | integer \| null | O | 프롬프트 `odometer_km` |
| `confidence` | `high` \| `medium` \| `low` | O | |
| `displayRead` | `ODO` \| `TRIP` \| `RANGE` \| `OTHER` \| `NONE` | O | |
| `rawText` | string | O | 프롬프트 `raw_text` |
| `box` | `[x0, y0, x1, y1]` \| null | O | 프롬프트 `odo_box`(선택 출력). 누적 주행거리 숫자가 있는 자리를 올린 사진(앱에서 돌린 뒤의 픽셀) 가로·세로 대비 0~1로. 서버가 0≤x0<x1≤1, 0≤y0<y1≤1을 확인하고(반올림 넘침은 0·1로 자름) 어긋나거나 `value`가 null이면 null. 화면은 사진 위에 빨간 네모 "AI가 읽은 곳"으로만 쓰고 판정에는 쓰지 않는다. 출발·도착 운행의 `odoAi.start/end`에도 그대로 저장된다 |

사진 없이 직접 입력한 쪽은 `OdoAi` 대신 `null`.

### Trip

| 필드 | 형식 | 필수 | 누가 채움 |
| --- | --- | --- | --- |
| `id` | string | O | 서버 |
| `vehicleId`, `kind` | string | O | 클라 / 서버(차량에서 복사) |
| `plateNo`, `model` | string | O | 서버(차량에서 복사, 응답 전용) |
| `employeeId`, `employeeName`, `department` | string | O | 클라 id만, 나머지 서버 |
| `projectCode` | string | O | 클라. 없으면 `""` |
| `origin`, `destination` | string | O | 클라 |
| `originLat`, `originLng`, `destinationLat`, `destinationLng` | number \| null | O | 클라. "현재 위치"로 채웠을 때만 |
| `routeKm`, `routeMinutes` | number \| null | O | 서버. 도착 저장 뒤 출발·도착 좌표가 둘 다 있으면 도로 최단 거리(km, 소수 1자리)·예상 시간(분)을 찾아 채운다(저장 응답에는 아직 null일 수 있음). 좌표가 없거나 못 찾으면 null |
| `routeProvider` | string | O | 서버. `kakao`(KAKAO_REST_KEY 있음) \| `osrm`(없음) \| `""` |
| `startedAt` | string(시각) | O | 서버 수신 시각(출발 저장 때) |
| `endedAt` | string(시각) \| null | O | 서버 수신 시각(도착 저장 때). 운행 중이면 null |
| `startPhotoUrl`, `endPhotoUrl` | string \| null | O | 서버. `/api/photos/{photoId}` |
| `startPhotoHash`, `endPhotoHash` | string \| null | O | 서버. 원본 SHA-256 hex |
| `startPhotoTakenAt`, `endPhotoTakenAt` | string(시각) \| null | O | 서버가 원본 EXIF에서 읽음. 없으면 null(화면은 "미확인") |
| `startOdo` | integer | O | 클라(확정값) |
| `endOdo` | integer \| null | O | 클라(확정값). 운행 중이면 null |
| `distanceKm` | integer \| null | O | 서버 `endOdo - startOdo` |
| `odoAi` | `{ start: OdoAi \| null, end: OdoAi \| null }` | O | 서버(사진 ID로 저장해 둔 추출 결과를 붙임) |
| `userEdited` | boolean | O | 서버. `odoAi.start.value ≠ startOdo` 또는 end 쪽이 다르면 true |
| `manualReason` | string | O | 클라. 출발 사진 없는 이유(CAP-21). 없으면 `""` |
| `usage` | `general` \| `commute` | O | 클라. 기본 `general` |
| `fuel` | `{ liters: number\|null, amount: integer\|null, card: 'corporate'\|'personal', receiptUrl: string\|null }` \| null | O | 클라. 주유 안 했으면 null |
| `waypoint`, `docNo`, `accountTitle`, `tripType`, `clientName` | string | O | 클라. 개인차량 정산서용. 없으면 `""` |
| `tollCost`, `parkingCost`, `dailyAllowance`, `holidayPay`, `etcCost` | integer | O | 클라. 없으면 0 |
| `checks` | `TripCheck[]` | O | 서버 rules 패키지만 |
| `level` | `ok` \| `check` \| `mismatch` | O | 서버. checks 중 가장 나쁜 것. 없으면 ok |
| `reviewStatus` | `unconfirmed` \| `confirmed` | O | 서버 |
| `confirmedBy` | string \| null | O | 서버. 확인한 사원 id |
| `confirmedAt` | string(시각) \| null | O | 서버 |
| `reservationId` | string \| null | O | 클라(예약에서 출발했을 때) |

`TripCheck = { code: string, level: 'check' | 'mismatch', reason: string }` — `reason`은 서버가 6장 문구에 숫자를 넣어 만든 완성 문장. 프론트는 그대로 보여 준다. `checks` 순서는 mismatch 먼저, 그 안에서는 아래 표 순서.

### Reservation

| 필드 | 형식 | 필수 | 설명 |
| --- | --- | --- | --- |
| `id`, `vehicleId`, `employeeId`, `employeeName` | string | O | |
| `plateNo`, `model`, `department` | string | O | 서버가 붙임(응답 전용) |
| `startAt`, `endAt` | string(시각) | O | `endAt` = 반납 예정, 필수 |
| `destination` | string | O | |
| `usage` | `general` \| `commute` | O | |
| `projectCode` | string | O | 없으면 `""` |
| `projectName` | string | O | 보낸 이름, 없으면 ERP 검색에서 기억한 이름, 없으면 `""`. 변경 때 코드가 그대로면 유지 |
| `status` | `active` \| `in_use` \| `returned` \| `cancelled` \| `cancelled_by_admin` | O | 서버가 바꿈. 출발 저장 → in_use, 도착 저장 → returned |
| `tripId` | string \| null | O | 연결된 운행 |
| `cancelReason` | string \| null | O | 관리자 취소 사유 |
| `updatedAt` | string(시각) | O | |

겹침 검사 대상은 `active`, `in_use`만. 겹침 조건은 `new.startAt < old.endAt && new.endAt > old.startAt`, 변경 시 자기 자신 제외, 조회와 저장은 한 트랜잭션.

### ReservationConflict (409 본문의 `conflict`)

```json
{ "reservation": { /* Reservation */ }, "suggestedStartAt": "…+09:00", "suggestedEndAt": "…+09:00" }
```
`suggested*`는 같은 길이로 가장 가까운 빈 시간. 못 찾으면 null.

### ProjectOption

`{ code: string, name: string }`

### AdminSettings

| 필드 | 형식 | 필수 | 설명 |
| --- | --- | --- | --- |
| `fuelRatePerKm` | integer | O | 원/km, 기본 190 |
| `longTripKm` | integer | O | VAL-10 기준. 기본 300 |

### OdoExtract (`POST /api/odometer/extract` 응답)

| 필드 | 형식 | 설명 |
| --- | --- | --- |
| `photoId` | string | 서버가 원본을 저장한 ID. 운행 저장 때 그대로 보냄 |
| `photoHash` | string | 원본 SHA-256 hex |
| `duplicateTripId` | string \| null | 같은 해시가 이미 저장된 운행에 있으면 그 id. 화면은 VAL-03 경고(저장은 서버가 판정) |
| `takenAt` | string(시각) \| null | EXIF 촬영 시각 |
| `odoAi` | `OdoAi` | 위 OdoAi와 같은 모양 |
| `retakeReason` | string | 프롬프트 `retake_reason`. 없으면 `""` |

프롬프트 필드 → 응답 필드: `odometer_km→odoAi.value`, `raw_text→odoAi.rawText`, `display_read→odoAi.displayRead`(`TRIP_A`/`TRIP_B`가 오면 `TRIP`로), `confidence→odoAi.confidence`, `retake_reason→retakeReason`, `odo_box→odoAi.box`(없거나 잘못되면 null). `rotated`, `other_numbers`는 서버 로그에만 남긴다.

화면 분기(프론트): `value == null` 또는 `displayRead == NONE` → CAP-12, `TRIP` → CAP-13, `RANGE` → CAP-14, `low` → CAP-11, `medium`/`high` → CAP-10.

## 2. 판정 코드 (서버 `rules` 패키지만 계산)

프론트 픽스처 모드의 계산은 흉내일 뿐이고, 실서버 응답의 `checks`가 정답이다.

| code | level | 문구 ID | 조건 |
| --- | --- | --- | --- |
| `ODO_REVERSED` | mismatch | VAL-01 | `endOdo < startOdo` (관리자 PATCH로 생긴 경우. 저장 API는 400으로 막음) |
| `TIME_REVERSED` | mismatch | VAL-02 | `endedAt <= startedAt` |
| `DUPLICATE_PHOTO` | mismatch | VAL-03 | 출발=도착 해시, 또는 다른 운행 사진과 해시 같음 |
| `TIME_OVERLAP` | mismatch | VAL-04 | 같은 차량 다른 운행과 시간 겹침 |
| `DUPLICATE_TRIP` | mismatch | VAL-04 | 같은 차량·같은 출발/도착 시각·같은 누적거리 운행이 이미 있음 |
| `ODO_GAP` | check | VAL-05 | 직전 운행(출발 시각 기준) 도착 < 이번 출발 |
| `ODO_BACKWARD` | check 또는 mismatch | VAL-06 | 직전 운행 도착 > 이번 출발. 1km 이하는 check(오독 가능), 1km 넘으면 mismatch(누적거리는 줄 수 없음, decided-rules.md) |
| `AI_EDITED` | check | VAL-07 | 인식값 ≠ 확정값 (출발·도착 각각 한 건) |
| `LOW_CONFIDENCE` | check | VAL-08 | 해당 쪽 `odoAi.confidence == low`, 또는 `displayRead`가 `TRIP`/`RANGE`/`OTHER`인데 값이 있음(확신이 높아도) |
| `MANUAL_ODO` | check | VAL-09 | 사진은 있는데 인식값이 null(`NONE`/`RANGE`/`TRIP`)이라 직접 입력 |
| `START_PHOTO_MISSING` | check | VAL-09 | 출발 사진 없이 저장(`manualReason` 사용) |
| `LONG_TRIP` | check | VAL-10 | `distanceKm > longTripKm`, 또는 평균 시속 130km 초과 |
| `ZERO_DISTANCE` | check | VAL-11 | `distanceKm == 0` |
| `OPEN_TOO_LONG` | check | VAL-13 | 도착 없음 + (그날 19:00 지남 \| 예약 반납 + 30분 지남 \| 출발 후 12시간 지남). 사유 "도착 미기록" |
| `EXIF_MISMATCH` | mismatch | VAL-14 | 개인차량이고 사진 `takenAt`이 그쪽 운행 일시와 24시간 이상 차이 |
| `EXIF_MISSING` | check | VAL-12 | 개인차량이고 사진 `takenAt == null` |
| `ROUTE_SHORT` | check | VAL-15 | 좌표 둘 다 있고 `routeKm` 있음, 출발·도착 직선 1km 이상, `distanceKm < 0.8 × routeKm − 2` |
| `ROUTE_LONG` | check | VAL-16 | 같은 조건에서 `distanceKm > 3 × routeKm + 30` |

관리자 PATCH 뒤에는 checks 전체를 다시 계산하고 `reviewStatus`를 `unconfirmed`로 되돌린다.

경로 정보(`routeKm`)는 운행 저장을 막지 않는다. 도착 저장 뒤 서버가 따로(제한 시간 5초씩) 찾고, 찾으면 운행에 저장한 다음 checks를 다시 계산한다. 출발지·도착지가 좌표 글자("위도 …, 경도 …")뿐이면 그때 주소로 바꿔 둔다(좌표는 그대로 둠). 서버 시작 때 좌표는 있는데 `routeKm`가 없는 운행도 차례로 채운다.

## 3. 엔드포인트

### 운전자

| 메서드 | 주소 | 요청 | 응답 | 오류 |
| --- | --- | --- | --- | --- |
| GET | `/api/employees?q=` | `q` 이름·부서 일부. 빈 값이면 전체 | `Employee[]` | 500 |
| GET | `/api/projects` | — | `ProjectOption[]` | 500 |
| GET | `/api/vehicles` | `includeDeleted=true`(관리자만) | `Vehicle[]` | 500 |
| GET | `/api/vehicles/{id}/availability?from=&to=` | 시각 2개 | `{ vehicleId, from, to, available: boolean, reservations: Reservation[], conflict: ReservationConflict \| null }` | 400, 404 |
| POST | `/api/odometer/extract` | multipart (4장) | `OdoExtract` | 400, 413, 415, 502, 504 |
| GET | `/api/photos/{photoId}` | — | 이미지 바이트(원본 content-type) | 404 |
| POST | `/api/trips/start` | `TripStartInput` | `Trip`(endOdo null) | 400, 409 `VEHICLE_IN_USE` |
| POST | `/api/trips/{id}/end` | `TripEndInput` | `Trip` | 400, 404 |
| POST | `/api/trips` | `TripStartInput` + `TripEndInput` 한 번에 | `Trip` | 400, 409 |
| GET | `/api/trips` | `kind`, `vehicleId`, `employeeId`, `from`, `to`, `level`, `reviewStatus`, `status=open` | `Trip[]` 출발 시각 내림차순 | 400 |
| GET | `/api/trips/{id}` | — | `Trip` | 404 |
| GET | `/api/geo/reverse?lat=&lng=` | — | `{ label: string }` | 404 |

```ts
TripStartInput = {
  vehicleId, employeeId, reservationId: string|null,
  startOdo: number, startPhotoId: string|null, manualReason: string,
  origin: string, originLat: number|null, originLng: number|null,
  projectCode: string, usage: 'general'|'commute'
}
TripEndInput = {
  endOdo: number, endPhotoId: string|null,
  destination: string, destinationLat: number|null, destinationLng: number|null,
  fuel: {...}|null, waypoint, docNo, accountTitle, tripType, clientName: string,
  tollCost, parkingCost, dailyAllowance, holidayPay, etcCost: number
}
```

- `startedAt`/`endedAt`는 클라가 보내지 않는다. 서버 수신 시각. 한 번에 저장하는 `POST /api/trips`만 예외로 `startedAt`을 받는다(출발 저장을 못 한 경우).
- `odoAi`도 클라가 보내지 않는다. 서버가 `photoId`로 저장해 둔 추출 결과를 붙인다. 클라가 AI 값을 조작할 수 없게 하려는 것.
- `startPhotoId == null`이면 `manualReason` 필수(없으면 400 `BAD_REQUEST`, field=`manualReason`).

### 관리자

| 메서드 | 주소 | 요청 | 응답 | 오류 | 성공 문구 |
| --- | --- | --- | --- | --- | --- |
| PATCH | `/api/admin/trips/{id}` | `{ startOdo: number, endOdo: number\|null }` | `Trip`(다시 판정) | 400, 404 | DONE-05 |
| POST | `/api/admin/trips/{id}/confirm` | `{ employeeId }` 확인자 | `Trip` | 404 | DONE-03 |
| POST | `/api/admin/trips/{id}/unconfirm` | — | `Trip` | 404 | — |
| POST | `/api/admin/trips/confirm-bulk` | `{ ids: string[], employeeId }` | `Trip[]` | 400 | DONE-04 |
| GET | `/api/trips/export` | 아래 | xlsx | 400, 500 | DONE-06 / ERR-03 |
| POST | `/api/vehicles` | `VehicleInput` | `Vehicle` | 400, 409 `PLATE_EXISTS` | DONE-05 |
| PUT | `/api/vehicles/{id}` | `VehicleInput` | `Vehicle` | 400, 404, 409 | DONE-05 |
| DELETE | `/api/vehicles/{id}` | — | 204 | 404, 409 `VEHICLE_HAS_RESERVATIONS` | — |
| POST | `/api/admin/reservations/{id}/cancel` | `{ reason: string }` 필수 | `Reservation`(cancelled_by_admin) | 400, 404 | RSV-05 |
| GET | `/api/admin/settings` | — | `AdminSettings` | 500 | — |
| PUT | `/api/admin/settings` | `AdminSettings` | `AdminSettings` | 400 | DONE-07 |
| POST | `/api/admin/import` | multipart `photos`(여러 장) | `OdoExtract[]` 실패한 장은 `{ error: {code,message} }` | 400 | ERR-04 |

`VehicleInput = { plateNo, model, kind, category, lastOdo: number|null, status: 'available'|'maintenance', ownerEmployeeId: string|null }`

### 예약

| 메서드 | 주소 | 요청 | 응답 | 오류 | 문구 |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/reservations` | `vehicleId`, `employeeId`, `from`, `to`, `status` | `Reservation[]` startAt 오름차순 | 400 | RSV-07(빈 목록) |
| GET | `/api/reservations/{id}` | — | `Reservation` | 404 | |
| POST | `/api/reservations` | `ReservationInput` | 201 `Reservation` | 400, 409 `RESERVATION_CONFLICT`·`VEHICLE_UNAVAILABLE` | RSV-02 |
| PATCH | `/api/reservations/{id}` | `ReservationInput` 중 바꿀 필드 + `employeeId` 필수 | `Reservation` | 400, 403, 404, 409 | RSV-03 |
| DELETE | `/api/reservations/{id}?employeeId=` | — | `Reservation`(cancelled) | 403, 404 | RSV-05 |

`ReservationInput = { vehicleId, employeeId, startAt, endAt, usage, destination, projectCode, projectName? }` — `employeeName`, `department`는 서버가 사원 목록에서 채운다.

## 4. 사진 올리기

| 항목 | 규칙 |
| --- | --- |
| 방식 | `multipart/form-data` |
| 필드 | `photo`(파일, 필수), `vehicleId`(필수), `side` = `start` \| `end`(필수) |
| 클라 처리 | 긴 변 1600px JPEG(품질 0.85)로 줄여 보냄. 실패하면 원본 그대로 |
| EXIF | 캔버스로 줄이면 EXIF가 없어진다. 그래서 클라는 줄이기 전에 원본에서 `DateTimeOriginal`을 읽어 `takenAt`(시각 문자열) 필드로 같이 보낸다. 서버는 파일 EXIF가 있으면 그걸 먼저 쓴다 |
| 크기 | 10MB 초과 413 |
| 서버 저장 | 받은 파일을 그대로 저장(이게 "원본"), SHA-256 해시 계산, 추출 결과(OdoAi)를 photoId에 묶어 둠 |
| 중복 | 해시가 저장된 운행 사진과 같으면 `duplicateTripId`를 채워 응답(막지는 않음). 운행 저장 때 rules가 `DUPLICATE_PHOTO` 판정. 같은 운행 출발=도착이면 400 `SAME_PHOTO` |
| LLM에 주는 것 | 사진만. 직전 누적거리는 주지 않는다 |
| 시간 | LLM 60초 제한. 프론트는 5초 지나면 CAP-03 |

## 5. 엑셀 내보내기

`GET /api/trips/export?form=logbook|personal&from=YYYY-MM-DD&to=YYYY-MM-DD&vehicleId=&confirmedOnly=true`

| 항목 | 값 |
| --- | --- |
| `form` | `logbook` = 법인차량 운행기록부(국세청 서식, `kind=corporate`만), `personal` = 개인차량 정산서(`kind=personal`만). 필수 |
| `from`, `to` | 선택. 없으면 이번 달 1일~오늘 |
| `vehicleId` | 선택 |
| `confirmedOnly` | 선택, 기본 false |
| Content-Type | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` |
| Content-Disposition | `attachment; filename="logbook_20261201_20261219.xlsx"; filename*=UTF-8''운행기록부_20261201_20261219.xlsx` (personal은 `personal_…` / `개인차량정산서_…`) |
| 빈 결과 | 오류 아님. 머리글만 있는 파일 |
| 유류비 | personal 양식의 유류비 = `distanceKm × fuelRatePerKm` (원, 정수) |

프론트는 `<a href download>`로 연다. 실패하면 서버가 JSON 오류를 주므로 fetch로 받는 방식으로 바꿔야 ERR-03을 띄울 수 있다(아래 프론트 할 일).

## 6. 프론트가 바꿀 것

| 파일 | 지금 | 바꿀 것 |
| --- | --- | --- |
| `web/src/api/types.ts` `Trip.odoAi` | `{start:number\|null; end:number\|null}` | `{ start: OdoAi \| null; end: OdoAi \| null }`, `OdoAi` 타입 추가. 화면에서 `odoAi.start` 숫자로 쓰던 곳은 `odoAi.start?.value` |
| `types.ts` `OdoExtract` | `odometerKm, rawText, displayRead, confidence, retakeReason` | `photoId, photoHash, duplicateTripId, takenAt, odoAi: OdoAi, retakeReason` |
| `types.ts` `Trip` | `employeeId`, `projectCode`, 좌표, 사진 해시·촬영시각, `usage`, `fuel`, 정산 필드, `confirmedBy/At`, `reservationId` 없음 | 1장 Trip 필드 전부 추가. `manualReason`, `startPhotoUrl` 등 optional(`?`) 빼고 필수로 |
| `types.ts` `TripCheck.level` | `Level` | `'check' \| 'mismatch'` |
| `types.ts` `Vehicle` | `category?`, `status?`, `deletedAt?` optional, `ownerEmployeeId`·`lastDestination` 일부 없음 | 모두 필수, `ownerEmployeeId: string\|null`, `lastDestination: string\|null` |
| `types.ts` `Reservation` | `plateNo?`, `usage?`, `projectCode?`, `cancelReason?` optional | 모두 필수(`cancelReason: string\|null`, `tripId: string\|null`) |
| `types.ts` `ReservationInput` | `employeeName`, `department` 보냄 | 빼기 |
| `types.ts` `VehicleInput` | `ownerEmployeeId` 없음 | 추가 |
| `types.ts` `AdminSettings` | `fuelRatePerKm`만 | `longTripKm` 추가 |
| `types.ts` `AvailabilityResult.conflict` | optional | `ReservationConflict \| null` |
| `web/src/api/client.ts` `extractOdometer` | `photo`, `vehicleId`만 | `side`, `takenAt` 추가(EXIF는 줄이기 전에 읽기) |
| `client.ts` `TripSaveInput` / `saveTrip` | `vehicle`·`employee` 객체 통째로, `startOdoAi`/`endOdoAi` 숫자, `startedAt`/`endedAt`, `startPhotoMissingReason`, `fuel`, `expenses{toll,parking}` | `TripStartInput`/`TripEndInput`으로. `vehicleId`, `employeeId`, `startPhotoId`, `endPhotoId`, `manualReason`, `tollCost`, `parkingCost` 등 평평하게. AI 값·시각은 보내지 않음. 출발 화면(`StartPage.tsx`)은 `POST /api/trips/start`, 도착(`EndPage.tsx`)은 `POST /api/trips/{id}/end` |
| `client.ts` 픽스처 `saveTrip` | check code `GAP`, `MANUAL` | `ODO_GAP`(VAL-05 문구), `START_PHOTO_MISSING`(VAL-09 문구) |
| `client.ts` `confirmTrip`, `confirmTripsBulk` | 본문 없음 / `{ids}` | `{ employeeId }` / `{ ids, employeeId }` |
| `client.ts` `createReservation`, `updateReservation` 409 처리 | 본문을 `ReservationConflict`로 읽음 | 본문 `.conflict`를 읽음. 다른 오류도 `{code,message}`로 읽어 code→문구 ID |
| `client.ts` `cancelReservation` | `DELETE /api/reservations/{id}` | `?employeeId=` 붙이기 |
| `client.ts` `getJson` | `!res.ok`면 상태 숫자만 담은 Error | `{code,message}`를 담은 `ApiError` 던지기 |
| `web/src/api/draft.ts` | `startPhotoMissingReason` | `manualReason`, 그리고 출발 때 받은 `tripId`, `startPhotoId` 보관 |
| `web/src/api/fixtures.ts` | `odoAi` 숫자, `manualReason` | 새 모양으로. 가능하면 `fixtures/*.json`을 그대로 import |
| `web/src/pages/admin/TripListPage.tsx` 내보내기 | `<a href download>` | fetch → blob → 다운로드. 실패 시 ERR-03 |

## 7. 서버가 바꿀 것

현재 서버는 `feat/jiyeon/server-skeleton`의 `server/cmd/app/main.go` 하나(health, 가짜 vehicles, 빈 trips)다.

| 위치 | 할 것 |
| --- | --- |
| `GET /api/vehicles` | 가짜 `v1` 대신 픽스처. id는 `V01` 형식, `category`, `status`, `ownerEmployeeId`, `lastDestination`, `deletedAt` 포함 |
| `writeJSON` | `charset=utf-8`, 상태 코드 인자 추가. `writeError(w, status, code, message)` 추가 |
| 새 패키지 `rules` | 2장 판정 전부. 저장·PATCH·import가 모두 여기만 부른다 |
| 새 패키지 `ai` | `tools/odo-eval/prompt.txt`를 그대로 프롬프트로. 응답 JSON을 `OdoAi`로 바꿈(`TRIP_A/B→TRIP`). 공급자는 `AI_PROVIDER`(사내 LLM / anthropic, 키는 `.env`의 `API_KEY`) |
| 새 패키지 `store` | 사진 원본 파일 + 해시 + 추출 결과, Trip, Reservation, Vehicle, Settings. 예약 겹침은 한 트랜잭션 |
| 엔드포인트 | 3장 표 전부. 시각은 KST `+09:00`로 응답(`time.FixedZone("KST", 9*3600)`) |
| `/api/trips/export` | xlsx 2종(excelize 등), 5장 헤더 |
| `/api/photos/{photoId}` | 저장한 원본 내려주기 |
| `/` 정적 파일 | SPA라서 없는 경로는 `index.html`로 |

## 8. 13:45 추가

프론트 두 곳이 이 모양대로 만들고 있으니 이름과 모양을 바꾸지 않는다. 규칙과 근거는 [fleet-rules.md](fleet-rules.md), [../research/fleet-legal-basis.md](../research/fleet-legal-basis.md). 시각은 모두 KST `+09:00`, 날짜는 `YYYY-MM-DD`.

### 8-1. 출발·도착 시각 고치기

| 요청 | 추가 필드 | 규칙 |
| --- | --- | --- |
| `POST /api/trips/start` | `startedAt?` (ISO) | 없으면 지금. 지금보다 10분 넘게 뒤면 400 `TIME_IN_FUTURE` (`field: startedAt`). `Z`나 다른 오프셋은 `+09:00`로 바꿔 저장 |
| `POST /api/trips/{id}/end` | `endedAt?` (ISO) | 없으면 지금. 출발 시각보다 늦지 않으면 400 `TIME_REVERSED` (`field: endedAt`, VAL-02). 10분 넘게 미래면 400 `TIME_IN_FUTURE` |
| `POST /api/trips` (한 번에 기록) | `startedAt?`, `endedAt?` | 위와 같음 |

0장 표의 400 `TIME_NOT_INCREASING`은 도착 기록에서는 `TIME_REVERSED`로 바뀌었다. 프론트는 둘 다 VAL-02로 보여 준다.

### 8-2. 도착 입력에 더 받는 것

`POST /api/trips/{id}/end`(와 `POST /api/trips`)가 아래를 받아 Trip에 그대로 저장하고 응답 Trip에도 같은 이름으로 돌려준다.

| 필드 | 타입 | 메모 |
| --- | --- | --- |
| `waypoint` | string | 경유지 |
| `fuel.receiptPhotoId` | string? | 8-4로 올린 영수증. 저장하면 `fuel.receiptUrl = /api/photos/{id}`. 없는 id면 400 `field: fuel.receiptPhotoId` |
| `fuel.aiLiters`, `fuel.aiAmount` | number? / integer? | 8-4 영수증 읽기에서 AI가 처음 읽은 값. 정확도 측정용, 판정에 쓰지 않음 |
| `tripType` | `외근`·`국내출장`·`해외출장`·`본사` | 개인차량 정산서 "구분" |
| `clientName` | string | 거래처 |
| `tollCost`, `parkingCost`, `dailyAllowance`, `holidayPay`, `etcCost` | int(원) | 0 이상, 아니면 400 |
| `memo` | string | 정산서 "비고" (없으면 `docNo`) |
| `expenseAccount` | string | 계정과목. 정산서에는 `(제)`·`(판)`·`(경)` 접두를 떼고 쓴다. `accountTitle`이 비어 있으면 같은 값으로 채운다 |

### 8-3. 개인차량 등록

`POST /api/vehicles/personal` `{employeeId, plateNo, model}` → 200 `Vehicle` (`kind: personal`, `ownerEmployeeId = employeeId`, `category: 승용`, `lastOdo: null`).

- 번호판은 공백을 빼고 `^(서울|부산|…|제주)?\d{2,3}[가-힣]\d{4}$`로 검사. 예: `12가3456`, `123가4567`, `서울12가3456`. 틀리면 400 `PLATE_INVALID` (`field: plateNo`).
- 지워지지 않은 차 중 같은 번호가 있으면 409 `PLATE_EXISTS` (`field: plateNo`).
- `GET /api/vehicles?ownerEmployeeId=E01`은 그 사원의 차만, `&kind=personal|corporate`로 종류도 거를 수 있다.

### 8-4. 영수증 사진

`POST /api/photos` (multipart: `photo`, `side=receipt` 기본, `vehicleId?`, `takenAt?`) → 200 `{photoId, url, takenAt}`. `takenAt`은 파일 EXIF가 우선이고, 없으면 보낸 `takenAt`(리사이즈 전 원본에서 읽은 값), 둘 다 없으면 null. `url`은 `/api/photos/{photoId}`. `read`를 보내지 않으면 AI는 부르지 않는다. 크기·형식 오류는 4장과 같다(413 `PHOTO_TOO_LARGE`, 415 `PHOTO_TYPE`).

**영수증 읽기 (`side=receipt` + `read=1`)**: 사진을 저장한 뒤 주유 영수증 프롬프트(`server/internal/ai/prompts/fuel_receipt.txt`, 원본 `benchmarks/fuel_receipt_prompt.txt`)로 읽어 응답에 붙인다. 모델은 품목 줄만 옮기고, 연료 판정·합계·검산은 서버 코드가 한다(`ai.Summarize`). 카드번호·승인번호는 받지도 저장하지도 않는다.

```
200 {
  photoId, url, takenAt,
  receipt?: {
    isFuelReceipt: boolean,      // 주유소·충전소 영수증인가
    cancelOnly: boolean,         // 취소 전표만 있음
    fuelLiters: number|null,     // 연료 품목(휘발유·경유·LPG·등유·고급휘발유·전기 충전) 리터 합
    fuelAmount: integer|null,    // 연료 품목 금액 합(세차·요소수·상품 제외)
    unitPrice: integer|null,     // 첫 연료 줄의 단가
    finalPaid: integer|null,     // 실제 승인된 결제액(선승인·포인트 제외)
    excluded: [{ name, amount: integer|null }],   // 뺀 품목
    flags: { liters?: 'unreadable'|'check', amount?: 'unreadable'|'check' }
  },
  receiptError?: { code: 'AI_FAILED'|'AI_TIMEOUT', message }   // 사진은 저장됨
}
```

- `flags.amount = 'check'`: 연료 줄의 리터×단가가 금액과 2% 넘게 또는 500원 넘게 다르다. `unreadable`: 값이 없다(그 칸은 비워 둔다).
- `isFuelReceipt=false`나 `cancelOnly=true`이면 `fuelLiters`·`fuelAmount`·`finalPaid`는 null.
- 시간 제한은 4장과 같다(60초, 사내 LLM 대기열 포함). 화면은 65초까지 기다린다.
- 도착 저장 때 `fuel.aiLiters`·`fuel.aiAmount`(number/integer, null 가능)에 AI가 처음 읽은 값을 같이 보낸다. 운전자가 고친 `liters`·`amount`와 비교해 정확도를 잰다(계기판의 `odoAi`와 같은 목적). 서버는 받은 그대로 저장한다.

### 8-5. 차량 관리 정보

`Vehicle`에 필드를 더한다.

| 필드 | 타입 | 기본 |
| --- | --- | --- |
| `registeredAt` | `YYYY-MM-DD`? | null |
| `ownership` | `owned`·`lease`·`rent` | `owned` |
| `inspectionDueAt` | `YYYY-MM-DD`? | null이면 등록일로 계산 |
| `insuranceDueAt` | `YYYY-MM-DD`? | null |
| `harshUse` | bool | `true` |
| `turbo` | bool | `false` |

`PATCH /api/vehicles/{id}/fleet`은 위 필드 중 보낸 것만 바꾸고 `Vehicle`을 돌려준다. 날짜에 `null`을 보내면 지운다. 날짜 형식이 틀리거나 `ownership`이 셋 중 하나가 아니면 400 `field`.

### 8-6. 정비 기록

`MaintenanceRecord` = `{id, vehicleId, date, odo|null, item, cost, vendor, memo, createdBy|null, createdAt}`.
`item`은 `엔진오일·필터`, `타이어 위치 교환`, `브레이크액`, `실내 공조 필터`, `에어클리너`, `정기검사`, `보험 갱신`, `수리`, `기타` 중 하나.

| 메서드 | 경로 | 본문 | 응답 |
| --- | --- | --- | --- |
| GET | `/api/vehicles/{id}/maintenance` | | `MaintenanceRecord[]` 최신순 |
| POST | `/api/vehicles/{id}/maintenance` | `{date?, odo?, item, cost?, vendor?, memo?, employeeId?}` (date 없으면 오늘) | 201 `MaintenanceRecord`. item이 목록 밖이면 400 `field: item` |
| DELETE | `/api/maintenance/{id}` | | 204, 없으면 404 |

소모품·정기검사·보험 갱신 기록은 그 알림의 기준점을 새로 잡는다(정기검사 기록 날짜 + 2년, 보험 갱신 날짜 + 1년).

### 8-7. 정비 알림

`GET /api/maintenance/alerts?vehicleId=` → `MaintenanceAlert[]`. 법인차만, 아직 때가 안 된 항목은 빼고, `mismatch` → `check` → `info` 순(같으면 남은 날이 적은 순).

```
{vehicleId, plateNo, model,
 kind: 'inspection'|'insurance'|'consumable', item, basis: '법정'|'권장'|'자체',
 dueAt: 'YYYY-MM-DD'|null, dueOdo: int|null, remainingDays: int|null, remainingKm: int|null,
 level: 'info'|'check'|'mismatch', message, fineEstimate: int|null, noRecord: bool}
```

| 항목 | info | check | mismatch |
| --- | --- | --- | --- |
| 정기검사(`item: 정기검사`) | D-90부터 "받을 수 있음" | D-30부터, 만료 후 31일까지 | 만료 + 31일이 지남. `fineEstimate` = 4만원 + 3일마다 2만원, 최대 60만원 |
| 의무보험(`item: 의무보험`) | D-75부터 | D-30부터 | 만료일 당일과 그 뒤 |
| 소모품 | | 남은 거리 1,000km 이하 또는 남은 기간 30일 이하 | 남은 거리 또는 기간 0 이하 |

- 검사 만료일은 `inspectionDueAt`, 없으면 등록일로 계산(승용: 2025-01-01 이후 등록 최초 5년, 그 전 4년, 이후 2년 / 승합·화물: 차령 4년 이하 2년, 초과 1년). 계산한 경우 `noRecord: true`.
- 소모품 주기: 엔진오일 15,000km·12개월(터보 10,000km), `harshUse`면 절반·6개월 / 타이어 위치 교환 10,000km·12개월 / 브레이크액 50,000km / 실내 공조 필터 15,000km·12개월 / 에어클리너 40,000km. 전기차(차종 이름으로 판단)는 엔진오일 없음. 기록이 없으면 등록일·0km부터 세고 `noRecord: true`.
- 남은 거리는 차의 `lastOdo` 기준. `lastOdo`가 없으면 기간만 본다.

### 8-8. 운영 통계

`GET /api/stats?from&to&vehicleId&kind` (기본: 이번 달 1일 ~ 오늘). 도착까지 끝난 운행만 세고, 취소·운행 중은 뺀다. 비율은 0~1(소수 둘째 자리).

```
{period: {from, to, businessDays},
 summary: {distanceKm, trips, fuelLiters, fuelAmount, checkCount, mismatchCount, unconfirmed, gapCount, gapKm},
 vehicles: [{vehicleId, plateNo, model, kind, trips, distanceKm, commuteKm, businessRatio, commuteRatio,
             activeDays, utilization, fuelLiters, fuelAmount, fuelByCard: {corporate, personal},
             fuelCost, tollCost, parkingCost, totalCost, gapCount, checkCount, mismatchCount}],
 employees: [{employeeId, name, department, trips, distanceKm, totalCost}],
 departments: [{department, trips, distanceKm, totalCost}],
 fuelByCard: {corporate: {count, liters, amount}, personal: {count, liters, amount}}}
```

- `businessDays`: 기간 안 평일 수(공휴일은 빼지 않음). `utilization = activeDays / businessDays`(최대 1), `activeDays`는 출발한 날짜 수.
- `businessRatio`: 기록된 운행은 모두 업무용(출퇴근 포함)이라 거리가 있으면 1. `commuteRatio = commuteKm / distanceKm`.
- 비용: 법인차 `fuelCost` = 주유 금액, 개인차 `fuelCost` = 거리 × `fuelRatePerKm`. `totalCost = fuelCost + tollCost + parkingCost`.
- `checkCount`·`mismatchCount`는 그 판정의 운행 수, `unconfirmed`는 확인 안 된 운행 수, `gapCount`·`gapKm`은 `ODO_GAP`이 붙은 운행 수와 직전 도착과의 차이 합.
- 법인차는 운행이 없어도 `vehicles`에 0으로 나온다. `vehicles`·`employees`·`departments`는 거리 많은 순.

### 8-9. 엑셀 내보내기 거르기

`GET /api/trips/export`가 `employeeId`(그 사원 운행만, 본인 개인차량 정산서용)와 `kind`(`corporate`|`personal`)도 받는다. `form`이 없으면 `kind=personal`일 때 `personal`, 아니면 `logbook`.

## 9. 14:10 추가 (버그 수정)

| 항목 | 내용 |
| --- | --- |
| `POST /api/photos` 인식 실패 | 200으로 `photoId`·`photoHash`와 `odoAi {value:null, confidence:"low", displayRead:"NONE"}`, `extractError {code: AI_FAILED\|AI_TIMEOUT, message}`를 줍니다. 사진은 저장돼 있으니 그 `photoId`로 출발·도착하면 `MANUAL_ODO`(직접 입력)로 판정합니다. |
| 일괄 확인 | 끝난 운행만 확인합니다. 건너뛴 id는 응답 헤더 `X-Skipped-Ids`(쉼표 구분). 한 건 확인에서 운행 중·취소 운행은 409 `TRIP_NOT_COMPLETED`. |
| 확인 취소 | 도착이나 수정 뒤 확인 필요·불일치가 생기면 확인 완료가 풀립니다. 앞뒤 운행도 다시 판정합니다. |
| 남의 개인차 출발 | 403 `PERSONAL_NOT_OWNER`, field `vehicleId`. |
| `ODO_ORDER` (확인 필요) | 출발 시각 순으로 다음 운행의 출발 누적거리보다 이 운행의 누적거리가 1km 넘게 큰 경우. 이유에 상대 운행의 시각과 누적거리를 적습니다. |
| 차종 | `category`: 승용·SUV·승합·화물·경차(영문 별칭 허용). 비우면 승용. |
