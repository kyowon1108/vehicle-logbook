# v2 구현 코드 독립 검토

- `git diff e9656d4..HEAD -- server web/src` 범위를 설계 기준(`05-functions.md`, `09-api.md`, `07-ai.md`)에 맞춰 읽기 전용으로 검토했습니다.
- 치명 0건, 높음 4건, 보통 11건, 낮음 20건을 확인했습니다(빌드·테스트 미실행, 정적 검토).
- 가장 먼저 고쳐야 할 곳은 판독 취소·업로드 경합(`photos.go`, `reading.ts`), 동시 재시도 시 `idempotent` 중복 실행(`idem.go`), `changed`/`typed` 오집계(`aicalls.go`), `CLOSE_FAILED`·`ODO_ORDER` 누락(`rules.go`)입니다.
- 서버-화면 계약은 엔드포인트·주요 스키마가 대체로 맞으나, 신규 오류 코드 6종과 `FIELD_LABEL` 누락, `fxv2.ts`의 구간 거리·미리 보기·품질 집계 차이가 있습니다.
- `stats.go`의 주말 가동일·카드 미지정 주유 집계 및 `review.go`의 주유량 반올림 차이도 함께 정리했습니다.

## 1. 기록이 틀어지는 결함

### 높음 — 동시 재시도 요청에서 멱등성 보장이 깨져 중복 저장됨
- **위치**: `server/internal/api/idem.go:88-96`
- **무엇이 틀리는지**: 첫 요청이 실패(`e.status == 0`)한 뒤 대기 중이던 2번·3번 요청이 `<-e.done`에서 깨어나면, `st.m`에 새 엔트리를 등록하거나 `captureWriter`로 감싸지 않고 곧바로 `f(w, r)`를 동시에 실행합니다.
- **드러나는 순서**:
  1. 같은 `requestId`로 `POST /api/trips` 3건이 동시에 들어옵니다.
  2. 1번 요청이 일시 오류(예: 500)로 실패해 `e.status = 0`, 맵 삭제, `close(e.done)`이 실행됩니다.
  3. 대기하던 2번과 3번이 모두 `e.status == 0`을 보고 `f(w, r)`를 병렬 실행해 운행이 2건 저장되고, 응답도 `idem`에 남지 않습니다.
- **고치는 방향**: `e.status == 0`일 때 루프로 돌아가 `st.m`을 다시 선점하도록 바꿉니다.

### 보통 — `startCheck`가 과거 시점 조회 시 현재 차량 주행거리를 이어받을 값으로 반환함
- **위치**: `server/internal/api/startcheck.go:113-121`
- **무엇이 틀리는지**: `lastArrived(v.ID, at)`가 `at` 이전 도착 운행이 없어 `nil`을 돌려주면, `w.vehicles[v.ID].LastOdo`를 그대로 `carriedOdo`에 넣습니다. `stored.LastOdo`는 등록 주행거리지만 과거 시점 이후의 값이 반영되어 있을 수 있습니다(추정: `vehicleView`를 거치기 전 `wd.vehicles` 원본 값이라 실제 ERP/수동 수정으로 최신 주행거리가 들어간 경우).
- **드러나는 순서**:
  1. 등록 주행거리가 최신 값으로 갱신된 차(또는 과거 운행 이력이 없는 차)에서 `GET /api/vehicles/{id}/start-check?at=어제` 또는 과거 시각 `POST /api/trips`(다녀온 기록)를 호출합니다.
  2. `at` 이전 도착 운행이 없으므로 `stored.LastOdo`가 `carriedOdo`로 반환되어 과거 운행 출발값으로 이어받게 됩니다.
- **고치는 방향**: `at`이 과거이고 `at` 이후 완료된 운행이 있는 경우에는 `stored.LastOdo`를 이어받지 않고 `no_history`로 처리합니다.

### 보통 — 통계(`stats.go`)의 주말 가동일·카드 미지정 주유 집계가 엑셀·규칙과 다름
- **위치**: `server/internal/api/stats.go:208-213`, `server/internal/api/stats.go:219-237`
- **무엇이 틀리는지**:
  - 208~212줄은 며칠짜리 운행의 둘째 날부터 주말(토·일)을 제외하지만, 213줄 `vs.days[at.Format("2006-01-02")] = true`는 출발일이 주말이어도 무조건 `ActiveDays`에 더합니다. 분모(`BusinessDays`)는 평일만 세므로 주말 운행이 많으면 가동률이 실제보다 부풀려집니다.
  - 219~237줄은 `f.Card == "personal"`이 아니면 모두 `corporate`로 집계하지만, 검토용 목록(`server/internal/excel/review.go:427-433`)은 `f.Card == "corporate"`일 때만 법인카드로 셉니다.
- **드러나는 순서**:
  1. 토요일에만 운행한 차량으로 `GET /api/stats`를 부르면 `businessDays` 대비 `activeDays`가 1로 잡힙니다.
  2. `card: ""`이고 `amount: 50000`인 주유 건을 저장하면 통계에는 법인카드 50,000원으로 잡히고 검토용 목록 법인카드 칸에는 빠집니다.
- **고치는 방향**: 출발일도 평일일 때만 `vs.days`에 넣고, 주유 카드 집계는 `"corporate"`만 법인카드로 분류합니다.

### 보통 — 정리하기(`TidyPage.tsx`) 폴링이 저장 중 가드 없이 목록을 갱신함
- **위치**: `web/src/pages/driver/TidyPage.tsx:157-185`
- **무엇이 틀리는지**: 주석(162줄)에는 "저장 중에는 목록을 바꾸지 않는다"고 적혀 있으나 `saving` 상태를 검사하지 않아, 저장 요청 도중 도착한 5초 폴링 `listOrganize` 응답이 `trips`와 `cards`를 갱신합니다.
- **드러나는 순서**:
  1. 읽는 중인 카드가 있는 상태에서 `정리 저장`을 누릅니다.
  2. `saveOrganize` 응답이 오기 전에 5초 폴링 응답이 도착해 `setTrips`·`setCards`를 덮어씁니다.
  3. 저장 완료/실패 시점의 화면 카드 상태와 서버 응답 처리 기준이 어긋날 수 있습니다.
- **고치는 방향**: `saving`이 `true`인 동안 폴링 결과를 무시하거나 폴링 타이머를 멈춥니다.

### 낮음 — 담당자 닫기(`adminCloseTrip`)가 `markOrganized`를 호출하지 않음
- **위치**: `server/internal/api/organize.go:440-442`
- **무엇이 틀리는지**: 열린 운행(또는 도착값만 빈 끝난 운행)을 담당자가 닫을 때 `wd.judge(t, now)`만 부르고 `markOrganized(t, now)`를 부르지 않아 저장소에 `organizedAt`이 찍히지 않습니다. `tripView`가 `organizeStatus`를 다시 계산하므로 화면 상태는 맞지만 저장된 `organizedAt`은 `null`로 남습니다.
- **드러나는 순서**:
  1. 도착지가 이미 채워진 열린 운행을 `POST /api/admin/trips/{id}/close`로 닫습니다.
  2. 저장된 운행 문서의 `organizedAt`이 `null`이고 `organizeStatus`가 갱신 전 값으로 남습니다.
- **고치는 방향**: `adminCloseTrip`과 `closePrevious`(`server/internal/api/trips.go:772`)의 `PutTrip` 전에 `markOrganized`를 호출합니다.

### 낮음 — `NextID`의 2자리 제로패딩으로 `T100` 이상에서 문자열 정렬 순서가 뒤집힘
- **위치**: `server/internal/store/store.go:75`, `server/internal/store/store.go:121-138` (사용처: `server/internal/api/aicalls.go:170-176`, `server/internal/api/dash.go:170`)
- **무엇이 틀리는지**: `T01`~`T99` 다음 `T100`이 되면 `ORDER BY id`와 `t.ID > last.ID` 비교에서 `"T100" < "T99"`로 판단됩니다.
- **드러나는 순서**: 운행이 100건 이상 쌓인 뒤 같은 도착 시각을 가진 `T99`와 `T100`을 `dash.go:170`에서 비교하거나 중복 사진 운행을 고를 때(`aicalls.go:169`) `T99`가 `T100`보다 뒤로(또는 더 큰 ID로) 판정됩니다.
- **고치는 방향**: `ID` 비교 시 숫자 접미사 기준으로 비교하거나 `NextID` 자리수를 넉넉히 늘립니다.

### 낮음 — `idem.go`가 2MB 초과 본문을 잘라 버린 채 핸들러에 넘김
- **위치**: `server/internal/api/idem.go:60-61`
- **무엇이 틀리는지**: `requestID` 조회 시 `io.LimitReader(r.Body, 2<<20)`로 읽은 뒤 잘린 바이트로 `r.Body`를 교체합니다.
- **드러나는 순서**: 2MB가 넘는 JSON 본문이 `idempotent` 라우트로 들어오면 뒤쪽 바이트가 잘려 JSON 파싱 오류로 실패합니다(일반 요청에서는 발생 가능성 낮음, 추정).
- **고치는 방향**: `X-Request-Id` 헤더가 없을 때 `decode` 단계와 본문 버퍼를 공유하거나 크기 초과 시 바로 413/400을 돌려줍니다.

- 누적 주행거리 연속성(`source=carried` vs `photo`/`manual`), `next_start` 앞 운행 닫기(`closePrevious`), `POST /api/trips` 구간 거리 운행(`IsRoute()`)의 직전 운행/`lastOdo` 제외 로직 자체는 확인했고 문제 없음.
- `server/internal/api/personal_routes.go`의 구간 CRUD·좌표 4칸 검증·`lastUsedAt` 갱신은 확인했고 문제 없음.

## 2. 사진 읽기

### 높음 — `cancelReading`의 `photoKept` 확인과 `job.cancel()` 사이 경쟁 상태로 운행에 붙은 판독이 취소됨
- **위치**: `server/internal/api/photos.go:375-412`, `server/internal/api/photos.go:502-516`
- **무엇이 틀리는지**: `photoKept(id)`는 별도 DB 트랜잭션(377~388줄)에서 확인한 뒤 399줄에서 락 없이 `job.cancel()`을 호출합니다. 그 사이에 `POST /api/trips/start`·`/end`가 저장되면 이미 운행에 붙은 사진인데도 판독이 취소됩니다.
- **드러나는 순서**:
  1. 운전자가 사진 판독 중(예: 29.9초 시점)에 `출발 저장`/`도착 저장`을 누릅니다.
  2. 브라우저의 30초 `giveUp` 타이머가 울려 `POST /api/photos/{id}/reading/cancel`(또는 `replaces`)을 보냅니다.
  3. `cancelReading`이 `kept == false`를 읽고 직후 저장 트랜잭션이 커밋된 뒤 `job.cancel()`이 실행되어 운행에 붙은 사진이 `cancelled`로 끝납니다.
- **고치는 방향**: `job.cancel()` 직전에도 `s.readings.mu`로 보호된 `attached` 상태(또는 동일 직렬화 경로)를 다시 확인하고, 저장 시점에 사진을 붙은 것으로 표시합니다.

### 높음 — 업로드 중 포기·다시 찍기 시 `photoId`가 없어 서버 판독을 멈추지 못함
- **위치**: `web/src/api/reading.ts:171-185`, `web/src/api/reading.ts:207-230`, `server/internal/api/photos.go:478-490`
- **무엇이 틀리는지**: `OdoReadingTask`는 `photoId`를 받기 전(`phase === 'uploading'`)에 `giveUp()`·`leave()`·연속 `start()`(다시 찍기)를 하면 `ctrl.abort()`만 부르고 취소 API나 `replaces`를 보내지 못합니다. 서버의 `wait=false` 업로드는 `startReading`이 시작되면 요청 컨텍스트(`r.Context()`)와 분리된 `context.Background()`로 판독을 돌리므로(233줄), 응답이 브라우저에 닿기 전 끊겨도 판독이 끝까지 실행됩니다.
- **드러나는 순서**:
  1. 느린 망에서 사진 A를 올립니다(서버는 이미 저장하고 `runReading` 시작).
  2. 응답 도착 전 사진 B로 다시 찍거나 화면을 떠납니다.
  3. `prev.photoId`가 `null`이라 `replaces`와 `cancel`이 모두 생략되어 사진 A의 판독이 사내 LLM 슬롯을 계속 차지합니다.
- **고치는 방향**: `wait=false`에서도 `r.Context()`가 응답 전송 전에 취소되면 아직 운행에 붙지 않은 `job`을 취소하거나, 클라이언트가 업로드용 임시 키로 취소할 수 있게 합니다.

### 높음 — AI가 `TRIP`/`RANGE`/`NONE`과 함께 숫자를 돌려주면 품질 집계가 `typed` 대신 `changed`로 오집계됨
- **위치**: `server/internal/ai/ai.go:201-229`, `server/internal/api/photos.go:256`, `server/internal/api/aicalls.go:220-226`, `server/internal/api/aicalls.go:523-542`
- **무엇이 틀리는지**: `domain.Photo.OdoValue()`(`server/internal/domain/domain.go:722-726`)는 `DisplayRead`가 `TRIP`·`RANGE`·`NONE`이면 숫자를 버리고 `nil, "failed"`를 돌려줍니다. 반면 `ParseAnswer`는 숫자를 `Value`에 남기고 `computeAiQuality`와 `viewAiCall`은 `c.OK && c.Value != nil`만 검사해 `DisplayRead`를 걸러 내지 않습니다.
- **드러나는 순서**:
  1. 모델이 `{odometer_km: 420, display_read: "TRIP"}`을 반환합니다.
  2. `OdoValue()`는 값을 버려 운전자가 누적 주행거리 `42100`을 직접 입력합니다.
  3. `GET /api/admin/ai-quality`는 이를 `typed`(AI가 못 읽어 직접 입력)가 아니라 `changed`(AI가 틀려 사람이 고침)로 셉니다. 숫자가 우연히 같으면 `firstReadMatched`로 셉니다.
- **고치는 방향**: `computeAiQuality`와 `viewAiCall`의 `read` 판정에 `c.Kind != odometer || (c.DisplayRead != "TRIP" && c.DisplayRead != "RANGE" && c.DisplayRead != "NONE")` 조건을 추가합니다.

### 보통 — `giveUp()` 직후 도착한 빠른 `done` 응답이 `gaveUp` 상태를 덮어쓰고 `onSettled`를 호출함
- **위치**: `web/src/api/reading.ts:207-217`, `web/src/api/reading.ts:266-281`
- **무엇이 틀리는지**: `giveUp()`이 `gen`을 올리지 않고, `apply()`의 `if (this.s.phase === 'gaveUp') return` 가드(271줄)가 `status === 'pending'` 분기 안에만 있습니다.
- **드러나는 순서**:
  1. `upload` 완료 직전(또는 마이크로태스크 경계에서) `giveUp()`이 실행되어 `phase: 'gaveUp'`이 됩니다.
  2. 이미 돌아온 업로드 응답의 `readStatus`가 `'done'`이면 271줄을 통과해 `phase: 'done'`으로 덮어쓰고 `onSettled`를 호출합니다.
- **고치는 방향**: `apply()` 맨 앞(또는 `giveUp()`에서 `gen` 증가)에서 `this.s.phase === 'gaveUp'`을 차단합니다.

### 보통 — 서버 종료 시 HTTP 종료와 판독 대기가 10초 타임아웃을 공유해 진행 중 기록이 유실될 수 있음
- **위치**: `server/cmd/app/main.go:94-103`, `server/internal/api/photos.go:244-296`, `server/internal/api/dash.go:60-95`
- **무엇이 틀리는지**: `hs.Shutdown(ctx)`와 `srv.WaitReadings()`가 같은 10초 `ctx`를 공유합니다. 종료 대기가 끝나면 `defer st.Close()`가 실행되어 아직 돌던 `runReading`이나 `runDash`가 닫힌 DB에 쓰려다 실패합니다.
- **드러나는 순서**:
  1. `runReading`(최대 60초) 또는 `runDash`가 진행 중인 상태에서 `SIGTERM`을 보냅니다.
  2. HTTP 종료 후 남은 시간 안에 판독이 끝나지 않으면 프로세스가 DB를 닫아 판독 결과와 AI 호출 기록이 남지 않습니다.
- **고치는 방향**: `WaitReadings()`에 별도 종료 여유 시간을 두거나, 종료 신호 시 운행에 붙지 않은 `readJob`과 `runDash`를 즉시 취소해 빠르게 정리합니다.

### 낮음 — 영수증 판독 훅(`useReceiptReading.ts`)이 포기·해제 시 HTTP 요청을 중단하지 않음
- **위치**: `web/src/pages/more/useReceiptReading.ts:67-84`
- **무엇이 틀리는지**: 영수증은 요청과 분리되지 않은 상태인데도(09-api.md §11) 30초 포기(`gaveUp`)·`reset`·언마운트 시 `AbortController`로 요청을 끊지 않아 서버·LLM을 최대 65초까지 계속 점유합니다.
- **드러나는 순서**: 사내 LLM 지연 시 영수증을 찍고 30초가 지나 `gaveUp`으로 바뀌거나 화면을 나가도 서버의 `ExtractReceipt`가 끝날 때까지 슬롯을 놓지 않습니다.
- **고치는 방향**: `uploadReceipt`에 `AbortSignal`을 전달해 `gaveUp`·`reset`·언마운트 시 중단합니다.

### 낮음 — `runReading`의 `startDash` 중복 사진 판단이 업로드 시점 스냅샷을 사용함
- **위치**: `server/internal/api/photos.go:145`, `server/internal/api/photos.go:294-296`
- **무엇이 틀리는지**: `dup`은 `storePhoto` 시점에 한 번 계산해 두고 판독 종료 시 다시 확인하지 않습니다.
- **드러나는 순서**: 사진 업로드와 판독 완료 사이에 같은 해시 사진이 다른 운행에 먼저 저장되면 `dup == nil`로 남아 `startDash`가 한 번 호출됩니다.
- **고치는 방향**: `s.st.Do` 안에서 `wd.duplicateOf(ph.Hash, ph.ID)`를 다시 확인해 `dashOn`에 반영합니다.

### 낮음 — `runReading` DB 저장 실패 시 `wait=false` 즉시 완료 응답의 `odoAi`와 `readStatus`가 어긋남
- **위치**: `server/internal/api/photos.go:277-291`, `server/internal/api/photos.go:483-488`
- **무엇이 틀리는지**: `tx.PutPhoto`가 실패해도 `job.out = extractOf(ph, dup)`는 메모리의 `done` 값을 담고, `s.photoStatus(ph.ID)`는 DB의 `pending`을 반환할 수 있습니다.
- **드러나는 순서**: DB 쓰기 실패 직후 `wait=false`의 `<-job.done` 분기를 타면 `readStatus: "pending"`이면서 `odoAi`는 채워진 응답이 내려갑니다(드문 장애 상황, 추정).
- **고치는 방향**: `runReading`에서 `serr != nil`이면 `job.out`도 `failed` 상태로 기록하거나 `job`에 최종 `status`를 함께 보관합니다.

- 차 상태(`dash`) 호출이 `operational` 합계·실패율·지연시간·토큰·일치율에 섞이는지 여부(`server/internal/api/aicalls.go:475-488`)와 평가 호출 분리(`aicalls.go:489-499`)는 확인했고 문제 없음.

## 3. 화면과 서버의 계약 불일치

### 보통 — v2 신규 오류 코드 6종이 프론트엔드 오류 매핑에서 빠짐
- **위치**: `web/src/api/flow.ts:303-328`, `web/src/api/client.ts:58-80`, `web/src/pages/driver/shared.tsx:252-266`
- **무엇이 틀리는지**: 서버가 반환하는 `ROUTE_NO_ODO`(`trips.go:114,1133`, `organize.go:201,204,402`), `ROUTE_PERSONAL_ONLY`(`trips.go:152`), `TRIP_NOT_ENDED`(`organize.go:213`), `END_LOCKED`(`organize.go:216`), `NOT_CLOSED_BY_NEXT`(`organize.go:304`), `TRIP_NOT_OPEN`(`organize.go:517`)이 `v2ErrorMessage`·`ERROR_MESSAGE_ID`·`itemErrorText` 어디에도 없어 일반 실패 문구(`ERR-01`)로 표시됩니다. 또한 `v2.ts:319`는 `END_AFTER_NEXT_START`에서 `opts.nextStartAt`을 안 주면 `VAL-02`로 떨어집니다.
- **드러나는 순서**:
  1. 이미 보완된 운행에 `FillPage`에서 다시 보완 저장 → `409 NOT_CLOSED_BY_NEXT` → `ERR-01` 노출.
  2. 담당자가 운행을 닫은 직후 `TripNowPage`에서 돌아오는 날 변경 → `409 TRIP_NOT_OPEN` → `ERR-01` 노출.
  3. 정리 저장에서 `END_LOCKED`·`TRIP_NOT_ENDED`·`ROUTE_NO_ODO` 항목 오류 수신 → 카드에 `ERR-01` 노출.
  4. `PersonalPage`에서 실서버 `ROUTE_PERSONAL_ONLY`·`ROUTE_NO_ODO` 수신 → `ERR-01` 노출.
- **고치는 방향**: `v2ErrorMessage`와 `itemErrorText`에 6개 코드별 문구를 추가하고, `END_AFTER_NEXT_START`는 `err.message`를 폴백으로 씁니다.

### 보통 — `FIELD_LABEL` 누락 및 `BAD_REQUEST` 일괄 `FLD-01` 변환
- **위치**: `web/src/api/client.ts:84-144`, `web/src/pages/driver/shared.tsx:260-262`
- **무엇이 틀리는지**: `oneWayKm`, `fromLat`, `fromLng`, `toLat`, `toLng`(`personal_routes.go:66,68,70,159,169`), `route.from`·`route.to`·`route.oneWayKm`·`route.routeId`(`trips.go:164,201`), `tollCost`·`parkingCost`·`dailyAllowance`·`holidayPay`·`etcCost`(`trips.go:620`), `confirmedOnly`(`export.go:109`), `expected`·`expectedDisplay`·`eval`(`aicalls.go:56,66,632`)이 `FIELD_LABEL`에 없어 `"입력 내용을"`으로 표시됩니다. 또 `itemErrorText`는 모든 `BAD_REQUEST` + `field`를 입력 누락(`FLD-01`: "~를 입력해 주세요")으로 바꿉니다.
- **드러나는 순서**: `POST /api/trips/organize`에서 취소된 운행(`field: "status"`)이나 잘못된 카드 구분(`field: "fuels[0].card"`)이 실패하면 `"상태를 입력해 주세요."`처럼 원인에 맞지 않는 문구가 카드에 뜹니다.
- **고치는 방향**: 누락된 필드 이름을 `FIELD_LABEL`에 추가하고, 입력 누락이 아닌 `BAD_REQUEST`는 서버 문구 또는 별도 문구로 분기합니다.

### 보통 — `fxv2.ts` 엑셀 미리 보기·파일 생성이 실서버 `export.go`와 다름
- **위치**: `web/src/api/flowFixtures.ts:1535-1536`, `1619`, `1639`, `1657`, `1659-1666`, `1709`
- **무엇이 틀리는지**:
  - `1535줄`: `complete`가 `startOdo != null && endOdo != null`만 허용해 개인차량 정산서의 구간 거리(`route`) 운행까지 `excluded`로 뺍니다(서버 `export.go:255-257`은 포함).
  - `1709줄`: `totalKm`에서 음수 거리를 제외합니다(서버 `export.go:523-525`는 포함).
  - `1619줄`: 운행기록부 목적지 칸에 `stops`와 `(출퇴근)` 표기를 빼먹습니다(서버 `export.go:605-618`).
  - `1639줄`, `1657줄`: 검토용 목록 `days`를 24시간 올림이 아닌 달력 날짜 차이로 계산하고 `"1일"` 문자열로 표시합니다(서버 `rules.TripDays`는 숫자).
  - `1660-1663줄`: `endOdoSource`에 `route: '구간 거리'` 매핑이 없고 `도로 거리`·`편도·왕복` 칸이 항상 빈칸이며 `고쳤는지` 칸이 `odoAi`가 없어도 `'아니오'`를 출력합니다.
- **드러나는 순서**: 가짜 데이터 모드로 개인차량 정산서나 검토용 목록 미리 보기를 열면 구간 거리 운행이 빠져 건수·합계·시트·열 값이 실서버와 다르게 나옵니다.
- **고치는 방향**: `fxv2.ts`의 `complete`, `totalKm`, `logbookCells`, `reviewCells`를 `server/internal/api/export.go`와 같게 맞춥니다.

### 보통 — 내 기록 엑셀 받기(`exportMine.ts`, `ops.ts`) 및 `canExport`가 `startOdo`/`endOdo` 빈 운행을 거르지 않음
- **위치**: `web/src/pages/more/exportMine.ts:41`, `web/src/api/ops.ts:711`, `web/src/pages/more/MyRecordsPage.tsx:97,154`
- **무엇이 틀리는지**: 가짜 CSV 내보내기와 `canExport` 버튼 활성화 조건이 `status === 'completed'`만 봐서 `startOdo`/`endOdo`가 `null`인 일반 운행을 포함합니다.
- **드러나는 순서**: 도착 사진 판독 대기·실패로 `endOdo: null`인 운행만 있는 달에 내 기록을 열면, 가짜 모드에서는 CSV에 행이 들어가지만 실서버에서는 `기록부 받기` 버튼이 켜진 채 0행 엑셀(`excluded: 1`)이 내려옵니다.
- **고치는 방향**: `server/internal/api/export.go:251-259`(`companyReady`)와 같은 조건으로 가짜 CSV 필터와 `canExport`를 맞춥니다.

### 낮음 — 관리자 상세(`TripDetailV2Page.tsx`)가 "끝났지만 도착값이 빈 운행"을 `/close` 대신 `PATCH`로 저장함
- **위치**: `web/src/pages/admin/TripDetailPage.tsx:242,320-334`
- **무엇이 틀리는지**: `09-api.md:318`과 서버 `adminCloseTrip`(`organize.go:404`)은 `endedAt != null && endOdo == null` 운행도 `/close` 대상으로 정의하지만, 화면은 `status === 'in_use'`만 닫기 폼으로 분기합니다.
- **드러나는 순서**: 도착 사진 판독 실패로 `status: 'completed', endOdo: null`인 운행을 관리자 상세에서 채워 저장하면 `PATCH /api/admin/trips/{id}`로 저장되어 `closedBy`, 사유, `CLOSED_BY_ADMIN`, `TRIP_CHANGED` 충돌 검사가 모두 빠집니다(`startOdo`도 비어 있으면 `trips.go:1112` 때문에 저장 불가).
- **고치는 방향**: `status === 'in_use' || (endedAt != null && endOdo == null)`일 때 `/close` 흐름을 쓰도록 바꿉니다.

### 낮음 — `fxv2.ts`의 AI 품질 집계·구간 거리 보호·설정 오류 형식 불일치 및 `ops.ts` 통계 차이
- **위치**: `web/src/api/flowFixtures.ts:518-535,964-986,1029-1072,1156-1202,1219-1237,1306,1397-1453,1794-1799`, `web/src/api/ops.ts:261,284,304-312`
- **무엇이 틀리는지**:
  - `fxv2.ts`의 `viewCall`·`getAiQuality`가 `kind === 'dash'`를 `operational`에서 분리하지 않습니다(`09-api.md:756`에 미반영 명시).
  - `fxv2.ts`의 `organizeOne`·`adminPatchTrip`·`adminCloseTrip`에 `ROUTE_NO_ODO` 검사가 없고 `rejudgeNext`도 구간 거리 운행 `TIME_OVERLAP` 재판정을 빼먹습니다.
  - `fxv2.ts`는 `longTripKm` 범위 오류 시 `field: "longTripDailyKm"`과 쉼표 없는 `100~2000`을 반환합니다(서버 `vehicles.go:305-318,348-359`는 `field: "longTripKm"`, `100~2,000`).
  - `fxv2.ts:1794,1799`의 `RT02`는 주석과 달리 `oneWayKm: 21, roadKm: 22`라 `farFromRoad`가 `false`입니다(`|21-22| <= 22*0.2+2`).
  - `ops.ts`의 `computeStats`는 누적거리가 빈 일반 운행을 거르지 않고 며칠짜리 평일 가동일과 `fuels` 목록을 집계하지 않습니다.
- **드러나는 순서**: 가짜 데이터 모드에서 위 기능(AI 품질, 구간 거리 수정 시도, 설정 검증, `RT02` `ROUTE_FAR` 시연, 다건 주유/다일 통계)을 누르면 실서버와 다른 결과가 나옵니다.
- **고치는 방향**: 각 분기를 실서버(`aicalls.go`, `organize.go`, `vehicles.go`, `stats.go`)와 맞춥니다.

### 낮음 — 서버 음수 누적거리 오류 `field` 부정확 및 `TripClosure` 빈 문자열 노출
- **위치**: `server/internal/api/organize.go:197-199`, `384-386`, `server/internal/api/trips.go:1115-1117`, `server/internal/domain/domain.go:348-354`
- **무엇이 틀리는지**: `organizeOne`과 `patchTrip`은 `endOdo < 0`일 때도 `field: "startOdo"`를, `adminCloseTrip`은 `startOdo < 0`일 때도 `field: "endOdo"`를 반환합니다. `TripClosure.Reason`·`TripID`는 `omitempty`가 없어 항상 `""`로 내려갑니다(현재 화면은 truthy 체크라 동작 이상 없음).
- **드러나는 순서**: `endOdo: -1`로 `PATCH /api/admin/trips/{id}` 또는 `POST /api/trips/organize`를 보내면 응답 `field`가 `"startOdo"`로 돌아옵니다.
- **고치는 방향**: `startOdo`와 `endOdo` 음수 검사를 분리해 정확한 `field`를 돌려줍니다.

## 4. 엑셀 (`server/internal/excel`, `server/internal/api/export.go`)

### 낮음 — 검토용 목록 `주유량(ℓ)` 합계가 `목록`과 `차량별`에서 0.01ℓ 어긋날 수 있음
- **위치**: `server/internal/excel/review.go:437-439`, `server/internal/excel/review.go:701-703`, `server/internal/excel/review.go:762`
- **무엇이 틀리는지**: `목록` 시트(`fuelOf`)는 운행마다 소수 둘째 자리로 반올림한 뒤 `SUBTOTAL`로 더하지만, `차량별` 시트(`vehicleSums`)는 원값을 모두 더한 뒤 차량별로 한 번만 반올림합니다.
- **드러나는 순서**: 같은 차량의 두 운행에 `10.114ℓ`씩 주유하면 `목록` 합계는 `20.22`(`10.11 + 10.11`), `차량별` 합계는 `20.23`(`20.228` 반올림)이 됩니다.
- **고치는 방향**: `vehicleSums`에서도 운행 단위로 반올림한 주유량을 누적합니다.

### 낮음 — `to` 날짜 끝이 `23:59:59.000`이라 소수점 초 운행이 빠짐
- **위치**: `server/internal/api/views.go:331` (호출: `server/internal/api/export.go:87,184`)
- **무엇이 틀리는지**: `parseDayOrTime(toS, true)`가 `23:59:59` 정각을 반환해, 같은 초의 밀리초 이후 시각이 `at.After(q.To)`로 잘립니다(일반 API 저장은 `FormatTime`으로 초 단위라 임포트·외부 데이터에서 발생 가능, 추정).
- **드러나는 순서**: `2026-12-19T23:59:59.500+09:00` 출발 운행이 있을 때 `to=2026-12-19`로 내보내면 목록에서 누락됩니다.
- **고치는 방향**: `d.Add(24*time.Hour - time.Nanosecond)` 또는 `nextDay` 미만 비교로 바꿉니다.

### 낮음 — `사람별` 부서가 차량번호 순 첫 운행 부서로 고정됨
- **위치**: `server/internal/excel/review.go:796-805`
- **무엇이 틀리는지**: `trips`가 `PlateNo`→`StartedAt` 순으로 정렬된 상태에서 `idx[key]`를 처음 만든 운행의 `Department`만 씁니다.
- **드러나는 순서**: 같은 달에 부서를 이동한 직원이 부서 A(차량 `12가`)와 부서 B(차량 `34나`) 운행을 모두 남기면, 최신 부서 B가 아니라 부서 A가 표시됩니다.
- **고치는 방향**: `StartedAt`이 가장 늦은 운행의 부서(빈 값 제외)로 갱신합니다.

### 낮음 — `운행기록부`에서 빈 주유 항목이 여러 건이면 행 높이가 불필요하게 커짐
- **위치**: `server/internal/excel/logbook.go:169-179`
- **무엇이 틀리는지**: K·L 칸이 비어 쓰지 않더라도 `len(fuelLines)`를 높이 계산에 그대로 넣습니다.
- **드러나는 순서**: `fuels`에 `{liters: null, amount: null, card: ""}`가 2건 이상 들어가면 빈 칸인데도 행 높이가 2배 이상 커지고 J·K·L에 `wrapCell`이 걸립니다.
- **고치는 방향**: K·L 칸에 실제로 내용이 있을 때만 `len(fuelLines)-1`을 반영합니다.

### 낮음 — `사람별` `개인차량 경비 합계` 빈칸/0 표기와 `template.go` 31자 시트명 한도 초과
- **위치**: `server/internal/excel/review.go:857-862`, `server/internal/excel/template.go:208-215`
- **무엇이 틀리는지**: `목록` AU칸은 거리 없음·비용 0이면 빈칸인데 `사람별` H칸은 `p.pers > 0`이면 `0`을 씁니다. `sheetNames`는 28자로 자른 뒤 `(10)`을 붙여 10개 이상 중복 시 32자가 됩니다(엑셀 제한 31자).
- **드러나는 순서**: 비용 없는 개인차량 운행만 있는 사원은 시트 간 빈칸/0 표기가 다르고, 앞 28자가 같은 차량·사원이 10건 이상이면 엑셀 시트명 제한을 넘습니다.
- **고치는 방향**: `hasExpense`로 빈칸을 맞추고, `sheetNames`에서 접미사 길이를 빼고 자릅니다.

### 낮음 — 검토용 목록 `조건` 시트 인쇄 설정 누락 및 `export.go` 사소한 경계값
- **위치**: `server/internal/excel/review.go:926-980`, `server/internal/api/export.go:111-112`, `350-352`, `523`
- **무엇이 틀리는지**: `조건` 시트에 가로 인쇄·1쪽 폭 맞춤이 없습니다(`09-api.md` §14.5). `employeeId=E01&employeeIds=,`처럼 빈 쉼표만 오면 `eq.Self`가 `false`가 됩니다. `reviewTrip`은 `AiStart != nil`이고 `StartOdo == nil`일 때도 `Edited`를 `"아니오"`로 씁니다. `preview().TotalKm`은 `t.DistanceKm == nil`인 레거시 데이터에서 `EndOdo - StartOdo`를 폴백 계산하지 않습니다.
- **드러나는 순서**: 위 조건의 쿼리나 레거시 운행으로 검토용 목록/미리 보기를 호출하면 인쇄 방향·파일명·`고쳤는지`·`totalKm`이 어긋납니다.
- **고치는 방향**: `writeScope`에 인쇄 설정을 넣고 `Self`는 파싱된 슬라이스 기준으로, `Edited`는 비교할 최종값이 있을 때만 채웁니다.

- 검토용 목록 48칸(A~AV) 순서, `SUBTOTAL(109,...)` 합계 줄, 틀 고정(`XSplit:7, YSplit:2`), 자동 필터, 며칠짜리 운행의 한 줄 출력, 구간 거리 운행의 정산서 포함·운행기록부 제외·AN(편도·왕복) 표기는 확인했고 문제 없음.

## 5. 판정 규칙 (`server/internal/rules/rules.go`, `web/src/api/rules.ts`)

### 보통 — `CLOSE_FAILED`가 수정 후에도 옛날 `CloseBlock` 스냅샷 문구를 유지함
- **위치**: `server/internal/rules/rules.go:232-241`, `server/internal/rules/rules.go:667-676`
- **무엇이 틀리는지**: `closeBlocker`가 `CloseBlock.TripID`가 살아 있는지만 보고 현재 `b.StartOdo`/`b.StartedAt`이나 `t.StartOdo`/`t.StartedAt`과 다시 비교하지 않습니다. 문구도 저장 당시 `cb.StartOdo`, `cb.StartedAt`을 그대로 씁니다.
- **드러나는 순서**:
  1. 운행 `A`(`StartOdo: 25000`, `12/18 09:00`)가 열려 있습니다.
  2. 운행 `B`(`StartOdo: 24900`, `12/18 14:00`)가 출발해 `A.CloseBlock`에 `start_smaller`, `24900`이 남습니다.
  3. 담당자가 `B.StartOdo`를 `25200`으로 고칩니다(또는 `A.StartOdo`를 `24800`으로 고칩니다).
  4. `rejudgeNext`가 `A`를 재판정해도 `A`에는 여전히 `24,900km` 기준 `CLOSE_FAILED`가 남습니다.
- **고치는 방향**: `closeBlocker`에서 현재 `b`와 `t`의 값을 다시 대조해 해소됐으면 `CLOSE_FAILED`를 빼고, 남아 있으면 현재 값을 문구에 씁니다.

### 보통 — `StartOdo`·`EndOdo`가 모두 빈 중간 운행 때문에 구간 역전이 누락됨
- **위치**: `server/internal/rules/rules.go:540-552`, `server/internal/rules/rules.go:846-859`
- **무엇이 틀리는지**: `nextTrip`이 `StartOdo == nil`인 운행을 건너뛰지 않습니다.
- **드러나는 순서**:
  1. `T1`: `09:00~10:00`, `25100 → 25200`.
  2. `T2`: `11:00~12:00`, OCR 실패로 `StartOdo: nil`, `EndOdo: nil`.
  3. `T3`: `13:00~14:00`, `StartOdo: 25150`.
  4. `T1`은 `nextTrip`이 `T2`(`StartOdo == nil`)에서 멈춰 `ODO_ORDER`가 없고, `T3`은 `PreviousTrip`이 `T2`(`EndOdo == nil`)라 `ODO_BACKWARD`가 없어 50km 역전을 놓칩니다.
- **고치는 방향**: `nextTrip`과 연속성 비교(`PreviousTrip`)에서 누적거리가 비어 있는 운행을 건너뛰고 값이 있는 인접 운행과 비교합니다.

### 낮음 — `TIME_REVERSED`일 때 잘못된 `LONG_TRIP`("1분 미만 동안")이 함께 붙음
- **위치**: `server/internal/rules/rules.go:630-631`, `798-800` (`web/src/api/rules.ts:599-600`도 동일)
- **무엇이 틀리는지**: `end.Sub(start) < MinSpeedCheckDuration` 조건이 음수 기간(`end <= start`)에도 참이 되어 `duration()`이 `"1분 미만"`을 반환합니다.
- **드러나는 순서**: `startedAt: 10:00`, `endedAt: 09:00`, `startOdo: 1000`, `endOdo: 1350`인 운행에 `TIME_REVERSED`와 함께 `"1분 미만 동안 350km를 운행한 기록입니다."`가 붙습니다.
- **고치는 방향**: 630줄 조건에 `end.After(start)`를 추가합니다.

### 낮음 — 사진 OCR 실패 후 `next_start`/`admin`으로 닫힌 운행에 `MANUAL_ODO`가 중복 표시됨
- **위치**: `server/internal/rules/rules.go:598-605`
- **무엇이 틀리는지**: `09-api.md` §8.2는 다음 출발값·담당자 종료 시 `MANUAL_ODO`를 붙이지 않도록 정했으나, `sd.hasPhoto && (sd.ai == nil || sd.ai.Value == nil)` 분기(598줄)가 `endSrc`를 확인하지 않습니다.
- **드러나는 순서**: 도착 사진 판독 실패로 `EndOdo: nil`, `EndPhotoHash != nil`인 운행을 `next_start`나 `admin`으로 닫으면 `CLOSED_BY_NEXT`/`CLOSED_BY_ADMIN`과 `MANUAL_ODO`가 함께 붙습니다.
- **고치는 방향**: 598줄 조건에서 `sd.name == "end" && (endSrc == domain.SourceNextStart || endSrc == domain.SourceAdmin)`을 제외합니다.

### 낮음 — `EndOdo == nil`인 도착 운행이 `TIME_OVERLAP`에서 제외됨
- **위치**: `server/internal/rules/rules.go:476-480`, `server/internal/rules/rules.go:749-758`
- **무엇이 틀리는지**: 같은 차 `TIME_OVERLAP`과 `overlapsCompleted`가 `EndedAt != nil`뿐 아니라 `EndOdo != nil`까지 요구합니다.
- **드러나는 순서**: 도착 사진 판독 실패로 `EndedAt: 11:00, EndOdo: nil`인 운행 `T1(09:00~11:00)`과 같은 차 `T2(10:00~12:00, 25000→25050)`가 겹쳐도 두 운행 모두 `TIME_OVERLAP`이 붙지 않습니다.
- **고치는 방향**: `TIME_OVERLAP`과 `overlapsCompleted`는 `EndedAt != nil`만 검사하고, `DUPLICATE_TRIP`에만 `EndOdo != nil` 조건을 둡니다.

### 낮음 — `StartOdo`와 `EndOdo`가 모두 비면 `ODO_MISSING` 문구가 출발만 표시함
- **위치**: `server/internal/rules/rules.go:701-705`
- **무엇이 틀리는지**: `if ... else if ...` 구조라 출발·도착이 모두 비었을 때 `"출발 누적 주행거리가 비어 있습니다."`만 출력됩니다.
- **드러나는 순서**: 출발·도착 사진 판독이 모두 실패하고 판독 대기가 아닌 끝난 운행을 조회하면 도착값 누락이 이유 문구에 보이지 않습니다.
- **고치는 방향**: 둘 다 빈 경우 `"출발·도착 누적 주행거리가 비어 있습니다."`로 합쳐 표시합니다.

### 낮음 — `web/src/api/rules.ts`의 `route` 운행 제외 누락 및 `ROUTE_FAR` 순서 차이
- **위치**: `web/src/api/rules.ts:46-53`, `330`, `344`, `495`, `557-618`
- **무엇이 틀리는지**: `openTooLong`(330, 344줄)과 `same`(495줄)에서 `isRouteTrip`을 제외하지 않아 개인차량 구간 거리 운행이 열린 운행에 `OPEN_TOO_LONG`을 붙이거나 `gapHolders`에서 예약자를 누락시킬 수 있습니다. `CHECK_ORDER`의 `ROUTE_FAR` 위치(50줄)도 서버(`rules.go:59`, 맨 끝)와 다르고, `sides`·`LONG_TRIP`·`EXIF_*`에 `!route` 가드가 빠져 있습니다.
- **드러나는 순서**: 가짜 데이터 모드에서 개인차량에 열린 누적거리 운행이 있는 상태로 구간 거리 운행을 추가하면 서버와 달리 `OPEN_TOO_LONG`이 붙습니다.
- **고치는 방향**: `web/src/api/rules.ts`에 `isRouteTrip` 제외 조건과 `!route` 가드를 서버와 같게 맞추고 `ROUTE_FAR`를 맨 끝으로 옮깁니다.
