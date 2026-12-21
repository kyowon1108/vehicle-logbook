# 법인차량 운행일지 코드 버그·보안·구조 분석 보고서

- **분석 대상**: `server/` (`cmd/app`, `internal/domain·rules·ai·api·store·seed·exif·imgutil·excel·erp·fleet`), `web/src/` (React 18 + Vite + TypeScript)
- **기준 문서**: `docs/archive/hackathon/planning/api-contract.md`, `docs/archive/hackathon/planning/decided-rules.md`, `docs/archive/hackathon/planning/fleet-rules.md`, `docs/ui-conventions.md`
- **건수 요약**: 총 **29건** (`Critical` 7건, `High` 11건, `Medium` 8건, `Low` 3건 / 별도 `이미 진행 중` 7건 제외)

## 요약 표

| 심각도 | 항목 | 파일 |
| --- | --- | --- |
| Critical | `[B-01]` ERP 사원 조회 시 SQLite 미반영 및 부팅 비동기 경쟁으로 `400 사원 없음` 실패 | `server/internal/api/erp.go` 외 |
| Critical | `[B-02]` ERP 연결 시 새 예약 기본 사원(`E01`) 불일치 및 `draft.employee` 잔류로 예약 미노출 | `web/src/pages/reserve/ReserveNewPage.tsx` 외 |
| Critical | `[B-03]` `ODO_GAP` 예약자 추적이 정상 운행자까지 오지목 및 프론트 숫자 강조 오류 | `server/internal/rules/rules.go` 외 |
| Critical | `[B-04]` 엑셀 내보내기(`GET /api/trips/export`)에 미완료(`in_use`) 운행 포함 | `server/internal/api/export.go` |
| Critical | `[B-05]` 1분·1초 내 출발→도착 시 초 절삭으로 `TIME_REVERSED` 및 원샷 시각 생략 실패 | `web/src/components/TimeEdit.tsx` 외 |
| Critical | `[B-06]` AI 실패 시 `200 OK`+`extractError` 응답 불일치로 `CAP-12` 오표시·일괄 업로드 오류 누락 | `server/internal/api/photos.go` 외 |
| Critical | `[S-01]` 이미지 디컴프레션 폭탄(Pixel Flood) OOM 및 무인증 `/api/admin/import` 큐 독점 DoS | `server/internal/imgutil/imgutil.go` 외 |
| High | `[B-07]` 시드 픽스처의 빈 문자열(`""`) 사진 해시 미정규화로 `T10`·`T11` 판정 왜곡 | `server/internal/seed/fixtures/trips.json` 외 |
| High | `[B-08]` 직전 운행이 미완료(`in_use`)일 때 다음 운행의 `ODO_GAP`·`ODO_BACKWARD` 스킵 | `server/internal/rules/rules.go` |
| High | `[B-09]` 운영 통계(`GET /api/stats`) 총비용에서 일비·휴일수당·기타비용 누락 | `server/internal/api/stats.go` |
| High | `[B-10]` `POST /api/photos` 폴백 업로드 시 EXIF·`takenAt` 유실로 `EXIF_MISSING` 오탐 | `server/internal/api/fleet.go` |
| High | `[B-11]` 19:00 이후 출발 즉시 `OPEN_TOO_LONG` 오판 및 홈 화면 `"어제 출발"` 오표시 | `server/internal/rules/rules.go` 외 |
| High | `[B-12]` 관리자 화면 ERP 비활성 차량 누락(`[기록]` 무반응), 차종 `'K5'` 덮어쓰기, `lastOdo` 무시 | `web/src/pages/admin/MaintenancePage.tsx` 외 |
| High | `[B-13]` 미완료·취소 운행 상세의 단건 `확인 처리` 활성(409), 영문 `field` 노출, `endOdo` 공란 400 | `web/src/pages/admin/TripDetailPage.tsx` 외 |
| High | `[B-14]` 운행 취소·출발의 예약 소유자 검증 허점, 예약 변경 2차 충돌 누락·시간 절삭·프로젝트명 유실 | `server/internal/api/trips.go` 외 |
| High | `[B-15]` 사내 LLM 슬롯 대기 타임아웃 미포함, 프론트 요청 미취소 및 `idemStore` 레이스·데드락 | `server/internal/ai/providers.go` 외 |
| High | `[S-02]` 무인증 `/api/health`·설정·500 응답·로그를 통한 ERP 터널 및 내부 오류 문자열 노출 | `server/internal/erp/erp.go` 외 |
| High | `[A-01]` 프론트 가짜 데이터(`USE_FIXTURES`) 분기와 실제 서버 API 분기 괴리 9곳 | `web/src/api/ops.ts` 외 |
| Medium | `[B-16]` `ODO_ORDER` 등급 불일치, `-1km` 비대칭, `rejudgeNext` 범위 한계, 취소 운행 집계 잔류 | `server/internal/rules/rules.go` 외 |
| Medium | `[B-17]` 정기검사 차령 4년 경계·수동 만료일 무시·과태료 2배 차이 및 전기차 에어클리너 오알림 | `server/internal/fleet/fleet.go` 외 |
| Medium | `[B-18]` 법인차 엑셀 27건 초과 시트 미분할(인쇄 잘림), 음수 거리 차감, 빈 계정과목, XML 속성 중복 | `server/internal/excel/logbook.go` 외 |
| Medium | `[B-19]` 로컬 타임존 의존, 태블릿(640~1023px) `/reserve` 메뉴 공백, 다일 예약 잘림, 응답 역전 | `web/src/format.ts` 외 |
| Medium | `[B-20]` `PERSONAL_NOT_OWNER` 비표준 코드, 공백 입력·정비중 차량 예약 허용, 날짜 슬라이싱 | `server/internal/api/trips.go` 외 |
| Medium | `[S-03]` 에이전트 상태 파일(`.omc/`) 잔류, `/uploads/` 노출·`nosniff` 누락, 영수증 업로드 미검증 | `web/src/.omc/` 외 |
| Medium | `[A-02]` 단일 파일 책임 과중(`loadWorld` 전체 역직렬화 등) 및 관리자 ID(`E06`) 하드코딩 | `server/internal/api/trips.go` 외 |
| Medium | `[A-03]` 백엔드·프론트 전반의 중복 코드(`fleet.won` 음수 버그, HTTP·포맷터·모달 다중 구현) | `server/internal/fleet/fleet.go` 외 |
| Low | `[S-04]` 가짜 데이터 CSV 수식 인젝션 이스케이프 누락 및 EXIF 32비트 오프셋 캐스팅 | `web/src/api/client.ts` 외 |
| Low | `[A-04]` 죽은 코드 및 미사용 파일·라우트·심볼(`TripPage.tsx`, 빈 `internal/geo` 등) | `web/src/pages/driver/TripPage.tsx` 외 |
| Low | `[A-05]` 리팩터링 후 남은 미사용 CSS 선택자(약 350줄) | `web/src/styles/reserve.css` 외 |

---

## 이미 진행 중인 항목 (중복 제외)

- 운행 중 기록 일괄 확인: 이미 진행 중
- 30분 미만 장거리: 이미 진행 중
- 분석 실패 시 사진 누락: 이미 진행 중
- SUV·화물 차량 추가: 이미 진행 중
- 관리자 창 입력 포커스: 이미 진행 중
- 정비 기록 누적거리 빈 값이 0km로 계산: 이미 진행 중
- 통계 이번 달 가동률: 이미 진행 중

---

## 1. 시연(16:00)에 터질 수 있는 버그

### `[B-01]` [Critical] ERP 사원 조회(`GET /api/employees`)의 SQLite 미반영 및 비동기 부팅 경쟁으로 인한 `400 사원 없음`

- **파일**: `server/internal/api/erp.go:51-75, 168-209`, `server/cmd/app/main.go:68`, `server/internal/api/trips.go:101-104`, `server/internal/api/reservations.go:222-225`, `server/internal/api/fleet.go:54-60`
- **문제**: `main.go:68`이 `go srv.RunERPSync(syncCtx)`를 비동기 고루틴(10분 주기)으로 띄우므로, 부팅 직후 요청이 먼저 들어오거나 첫 동기화가 일시 타임아웃(5초)된 직후 ERP 터널이 복구되면 SQLite `employees` 테이블에는 시드 사원(`E01`~`E06`)만 존재한다. 이때 `GET /api/employees`(`erp.go:175`)는 `s.erp.Employees()`에서 ERP 사원(`D{DeptSeq}-...`)을 직접 가져와 메모리에만 10분간 캐시하고 SQLite에 `PutEmployee`로 저장하지 않는다(`listProjects`가 `erp.go:248`에서 `PutProject`를 수행하는 것과 대조). 반면 출발(`trips.go:101`), 예약(`reservations.go:222`), 개인차 등록(`fleet.go:54`)은 SQLite `tx.Employee()`만 조회하므로 다음 10분 주기가 돌기 전까지 모든 저장 요청이 `400 BAD_REQUEST ("사원 D... 없음")`으로 실패한다. 반대로 ERP와 파일 캐시가 모두 실패해 오프라인 폴백(`erp.go:192`)으로 내려갈 때는 이미 DB에 저장된 `D...` 사원을 강제로 숨겨 진행 중인 운행을 찾을 수 없게 된다.
- **재현 방법**: ERP 연결이 끊긴 상태에서 서버를 기동한 뒤 ERP 연결을 복구하고, `GET /api/employees`가 반환한 `D...` 사원 ID로 `POST /api/trips/start` 또는 `POST /api/reservations`를 호출하면 즉시 `400` 오류가 반환된다.
- **고치는 방향**: `listEmployees`에서 `s.erp.Employees()` 조회 성공 시 SQLite에 없는 사원을 즉시 `tx.PutEmployee`로 반영(upsert)하고, 서버 기동 시 첫 `SyncERP` 1회는 포트 리슨 전 동기 실행하거나 실패 시 짧은 백오프로 재시도한다.

### `[B-02]` [Critical] ERP 연결 시 새 예약 화면 기본 사원(`E01`) 불일치 및 미진행 `draft.employee` 잔류로 인한 예약 미노출

- **파일**: `web/src/pages/reserve/reserveHelpers.tsx:33-35`, `web/src/pages/reserve/ReserveNewPage.tsx:86, 280, 295, 584-611`, `web/src/pages/reserve/ReserveListPage.tsx:51, 100`, `web/src/pages/HomePage.tsx:17`, `web/src/pages/driver/SelectPage.tsx:108-115`, `web/src/api/draft.ts:55-60, 110-118`
- **문제**:
  1. 기기에 기억된 사원이 없을 때 `currentEmployee()`는 첫 번째 시드 사원(`E01`)을 반환하지만, ERP 연결 모드에서 `ReserveNewPage`의 `employeeOptions`에는 `D...` 사원만 들어온다. 3단계 `<select value={employee.id}>`(`ReserveNewPage.tsx:590-593`)에 `"E01"`과 일치하는 `<option>`이 없으면 브라우저는 목록 첫 번째 ERP 사원을 화면에 표시하지만 React 상태 `employee`는 `E01`로 남는다. 첫 번째 항목은 이미 선택된 상태라 다시 골라도 `onChange`가 발화하지 않으므로 `예약하기` 클릭 시 화면에 보이는 사원이 아닌 시드 사원 `E01` 명의로 예약이 저장된다.
  2. `/driver`(`SelectPage.tsx:108`)에서 `이 차로 출발`을 눌러 `beginDraft`가 실행된 뒤 출발 저장 전 뒤로 돌아오면 미진행 `draft.employee`가 `localStorage`에 남는다. 이후 `/reserve/new`(`ReserveNewPage.tsx:295`)나 `/my`에서 사원을 바꿔 `rememberEmployee`로 `LAST_EMPLOYEE`를 갱신해도, `currentEmployee()`와 `HomePage.tsx:17`이 `loadDraft().employee`를 `lastEmployee()`보다 먼저 읽어 이전 사원으로 회귀하고 방금 만든 예약이 `/reserve` 목록에서 보이지 않는다.
- **재현 방법**:
  1. `localStorage`가 비어 있는 브라우저에서 ERP가 연결된 서버의 `/reserve/new` 3단계로 이동해 사용자 드롭다운을 건드리지 않고(또는 첫 번째 사원을 그대로 두고) `예약하기`를 누르면 `employeeId: "E01"`로 전송된다.
  2. `/driver`에서 사원 A와 차량을 골라 `/driver/start`까지 갔다가 뒤로 나온 뒤, `/reserve/new`에서 사원 B로 예약을 저장하면 `/reserve` 목록이 사원 A 기준으로 필터링되어 방금 만든 사원 B의 예약이 나타나지 않는다.
- **고치는 방향**: `ReserveNewPage`에서 `employeeOptions` 로드 완료 시 현재 `employee.id`가 목록에 없으면 첫 유효 옵션(또는 빈 선택 상태)으로 동기화하고, `currentEmployee()`와 `HomePage`는 `isInProgress(draft)`가 참일 때만 `draft.employee`를 우선하도록 수정한다(또는 `rememberEmployee` 시 미진행 `draft.employee`를 함께 갱신·초기화한다).

### `[B-03]` [Critical] `ODO_GAP` 예약자 추적(`gapHolders`)이 정상 운행 예약자까지 공백 귀속자로 오지목하고 프론트 강조 표시가 어긋남

- **파일**: `server/internal/rules/rules.go:295-297, 539-561`, `server/internal/api/trips.go:293-324`, `server/internal/api/reservations.go:233-238`, `web/src/pages/admin/TripDetailPage.tsx:111-141`, `web/src/pages/admin/AdminLayout.tsx:298-314`
- **문제**:
  1. `gapHolders`(`rules.go:539`)가 취소 예약만 제외할 뿐 이미 운행이 기록된 예약(`r.TripID != nil`)이나 직전 운행(`prev.ReservationID`), 이번 운행(`t.ReservationID`)을 제외하지 않는다. 또한 `startTrip`(`trips.go:317-324`)에서 판정(`saveNew`)이 예약 연결(`setReservation`)보다 먼저 실행되어 이번 운행의 예약도 `TripID == nil` 상태로 검사된다. 앞사람이 예약 종료 시각보다 일찍 반납했거나 뒷사람이 예약 시작 시각 이후에 출발하면 정직하게 기록한 앞·뒤 운전자까지 `"그 시간 예약자"`로 지목된다.
  2. `reservations.go:233-238`에서 예약 생성 시 `Department`를 저장하지 않아 `ui-conventions.md` `GAP-01`(`{이름} · {부서}`)의 부서명이 빠진다.
  3. 프론트 `TripDetailPage.tsx:119`는 서버(`startedAt` 기준, 취소 제외)와 달리 `endedAt` 기준(취소 미제외)으로 직전 운행을 다시 계산해 상세 화면의 직전 운행 카드와 판정 문구가 어긋날 수 있고, `AdminLayout.tsx:299-302`의 `renderHighlightedReason`은 `ODO_GAP` 문장의 마지막 숫자 매치를 굵게 칠하도록 짜여 있어 예약 시간대 `(11:50~12:50)`이 붙으면 공백 거리(`43km`) 대신 예약 종료 시각(`12:50`)이 강조된다.
- **재현 방법**: 시드 데이터 `V01` 기준 직전 운행 `T02`는 `12/18 15:15`에 종료(`25,143km`)되었고 연결된 예약 `R03`(`tripId: "T02"`)의 종료 예정 시각은 `15:30`이다. 시연 시각인 `12/19 16:05`에 `R06`(`16:00~18:00`) 예약자인 `E03`이 `V01`로 `25,200km` 출발을 저장하면, 미기록 예약(`R05`)뿐 아니라 정상 반납한 `R03` 예약자와 지금 출발한 `R06` 예약자 본인까지 모두 `"그 시간 예약자"`로 표시된다.
- **고치는 방향**: `startTrip`·`createTrip`에서 `t.ReservationID`를 먼저 확정한 뒤 판정을 수행하고, `gapHolders`에서 `r.TripID != nil`이거나 `prev.ReservationID`·`t.ReservationID`와 일치하는 예약을 제외한다. 예약 저장 시 사원 부서를 함께 기록하고, `AdminLayout` 강조 정규식은 첫 번째 `km` 수치를 매칭하도록 고친다.

### `[B-04]` [Critical] 엑셀 내보내기(`GET /api/trips/export`)에 미완료 운행(`in_use`, `EndOdo == nil`)이 그대로 출력됨

- **파일**: `server/internal/api/export.go:80-98` (대조: `server/internal/api/stats.go:188`, `web/src/pages/admin/TripListPage.tsx:232`, `web/src/api/client.ts:800`, `web/src/api/ops.ts:693`)
- **문제**: 서버 통계(`stats.go:188`)와 프론트 가짜 데이터 내보내기(`client.ts:800`, `ops.ts:693`)는 완료된 운행(`completed`)만 내보내지만, 실서버 `export.go:81`은 `tr.Cancelled()`만 걸러내고 `tr.Open()`(`EndOdo == nil`)을 제외하지 않는다. 관리자 내보내기 모달의 기본값은 `confirmedOnly = false`이므로, 출발만 하고 아직 도착하지 않은 운행이 법인차 운행기록부에는 도착 시각·주행 후 누적거리·주행거리가 빈 행으로, 개인차 정산서에는 주행거리 빈칸·유류비 `0원` 행으로 출력된다.
- **재현 방법**: 초기 시드 상태에서 그대로 `GET /api/trips/export?form=logbook`을 내려받으면 미종료 운행 `T11`(`V03`) 시트가 생성되어 미완성 행이 찍힌다. 개인차 출발 저장 직후 도착 전에 `GET /api/trips/export?form=personal`을 호출해도 `0원` 행이 정산서에 포함된다.
- **고치는 방향**: `export.go:81` 필터에 `tr.Open()`(또는 `tr.EndOdo == nil`) 제외 조건을 추가한다.

### `[B-05]` [Critical] 1분·1초 내 빠른 출발→도착 시 초 절삭으로 인한 `TIME_REVERSED`(`VAL-02`) 및 `POST /api/trips` 시각 생략 시 100% 실패

- **파일**: `web/src/components/TimeEdit.tsx:35-40`, `web/src/pages/driver/StartPage.tsx:196`, `web/src/pages/driver/EndPage.tsx:212-214, 264`, `server/internal/api/trips.go:133, 244-247, 397-414`
- **문제**:
  1. 출발 저장 시 `toKstIso()`가 초 단위까지 포함해 전송(예: `16:05:42+09:00`)하는 반면, 도착 화면에서 `TimeEdit`(`input[type="datetime-local"]`, 분 단위까지만 유지)의 `[수정]`을 열면 `fromInput`이 초를 `:00`(`16:05:00+09:00`)으로 절삭한다. 시연 중 1분 안에 출발과 도착을 이어서 진행하고 도착 시각 보정을 열면 도착 시각이 출발 시각보다 최대 59초 앞선 값이 되어 `EndPage.tsx:213`(`VAL-02`)과 서버 `TIME_REVERSED`에 걸려 저장이 차단된다.
  2. 사용자가 시각을 고치지 않았을 때도 프론트가 항상 기기 시계 `toKstIso()`를 보내므로 출발·도착을 서로 다른 기기에서 누를 때 시계 오차만으로 `TIME_REVERSED`가 날 수 있다(`api-contract.md` 1장은 생략 시 서버 수신 시각 사용을 규정).
  3. 서버 `POST /api/trips`(`createTrip`, `trips.go:399-413`)는 계약상 선택값인 `startedAt`·`endedAt`을 생략하면 둘 다 같은 `now`로 채운 뒤 `!endedAt.After(startedAt)`을 검사하므로 100% `400 TIME_REVERSED`로 실패하며, 1초 이내 연속 `start`→`end` 호출도 동일하게 실패한다.
- **재현 방법**:
  1. `16:05:30`에 출발 저장 후 같은 `16:05`분 안에 도착 화면에서 도착 일시 `[수정]`을 눌렀다가 그대로 `운행 완료`를 누르면 `VAL-02` 오류로 막힌다.
  2. `POST /api/trips`에 `startedAt`, `endedAt` 없이 필수 필드만 보내면 항상 `400 TIME_REVERSED`가 반환된다.
- **고치는 방향**: 시각을 직접 수정하지 않았을 때는 `startedAt`·`endedAt` 필드를 생략해 서버 시각을 쓰고, `TimeEdit`가 출발 시각과 같은 분을 가리킬 때는 출발 시각의 초 이상으로 보정한다. 서버 `endTrip`·`createTrip`에서도 자동 시각이 `startedAt`과 같은 초에 걸리면 최소 1초 뒤로 보정한다(`client.ts:615` 픽스처 동작과 통일).

### `[B-06]` [Critical] AI 인식 실패·타임아웃·HEIC 업로드 시 서버 응답(`200 OK`+`extractError`)과 프론트·계약 불일치로 `CAP-12` 오표시 및 일괄 업로드 오류 누락

- **파일**: `server/internal/api/photos.go:134-155, 227-243`, `server/internal/domain/domain.go:270-285`, `web/src/api/types.ts:48-55`, `web/src/pages/driver/odoRead.ts:25-30`, `web/src/pages/driver/StartPage.tsx:116-129, 297`, `web/src/pages/driver/EndPage.tsx:157-170, 363`
- **문제**: (사진 보존 처리 자체는 이미 진행 중이나 응답 형식 불일치가 남아 있음) 서버 `processPhoto`는 LLM 실패나 타임아웃 시 `api-contract.md`의 `502 AI_FAILED`·`504 AI_TIMEOUT` 대신 HTTP `200 OK`와 `extractError`, `retakeReason`, `displayRead: "NONE"`을 반환한다. 그러나 프론트 `OdoExtract` 타입에는 `extractError`가 없고 `StartPage`·`EndPage`는 HTTP 예외가 던져질 때만 `failed = true`(`CAP-15`: *"사진을 분석하지 못했습니다. 다시 시도하거나 직접 입력해 주세요."*)로 분기한다. 그 결과 AI 서버 장애·타임아웃·HEIC 미지원 상황에서도 모두 `CAP-12`(*"누적 주행거리를 찾지 못했습니다. 계기판 전체가 보이게 다시 찍어 주세요."*)가 표시되어 운전자가 멀쩡한 사진을 반복 재촬영하게 된다. 또한 관리자 일괄 업로드 `POST /api/admin/import`(`photos.go:231-241`)에서도 `processPhoto`가 `err == nil`을 반환하므로 AI가 전부 실패해도 계약된 `{"error": ...}` 항목이 하나도 생성되지 않는다.
- **재현 방법**: 잘못된 `AI_BASE_URL` 또는 `AI_TIMEOUT_SEC=1`로 AI 실패를 유발한 뒤 출발·도착 화면에서 계기판 사진을 올리면 HTTP 200이 반환되고 화면에 `CAP-15` 대신 `CAP-12` 재촬영 문구가 뜬다.
- **고치는 방향**: 프론트 `OdoExtract` 타입에 `extractError`를 추가하고 `r.extractError`가 있거나 HEIC 안내 `retakeReason`이 있을 때 `CAP-15`(또는 해당 `retakeReason`)를 표시하도록 맞추며, 서버 `importPhotos`는 `ex.ExtractError != nil`일 때 계약된 `error` 결과 항목으로 기록한다.

### `[B-07]` [High] 시드 픽스처(`trips.json`)의 빈 문자열(`""`) 사진 해시 미정규화로 `T10`·`T11` 판정 왜곡 및 계약 위반

- **파일**: `server/internal/seed/fixtures/trips.json:540, 542, 601, 603`, `server/internal/store/store.go:307-342`, `server/internal/api/trips.go:254-257`, `server/internal/rules/rules.go:336-337, 367-383`
- **문제**: `trips.json`에서 사진이 없는 `T10`(`startPhotoUrl: ""`, `startPhotoHash: ""`)과 미종료 `T11`(`endPhotoUrl: ""`, `endPhotoHash: ""`)이 `null`이 아닌 빈 문자열로 적혀 있어 Go `*string` 필드에 `nil` 대신 `&""`(길이 0 문자열 포인터)로 언마샬링된다. 이로 인해 ① API 응답이 계약된 `null` 대신 `""`를 내려보내고, ② 시연 중 미종료 운행 `T11`을 사진 없이 도착 저장하면 `t.EndPhotoHash == nil`(`rules.go:337`)이 거짓이 되어 `END_PHOTO_MISSING`이 빠지고 엉뚱한 `MANUAL_ODO`(*"도착 사진의 숫자를 읽지 못해 직접 입력했습니다."*)가 붙으며, ③ 관리자가 `T10`을 `PATCH`하면 재판정 시 `START_PHOTO_MISSING`이 사라진다.
- **재현 방법**: 초기 시드 상태에서 `POST /api/trips/T11/end`를 `endPhotoId` 없이 호출한 뒤 `checks` 배열을 확인하면 `END_PHOTO_MISSING` 대신 사진을 올렸는데 인식에 실패했다는 문구가 생성된다.
- **고치는 방향**: `trips.json`의 빈 사진 URL·해시를 `null`로 고치거나, `store.SeedIfEmpty`와 `rules.Judge`에서 `ptr != nil && *ptr == ""`를 `nil`로 정규화한다.

### `[B-08]` [High] 직전 운행이 미완료(`in_use`, `EndOdo == nil`)일 때 다음 운행의 `ODO_GAP`·`ODO_BACKWARD` 연속성 및 `TIME_OVERLAP` 판정이 스킵됨

- **파일**: `server/internal/rules/rules.go:154-161, 270-307, 507-520` (대조: `server/internal/api/views.go:80-96`)
- **문제**: 앞사람이 도착을 기록하지 않은 차(`in_use`)로 다음 사람이 출발할 수 있도록 허용되어 있으며, 이때 `vehicleView`(`views.go:80-95`)는 미종료 운행을 건너뛰고 직전 완료 운행의 `EndOdo`를 `lastOdo`로 내려준다. 그러나 `rules.previousTrip`(`rules.go:507`)은 `EndOdo == nil` 여부를 확인하지 않고 미종료 운행을 직전 운행으로 반환한 뒤 `if prev != nil && prev.EndOdo != nil`(`rules.go:290`)에서 거짓으로 빠져나가, 그 앞 완료 운행의 도착값이나 미종료 운행의 출발값과 전혀 비교하지 않고 무조건 통과시킨다. 또한 `TIME_OVERLAP`(`rules.go:270`)도 양쪽 모두 완료된 운행일 때만 검사해 미종료 운행과 시간이 겹쳐도 경고가 뜨지 않는다.
- **재현 방법**: 시드 데이터 `V03`(직전 완료 `T05` 도착 `15,260km`, 현재 미종료 `T11` 출발 `15,260km`)으로 다른 사원이 `startOdo: 10000`(5,260km 역행) 또는 `startOdo: 16000`(740km 공백)으로 출발→도착을 저장해도 `checks: []`, `level: "ok"`로 판정된다.
- **고치는 방향**: 직전 운행이 미종료(`EndOdo == nil`)일 때는 미종료 운행의 `StartOdo`(역행 검사) 및 마지막 완료 운행의 `EndOdo`(공백·역행 검사)와 대조하고, `TIME_OVERLAP`에서도 완료 운행 구간 `[os, oe)` 안에 다른 미종료 운행의 `StartedAt`이 포함되면 경고를 부여한다.

### `[B-09]` [High] 운영 통계(`GET /api/stats`) 총비용 계산에서 개인차 `일비·휴일수당·기타비용`이 누락되어 정산서 엑셀과 금액이 불일치함

- **파일**: `server/internal/api/stats.go:237-245` (대조: `server/internal/excel/personal.go:161`, `server/internal/excel/cache.go:92`, `web/src/pages/admin/StatsPage.tsx:283, 314`, `web/src/api/ops.ts:238-240`, `web/src/pages/my/MyRecordsPage.tsx:72-75`)
- **문제**: 도착 입력(`EndPage`), 내 기록(`MyRecordsPage`), 프론트 가짜 통계(`ops.ts:238`), 통계 화면 각주(`StatsPage.tsx:314`), 개인경비 정산서 엑셀(`P`열 `SUM(J:O)`)은 모두 `dailyAllowance + holidayPay + etcCost`를 총비용에 포함한다. 그러나 실서버 `stats.go:244`는 `cost := fuelCost + t.TollCost + t.ParkingCost`만 합산해 세 항목을 누락한다(`api-contract.md:455` 설명도 구버전 3항목으로 적혀 있어 문서와 화면·엑셀 간 정합성 조정이 필요하다).
- **재현 방법**: 초기 시드 데이터(`T06` 일비 `10,000원`, `T08` 기타 `1,000원`)에서 `E01`의 개인차 정산서 엑셀 합계는 `54,100원`이지만, 관리자 통계 화면(`GET /api/stats`)의 `E01` 총비용은 `44,100원`으로 표시되어 10,000원 차이가 난다.
- **고치는 방향**: `stats.go:244`의 `cost` 계산식(및 계약 문서 설명)에 `t.DailyAllowance + t.HolidayPay + t.EtcCost`를 합산한다.

### `[B-10]` [High] `POST /api/photos` 폴백 업로드 시 EXIF 및 `takenAt`을 버려 개인차 지연 입력 시 `EXIF_MISSING` 오탐 발생

- **파일**: `server/internal/api/fleet.go:97-131` (대조: `server/internal/api/photos.go:81-87`, `web/src/api/client.ts:495-503`, `web/src/pages/driver/odoRead.ts:38-48`, `web/src/pages/driver/EndPage.tsx:236-241`)
- **문제**: AI 응답이 10초 이상 지연되어 운전자가 숫자를 먼저 입력하고 저장하거나 AI 호출이 실패할 때, 프론트는 리사이즈 전 원본에서 추출한 `takenAt`을 `FormData`에 담아 `POST /api/photos`를 호출한다. 그런데 `api/fleet.go:97`의 `uploadPhoto`는 `photos.go:82-87`과 달리 `exif.TakenAt(b)`도 호출하지 않고 `r.FormValue("takenAt")`도 읽지 않아 `ph.TakenAt`을 항상 `nil`로 저장한다. 그 결과 정상 EXIF가 있는 개인차 사진을 찍고도 지연 폴백 경로만 타면 `EXIF_MISSING`(*"사진의 촬영 시각 정보가 없습니다"*) 경고가 발생한다. 또한 `uploadPhoto`(`fleet.go:99-101`)는 멀티파트 파싱 에러 종류를 구분하지 않고 모두 `413 PHOTO_TOO_LARGE`로 잘못 반환한다.
- **재현 방법**: 개인차 운행에서 EXIF가 포함된 JPEG를 고른 뒤 AI 응답 전에 숫자를 직접 입력해 저장(또는 `POST /api/photos`로 `takenAt`과 함께 업로드 후 `startTrip`에 `startPhotoId` 전달)하면 응답 운행의 `startPhotoTakenAt`이 `null`이 되고 `EXIF_MISSING`이 붙는다.
- **고치는 방향**: `uploadPhoto`를 `photos.go`의 공통 저장 로직과 통합해 `exif.TakenAt(b)` 추출 및 `r.FormValue("takenAt")` 폴백 저장을 동일하게 수행하고, `parseUpload`로 400과 413 오류를 구분한다.

### `[B-11]` [High] KST 19:00 이후 출발 운행의 즉시 `OPEN_TOO_LONG` 오판 및 홈 화면의 `"어제 출발한 운행"` 오표시

- **파일**: `server/internal/rules/rules.go:118-137`, `web/src/pages/HomePage.tsx:128-130, 211`, `web/src/messages.ts:44`
- **문제**:
  1. `rules.go:132-133`은 출발 당일 19:00 `cutoff`를 만든 뒤 `start.Before(cutoff)`인지 확인하지 않고 `!now.Before(cutoff)`만 검사한다. 따라서 19:00 이후(야근·저녁 퇴근)에 출발하는 모든 운행은 출발 저장과 동시에(경과 시간 0초) `OPEN_TOO_LONG`("도착 미기록") 경고가 붙는다.
  2. 프론트 `HomePage.tsx:129, 211`은 실제 출발 날짜를 비교하지 않고 `checks`에 `OPEN_TOO_LONG` 코드가 있기만 하면 무조건 `MSG.TRIP_STALE`(*"어제 출발한 운행입니다. 도착을 기록해 주세요."*)을 띄운다. 당일 출발했지만 예약 반납 예정 시각+30분이 지나 `OPEN_TOO_LONG`이 붙은 당일 운행에도 `"어제 출발한 운행"`이라고 잘못 표시된다.
- **재현 방법**:
  1. `startedAt`을 당일 `19:05:00+09:00`으로 주어 `POST /api/trips/start`를 호출하면 응답에 즉시 `OPEN_TOO_LONG`이 포함된다.
  2. 시연 시각(`12/19 16:00`)에 시드 미종료 운행 `T11`(`12/19 11:00` 당일 출발, 예약 `R04` `15:00` 종료 예정 → 15:30 이후 `OPEN_TOO_LONG` 활성화)의 운전자(`E04`)로 홈 화면을 열면 오늘 11시에 출발한 운행인데 `"어제 출발한 운행입니다"` 배너가 노출된다.
- **고치는 방향**: 서버 `rules.go:133`에 `start.Before(cutoff) && !now.Before(cutoff)` 조건을 추가하고, 프론트 `HomePage`는 `kstDate(new Date(openTrip.startedAt)) < kstDate()`일 때만 `"어제 출발"` 문구를 쓰고 당일 지연 건은 반납 지연 안내 문구로 분리한다.

### `[B-12]` [High] 관리자 화면의 ERP 비활성 차량 누락(`[기록]` 무반응), 미등록 차종 `'K5'` 덮어쓰기, `lastOdo`/`maintenance` 수정 무시 및 시드 차량 혼입

- **파일**: `web/src/pages/admin/MaintenancePage.tsx:169, 217-220`, `web/src/pages/admin/VehiclesPage.tsx:52, 346`, `web/src/api/client.ts:341-344`, `server/internal/api/fleet.go:415-417`, `server/internal/api/views.go:66-98`, `server/internal/api/erp.go:118-139`, `server/internal/domain/domain.go:123`
- **문제**:
  1. 서버 `GET /api/maintenance/alerts`(`fleet.go:415`)는 ERP 비활성 차량의 정비 알림도 내려주지만, `MaintenancePage.tsx:169`와 `VehiclesPage.tsx:52`는 `includeInactive=true` 없이 `listVehicles()`를 호출한다. 결과적으로 비활성 차량 알림의 `[기록]` 버튼을 눌러도 `vehicles` 배열에서 차량을 찾지 못해(`MaintenancePage.tsx:218`) 아무 반응이 없다.
  2. `VehiclesPage.tsx:346`은 차량 수정 모달을 열 때 `MODEL_OPTIONS`에 없는 차종(시드 `아이오닉 5`, ERP 세부 트림명 등)을 무조건 `'K5'`로 되돌려, 번호판이나 상태만 고치고 저장해도 차종이 `'K5'`로 덮어써진다.
  3. 완료 운행이 1건이라도 있는 차는 `PUT /api/vehicles/{id}`로 `lastOdo`를 수정해도 `vehicleView`(`views.go:95`)가 마지막 완료 운행 `endOdo`로 덮어써 수정값이 무시되고, 미종료 운행이 있는 차를 `maintenance`로 바꿔도 `"in_use"`로 덮어써져(`views.go:73`) 운전자 차량 선택 화면에서 비활성화되지 않는다.
  4. ERP 차량 동기화(`erp.go:118-139`) 시 매칭되지 않은 기존 시드 법인차(`V01`~`V04`)는 `ErpStatus == nil`로 남고 `ActiveInERP()`(`domain.go:123`)가 `true`를 반환해 실제 ERP 차량 목록에 가짜 시드 차량이 함께 섞여 노출된다(추측: 실제 ERP `/vehicles`의 차종 문자열에 세부 트림명이 포함되어 `normModel` 완전 일치가 실패하면 시드 4대가 모두 남는다).
- **재현 방법**: 관리자 차량 화면에서 시드 차량 `V03`(`아이오닉 5`)의 `[수정]` 버튼을 열면 차종 드롭다운이 `'K5'`로 바뀌어 있으며, `V01`의 누적 주행거리를 `30000`으로 수정 저장해도 목록에는 기존 `25,143km`가 그대로 남는다.
- **고치는 방향**: 관리자 화면은 `includeInactive=true`로 차량 목록을 조회하고, `MODEL_OPTIONS` 밖 기존 차종은 `<option>`에 동적으로 유지한다. `vehicleView`에서는 `status == "maintenance"`를 `in_use`보다 우선하거나 별도 플래그로 내려주고, ERP 차량이 1대 이상 동기화된 경우 시드 전용 법인차(`V01`~`V04` 중 미매칭 건)는 비활성 처리한다.

### `[B-13]` [High] 미완료·취소 운행 상세(`TripDetailPage`)의 단건 `확인 처리` 활성(409→`ERR-01`), 영문 `field` 노출, 완료 운행 `endOdo` 공란 저장 시 400

- **파일**: `web/src/pages/admin/TripDetailPage.tsx:158-163, 197-211, 344-348, 646`, `web/src/api/client.ts:79-117, 138-139`, `server/internal/api/trips.go:605-610, 695`, `server/internal/api/reservations.go:313`
- **문제**: (목록 일괄 확인은 이미 진행 중이나 단건 상세 화면은 미반영)
  1. `TripDetailPage.tsx:646`은 `tripStatus(trip) !== 'completed'` 검사를 하지 않아 미완료(`T11`)나 취소 운행 상세에서도 `확인 처리` 버튼이 활성화되어 있다. 클릭 시 서버는 `409 TRIP_NOT_COMPLETED`(`trips.go:695`)를 반환하고 프론트 `BY_CODE`에 매핑이 없어 `"일시적인 오류가 발생했습니다"`(`ERR-01`)가 노출된다.
  2. 서버가 `400 BAD_REQUEST`에 `field: "status"`, `"ids"`, `"vehicleId"`, `"employeeId"` 등을 실어 보낼 때 `client.ts:103-117` `FIELD_KO`에 매핑이 없어 `"status을(를) 입력해 주세요."`처럼 영문 식별자가 그대로 출력된다.
  3. 완료된 운행의 상세 수정에서 도착 누적거리(`endOdo`) 칸을 비우고 저장하면 프론트 `validateForm`(`TripDetailPage.tsx:158`)이 통과시킨 뒤 `endOdo: null`을 전송해 서버 `trips.go:605`에서 `400 ("완료된 운행의 도착 누적거리를 지울 수 없습니다")`가 발생한다.
- **재현 방법**: 관리자 목록에서 미종료 운행 `T11`을 클릭해 상세 화면으로 들어간 뒤 우측 상단 `확인 처리`를 누르면 409 응답과 함께 `ERR-01` 배너가 표시된다.
- **고치는 방향**: `TripDetailPage`에서도 `tripStatus(trip) === 'completed'`일 때만 `확인 처리`를 활성화하고 완료 운행일 때 `endOdo` 필수 검증을 수행하며, `client.ts`의 `BY_CODE`(`TRIP_NOT_COMPLETED`)와 `FIELD_KO` 매핑을 보강한다.

### `[B-14]` [High] 운행 취소·출발의 예약 소유자 검증 허점, 예약 변경 2차 충돌 누락·시간 절삭 및 ERP 프로젝트명 유실

- **파일**: `server/internal/api/trips.go:164-174, 269-284, 458-460, 475-479`, `server/internal/domain/domain.go:220-237`, `web/src/api/client.ts:936-942`, `web/src/pages/reserve/ReserveNewPage.tsx:154-161`, `web/src/pages/reserve/timeSlots.ts:5-8, 33-38`, `web/src/components/ProjectCombobox.tsx:85`
- **문제**:
  1. `cancelTrip`(`trips.go:458`)에서 요청 본문의 `employeeId`가 비어 있으면 소유자 검사를 건너뛰어 누구나 타인의 진행 중 운행을 취소할 수 있다. 또한 `buildStart`(`trips.go:164`)는 명시된 `reservationId`가 본인 소유인지·`active` 상태인지 확인하지 않으며, 관리자가 `cancelled_by_admin`으로 강제 취소한 예약도 운행 종료·취소 시 `returned`/`active`로 덮어써진다(`trips.go:278, 477`).
  2. 프론트 `client.ts:936-941`의 `availability`는 서버가 이미 지원하는 `excludeReservationId` 쿼리(`reservations.go:450`)를 전달하지 않고 첫 충돌이 본인 예약이면 `conflict: null`로 지워버려, 변경하려는 시간대가 본인 기존 예약과 타인 예약에 동시에 걸칠 때 사전 충돌 경고를 놓친다.
  3. `ReserveNewPage.tsx:154-157`과 `timeSlots.ts`는 `08:00~20:00`(30분 단위) 슬롯만 표현하므로, 08시 이전·20시 이후·1박 이상 예약을 `예약 변경`으로 열면 당일 `08:00~20:00` 안으로 조용히 잘려 저장된다.
  4. 서버 `domain.Reservation`에 `projectName` 필드가 없어 ERP 프로젝트로 예약한 뒤 예약 상세에서 `운행 시작`으로 진입하면 `StartPage`의 `ProjectCombobox.tsx:85`가 `` `{code} · ` ``처럼 프로젝트명이 빈 상태로 깨져 보인다.
- **재현 방법**:
  1. `POST /api/trips/T11/cancel`에 빈 JSON `{}`을 보내면 소유자 확인 없이 `200 OK`로 취소된다.
  2. `20:00` 이후 또는 익일 반납으로 생성된 예약을 `/reserve/new?edit={id}`로 열면 반납 시각이 당일 `20:00`으로 강제 변경된다.
- **고치는 방향**: `cancelTrip`에서 `employeeId` 필수 검증을 강제하고 `buildStart`·`endTrip`에서 예약 소유자 및 `cancelled_by_admin` 불변 조건을 검증한다. `client.ts` `availability`는 `qs({ from, to, excludeReservationId: excludeId })`를 서버에 전달하고, `domain.Reservation`에 `projectName`을 보존한다.

### `[B-15]` [High] 사내 단일 슬롯 LLM 대기열 타임아웃 미포함, 프론트 요청 미취소(`AbortController`) 및 `idemStore` 레이스·패닉 데드락

- **파일**: `server/internal/ai/providers.go:124-135`, `server/internal/ai/ai.go:150-160`, `server/internal/api/idem.go:84-111`, `server/internal/api/server.go:159`, `web/src/api/client.ts:474`, `web/src/pages/driver/StartPage.tsx:74-82, 329`, `web/src/pages/driver/EndPage.tsx:116-121, 395`
- **문제**:
  1. `Local.Extract`(`providers.go:126-135`)는 단일 슬롯 채널 `l.slot`을 획득한 **뒤**에 `context.WithTimeout(..., 60s)`을 생성하고, 프론트는 10초 지연 후 직접 입력으로 출발·도착을 끝내거나 30초 프론트 타임아웃·재촬영을 눌러도 앞서 보낸 `extractOdometer`(`65초` 대기) `fetch`를 `abort()`하지 않는다. 시연 중 동시 촬영이나 재시도가 발생하면 이미 화면에서 버려진 요청들이 사내 단일 GPU 슬롯을 60초씩 계속 점유해 뒤따르는 실제 요청까지 연쇄 타임아웃된다. (추가로 `ai.ParseAnswer` `ai.go:151-153`은 JSON 숫자 `float64`로 소수 `256.4`나 음수가 오면 문자열 분기와 달리 정수로 잘라 채택한다.)
  2. `idem.go:100-110`은 선행 요청이 4xx/5xx로 실패해 맵에서 키를 삭제할 때 `<-e.done`에서 대기 중이던 동일 `X-Request-Id` 동시 요청이 복제 응답 대신 핸들러를 한 번 더 실행하며, 핸들러 내부에서 패닉이 나면 `close(nw.done)`이 실행되지 않아 같은 키의 재시도가 영구 데드락에 빠진다. 또한 `POST /api/trips`(`server.go:159`)에는 `s.idem(...)` 래퍼가 누락되어 있다.
- **재현 방법**: 사내 LLM 응답이 15초 이상 걸리는 상태에서 운전자 2명이 사진을 찍고 10초 뒤 직접 입력으로 전환하거나 재촬영을 두 번 누르면, 취소되지 않은 이전 요청들이 `Local.slot`에 줄을 서 이후 촬영 요청이 60초 이상 밀린다.
- **고치는 방향**: `Local.Extract`에서 `WithTimeout`을 `l.slot` 대기 전에 생성하고 프론트 `readOdometer`에 `AbortController` `signal`을 연결해 재촬영·화면 이탈·30초 경과 시 즉시 `abort()`한다. `idem.go`는 `defer`로 `close(e.done)`을 보장하고 실패 응답도 동시 대기자에게는 동일하게 전달한 뒤 정리하며 `POST /api/trips`에도 `s.idem`을 적용한다.

### `[B-16]` [Medium] 판정·재판정·취소 집계 불일치 (`ODO_ORDER` 등급, `-1km` 비대칭, `rejudgeNext` 범위, 취소 운행 집계 잔류 및 취소 확인 창 문구)

- **파일**: `server/internal/rules/rules.go:21, 51, 299-324`, `server/internal/api/views.go:142-185`, `server/internal/api/trips.go:468`, `web/src/pages/admin/TripListPage.tsx:141-149`, `web/src/messages.ts:65`, `web/src/pages/driver/tripActions.ts:13`
- **문제**:
  1. `d < -1km` 역행 시 `decided-rules.md:22`는 직전·이번 운행 모두 `mismatch` 표시를 규정했고 `api-contract.md` 판정 코드 표에는 `ODO_ORDER`가 없으나, `rules.go:320`은 직전 운행에 `ODO_ORDER`를 `check` 등급으로만 부여한다. 또한 `d == -1km`는 `decided-rules.md:18`(`|d| <= 1km` 반올림 정상)과 달리 `ODO_BACKWARD`(`check`)가 붙는다(`d == +1km`만 정상).
  2. `rejudgeNext`(`views.go:142`)가 같은 차량의 직전·직후 1건씩만 재판정하므로, 다른 차량에 올린 `DUPLICATE_PHOTO`나 비인접 다중 `TIME_OVERLAP` 상대 운행은 원본 운행이 취소·수정되어도 판정이 갱신되지 않는다.
  3. `cancelTrip`이 취소된 운행의 기존 `checks`·`level`을 지우지 않아 관리자 목록 상단 요약 건수(`TripListPage.tsx:141-149`, `불일치`·`확인 필요`·`정상`)에 취소된 운행까지 영구 합산된다.
  4. 운행 취소 확인 창(`tripActions.ts:13`)은 커스텀 모달 대신 `window.confirm`을 쓰며, 실제로는 취소 상태로 기록·사진이 보존되는데 `"출발 기록과 사진이 지워집니다."`(`messages.ts:65`)라고 사실과 다르게 안내한다.
- **재현 방법**: 출발 시 `ODO_GAP`(`check`)이 붙은 운행을 취소한 뒤 관리자 운행 목록을 열면 취소된 행인데도 상단 `확인 필요` 건수에 계속 포함된다.
- **고치는 방향**: 역행 시 양방향 등급을 문서와 맞추고, 운행 취소 시 `checks = []`, `level = "ok"`로 정리(또는 프론트 요약 건수에서 `cancelled` 제외)하며, 사진 해시·시간대가 겹치던 운행도 재판정 대상에 포함한다.

### `[B-17]` [Medium] 정기검사 차령 4년 경계 오판, 수동 만료일 무시, 과태료 산식 2배 차이 및 전기차 `에어클리너` 오알림

- **파일**: `server/internal/fleet/fleet.go:107-132, 155-163, 179-188, 227-239, 277-284`, `web/src/api/ops.ts:467, 500`
- **문제**:
  1. 승합·화물 차량의 만 4년 시점(또는 만료 90일 전 조기 수검일)에 정기검사를 기록하면 `fleet.go:157, 232`의 부등호 경계(`Equal` 및 `After`) 때문에 4년 초과 구간인데도 다음 만료일이 1년이 아닌 2년 뒤로 잡힌다. 또한 과거 검사·보험 기록이 1건이라도 있으면 `next.After(due)`(`fleet.go:235, 280`)가 항상 더 늦은 날짜를 택해 관리자가 `PATCH /api/vehicles/{id}/fleet`로 더 이른 실제 만료일을 직접 저장해도 알림 계산에서 무시된다.
  2. 정기검사 과태료 산식이 서버(`fleet.go:107-116`: 유예 만료 후 30일까지 4만 원 고정, 31일째부터 가산)와 프론트·계약(`ops.ts:500`, `api-contract.md:430`: 유예 만료 직후부터 3일마다 2만 원 가산) 간에 달라 시드 `V02`에서 서버는 `40,000원`, 프론트 가짜 모드는 `80,000원`을 표시한다.
  3. 서버 `fleet.go:179-187`은 전기차(`IsEV`)에서 엔진오일만 빼고 내연기관 전용 `에어클리너`(40,000km)를 제외하지 않으며(`ops.ts:467`은 `skipEv: true`로 제외), `IsEV`(`fleet.go:126`)에 `"봉고3 EV"` 같은 화물 전기차 판별이 빠져 있다.
- **재현 방법**: 시드 `V02`의 정기검사 알림 문구를 가짜 데이터 모드(`40+20*2 = 8만원`)와 실서버 모드(`4만원`)에서 비교하면 과태료가 2배 차이 난다.
- **고치는 방향**: 승합·화물 4년 경계에 조기 수검 여유일을 반영하고 관리자 수동 만료일이 정비 기록일 이후이면 수동 만료일을 우선하며, 과태료 산식과 전기차 `에어클리너` 제외 규칙을 서버·프론트 간에 통일한다.

### `[B-18]` [Medium] 엑셀 출력 세부 오류 (법인차 27건 초과 시 시트 미분할·인쇄 잘림, 음수 거리 차감, 빈 계정과목, XML 속성 중복)

- **파일**: `server/internal/excel/logbook.go:70-80`, `server/internal/excel/personal.go:152-156, 176-184`, `server/internal/excel/cache.go:48-50`, `server/internal/api/export.go:138`, `server/internal/api/stats.go:201-206`
- **문제**:
  1. 법인차 한 대의 운행이 27건(양식 5~31행)을 넘을 때 `decided-rules.md:63`은 동일 양식의 새 시트 분할을 규정했으나 `logbook.go:70-76`은 같은 시트 32행 이후에 행만 추가한다. 템플릿 `_xlnm.Print_Area`가 31행으로 고정되어 있어 인쇄·PDF 출력 시 28번째 운행부터 잘린다.
  2. 관리자 `PATCH`로 `endOdo < startOdo`(음수 `distanceKm`)가 된 미확인 운행이 `confirmedOnly=false`로 내보내지거나 `/api/stats`에 집계될 때 `max(0, dist)` 방어가 없어 음수 유류비가 다른 정상 운행 합계를 차감한다.
  3. `accountTitle`과 `expenseAccount`가 모두 비어 있을 때 `export.go:138`이 기본값 `"여비교통비"`를 채우지 않아 정산서 계정과목 열이 빈칸이 되며, `cache.go:49-50`은 수식 결과 문자열 패치 시 기존 `<c>` 태그에 `t="..."` 속성이 이미 있으면 `t="str"`을 중복 추가해 엑셀 손상 경고를 유발할 수 있다.
- **재현 방법**: 한 법인차에 완료 운행 28건을 만든 뒤 내려받은 `운행기록부.xlsx`를 인쇄 미리보기로 열면 28번째 행이 인쇄 영역 밖으로 밀려나 있다.
- **고치는 방향**: 법인차 운행을 27건 단위로 분할해 시트를 복제하고, 정산·통계 계산 시 음수 거리를 `0`으로 클램프하며, `cache.go`는 기존 `t` 속성을 치환하도록 수정한다.

### `[B-19]` [Medium] 브라우저 로컬 타임존 의존(비-KST 오차), 태블릿(640~1023px) `/reserve` 메뉴 공백, 다일 예약 날짜 잘림 및 비동기 응답 역전

- **파일**: `web/src/format.ts:3-14`, `web/src/pages/admin/AdminLayout.tsx:191-211`, `web/src/pages/reserve/reserveHelpers.tsx:54-109, 132-152`, `web/src/styles/reserve.css:9-11, 95-102`, `web/src/styles/components.css:222-231`, `web/src/pages/admin/ReservationsPage.tsx:59, 386`, `web/src/pages/HomePage.tsx:263`, `web/src/pages/admin/TripDetailPage.tsx:86-98`, `web/src/pages/admin/StatsPage.tsx:128-140`, `web/src/pages/my/MyRecordsPage.tsx:54-61`
- **문제**:
  1. `kstDate`·`toKstIso`와 달리 `format.ts`의 `dateTime`·`fullDateTime`·`timeOnly`, `AdminLayout`의 `isoDateOnly`, `reserveHelpers`의 `toDateStr`·`toTimeStr`·`combineDateTime`이 브라우저 로컬 타임존을 그대로 써서 타임존이 UTC 등으로 설정된 브라우저에서는 날짜 필터와 예약 시각이 9시간 어긋난다.
  2. 화면 폭 `640~1023px`(태블릿·분할 창)에서 `/reserve` 화면은 하단 `<BottomTabs />`(`640px` 이상 숨김)와 상단 `<ReserveTopbar>`(`1024px` 이상만 표시)가 모두 숨겨지고 뒤로 가기 버튼도 없어 다른 메뉴(`/`, `/my`, `/admin`)로 이동할 수단이 사라진다. 또한 데스크톱 `ReserveTopbar`에는 `DriverShell`과 달리 `/my`(`내 기록`) 메뉴가 빠져 있다.
  3. `ReservationsPage.tsx:386`과 `HomePage.tsx:263`이 다일 예약의 종료 시각에서 날짜를 빼고 `timeOnly`만 붙여 당일 반납처럼 표시하고, `TripDetailPage`·`StatsPage`·`MyRecordsPage`의 비동기 `useEffect`에 취소 플래그가 없어 필터를 빠르게 바꿀 때 이전 응답이 최신 화면을 덮어쓸 수 있다.
- **재현 방법**: 브라우저 창 너비를 `800px`로 맞추고 `/reserve`에 접속하면 상단 바와 하단 탭이 모두 사라져 홈이나 내 기록으로 이동할 수 없다.
- **고치는 방향**: 모든 날짜·시각 포맷터를 `Asia/Seoul` 기준으로 통일하고, `/reserve` 상단 바 표시 분기점을 `DriverShell`과 같은 `640px`로 맞추며 `/my` 메뉴를 추가한다.

### `[B-20]` [Medium] API 계약 대비 서버 입력 검증 누락 (`PERSONAL_NOT_OWNER` 비표준 코드, 공백 허용, 정비중·비활성·개인차 예약 허용, 날짜 슬라이싱)

- **파일**: `server/internal/api/trips.go:97-107, 131, 251, 697`, `server/internal/api/reservations.go:218-221`, `server/internal/api/fleet.go:165, 333`, `server/internal/api/stats.go:358`, `server/cmd/app/main.go:41`
- **문제**:
  1. 타인의 개인차로 출발 요청 시 `api-contract.md`의 `403 NOT_OWNER` 대신 `PERSONAL_NOT_OWNER`(`trips.go:106`)를 반환해 프론트 `BY_CODE` 매핑이 실패하고 `ERR-01`이 뜬다.
  2. `startTrip`의 `origin`, `endTrip`의 `destination`, `confirmTrip`의 `employeeId` 공백 검증이 없고, 서버 `createReservation`·`startTrip`이 정비 중(`maintenance`) 차량·ERP 비활성 차량·개인차(예약 불가 대상)에 대한 요청을 차단하지 않는다.
  3. `api/fleet.go:165, 333`과 `stats.go:358`이 날짜 형식을 파싱하지 않고 `v[:10]`으로만 잘라 잘못된 문자열이 저장될 수 있으며, 환경변수 `RESET_DATA=true`(`main.go:41`)가 켜진 채 컨테이너가 재기동되면 시연 데이터가 전부 삭제된다.
- **재현 방법**: 정비 중(`status: "maintenance"`)인 차량 ID로 `POST /api/reservations`를 직접 호출하면 서버가 차단하지 않고 `201 Created`로 예약을 생성한다.
- **고치는 방향**: 오류 코드를 `NOT_OWNER`로 맞추고 필수 문자열 공백·차량 상태(`corporate` 및 `available`, `ActiveInERP`)·`YYYY-MM-DD` 날짜 파싱 검증을 서버 핸들러에 추가한다.

---

## 2. 보안

### `[S-01]` [Critical] 이미지 디컴프레션 폭탄(Pixel Flood)으로 인한 OOM 서버 종료 및 무인증 `/api/admin/import` LLM 큐 독점 DoS

- **파일**: `server/internal/imgutil/imgutil.go:35-48`, `server/internal/api/photos.go:138, 213-245`, `server/internal/ai/providers.go:126-131`
- **문제**:
  1. 파일 바이트 크기(10MB)와 매직 바이트(`http.DetectContentType`)는 검사하지만, `imgutil.ForModel`이 `image.DecodeConfig`로 가로·세로 픽셀 수를 읽은 뒤 해상도 상한을 확인하지 않고 `long > 1600`이면 곧바로 `image.Decode`를 호출한다. 10MB보다 훨씬 작은 수십 KB짜리 고해상도 단색 PNG(예: `30000x30000` 픽셀, 디코딩 시 약 3.6GB RGBA 버퍼 할당) 1~2장만 업로드해도 4GB 시연 서버가 즉시 OOM으로 강제 종료된다.
  2. 무인증 `POST /api/admin/import`가 한 요청당 `200MB`와 무제한 파일 개수를 허용하면서 모든 파일을 디스크에 영구 저장하고 단일 슬롯 사내 LLM(`Local.slot`)에 순차 요청을 밀어 넣어, 요청 한 번으로 디스크와 사내 LLM 큐를 수십 분간 마비시킬 수 있다.
- **재현 방법**: 작은 용량의 초고해상도 PNG 파일을 `POST /api/odometer/extract`에 업로드하면 `image.Decode` 단계에서 수 GB 메모리가 급증하며 프로세스가 종료된다.
- **고치는 방향**: `DecodeConfig` 직후 `cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 12000 || cfg.Height > 12000 || int64(cfg.Width)*int64(cfg.Height) > 50_000_000`이면 디코딩을 거부하고 400 오류를 반환하며, `/api/admin/import`에 요청당 최대 파일 개수(예: 20장) 상한을 둔다.

### `[S-02]` [High] 무인증 `/api/health`·설정·500 에러 응답·로그를 통한 비공개 ERP 터널 및 내부 인프라 정보 노출

- **파일**: `server/internal/erp/erp.go:78, 94, 151-157`, `server/internal/api/server.go:89-95, 191-194`, `server/internal/api/photos.go:239`, `server/internal/api/geo.go:31-33`, `server/internal/ai/ai.go:96`, `server/internal/ai/providers.go:160-172`
- **문제**:
  1. 코드나 응답에 API 키·토큰 평문이 하드코딩된 곳은 없으나(`ai.go:96`에 사내 LLM 사설 IP 대역 기본값만 존재), `erp.cleanErr`(`erp.go:151`)가 `*url.Error`의 바깥 `URL` 필드만 벗길 뿐 내부 `ue.Err`(DNS 조회·TCP 연결·TLS 인증서 오류 문자열)에 포함된 비공개 ERP 호스트명·IP는 제거하지 못한다. 이 문자열이 무인증 `GET /api/health`와 `GET /api/admin/settings`의 `erp.lastError` 필드로 외부에 그대로 노출된다.
  2. `server.go:91`(`wrap`), `geo.go:32`, `photos.go:239`가 내부 `err.Error()` 원문을 클라이언트 응답 JSON `message`에 그대로 반환해 서버 파일 경로·SQLite 오류·외부 API 호출 오류를 노출한다.
  3. `ai/providers.go:163, 171`의 `Local.Extract`는 `*url.Error`를 벗기지 않아 요청 URL이 로그에 남고, 업스트림 비정상 응답 본문 300자를 그대로 로그에 출력해 게이트웨이가 오류 본문에 에코한 인증 헤더 일부가 로그에 남을 위험이 있다(추측: 업스트림 프록시의 에러 포맷에 따라 발생).
- **재현 방법**: ERP 연결이 실패한 상태에서 무인증 `GET /api/health`를 호출하면 `erp.lastError`에 내부 네트워크 오류 원문이 노출된다.
- **고치는 방향**: `/api/health`와 500·404 에러 응답에는 범주화된 상태 문구(예: `"연결 실패"`, `"서버 내부 오류"`)만 내려보내고 상세 원인은 서버 로그에만 남기며, `Local.Extract`도 URL·인증 관련 응답 본문 로깅을 마스킹한다.

### `[S-03]` [Medium] 소스 트리 내 에이전트 상태 파일(`.omc/`) 잔류, `/uploads/` 정적 노출·`nosniff` 누락, 영수증 업로드 미검증 및 HTTP 타임아웃 부재

- **파일**: `web/src/.omc/state/`, `web/public/cars/.omc/`, `web/.gitignore`, `server/internal/api/server.go:186`, `server/internal/api/photos.go:247-268`, `server/internal/api/geo.go:19-34`, `server/internal/api/idem.go:78-109`, `server/cmd/app/main.go:61-65`, `web/src/components/ReceiptAttach.tsx:27-41, 70-79`, `web/src/api/resizePhoto.ts:30-37`
- **문제**:
  1. `web/src/.omc/state/`와 `web/public/cars/.omc/`에 에이전트 세션 리플레이 로그(`.jsonl`, 로컬 작업 경로 포함)가 남아 있고 `.gitignore`·`.dockerignore`에 `.omc/`가 없다. 특히 `web/public/` 아래 파일은 Vite 빌드 시 `web/dist/cars/.omc/`로 복사되어 정적 웹 서버를 통해 외부에서 직접 다운로드될 수 있다.
  2. 경로 조작 자체는 `filepath.Base`와 hex 검증(`photos.go:249-256`)으로 막혀 있으나, 프론트가 쓰지 않는 `/uploads/` 정적 라우트(`server.go:186`)가 열려 있고 사진 서빙 응답에 `X-Content-Type-Options: nosniff` 헤더가 없으며 `photoId` 엔트로피가 6바이트(48비트)로 짧다.
  3. 영수증 첨부(`ReceiptAttach.tsx`)는 계기판 사진과 달리 파일 형식·10MB 크기 사전 검증 및 클라이언트 리사이즈 없이 원본을 그대로 업로드하고 미리보기 `URL.createObjectURL`을 해제하지 않는다. 또한 `resizePhoto.ts:30`은 디코딩 실패 시 10MB 초과 원본을 그대로 반환해 서버 413 실패 후 `keepPhoto`에서 대용량 파일이 두 번 전송된다.
  4. `main.go:61-65`의 `http.Server`에 `ReadHeaderTimeout`·`IdleTimeout`이 설정되지 않아 Slowloris류 연결 점유에 취약하고, `idemStore`의 인메모리 캐시 개수 상한이 없으며 `geoReverse`에 `NaN`·`Inf`·위경도 범위 검증이 없다.
- **재현 방법**: `pnpm --dir web build` 실행 시 `web/public/cars/.omc/` 디렉터리가 정적 배포 산출물(`dist/cars/.omc/`)에 그대로 복사된다.
- **고치는 방향**: `.gitignore`·`.dockerignore`에 `.omc/`를 추가하고 정적 디렉터리 내 상태 파일을 정리한다. `/uploads/` 미사용 라우트 제거 및 `nosniff` 헤더 추가, `http.Server` 타임아웃 설정, `ReceiptAttach` 파일 크기·형식 검증을 적용한다.

### `[S-04]` [Low] 가짜 데이터 모드 CSV 내보내기의 수식 인젝션 이스케이프 누락 및 EXIF 32비트 오프셋 캐스팅

- **파일**: `web/src/api/client.ts:804-810`, `web/src/api/ops.ts:695-702`, `server/internal/exif/exif.go:103-107, 114`
- **문제**:
  1. 가짜 데이터 모드(`USE_FIXTURES`)에서 CSV를 생성할 때 출발지·목적지·메모 등이 `=`, `+`, `-`, `@`로 시작해도 앞에 `'` 등을 붙이지 않아 엑셀에서 열 때 수식으로 해석될 수 있다(실서버 `.xlsx` 내보내기는 `SetCellValue` 문자열 셀을 써서 영향 없음).
  2. `exif.go:103, 114`에서 `uint32` 오프셋과 길이를 `int`로 변환해 더하므로 64비트 서버에서는 안전하나 32비트 환경으로 크로스 빌드할 경우 정수 오버플로 패닉 가능성이 있다.
- **재현 방법**: 가짜 데이터 모드에서 목적지에 `=1+1`을 넣어 운행을 만든 뒤 내보낸 CSV를 스프레드시트에서 열면 수식으로 평가된다.
- **고치는 방향**: CSV 셀 이스케이프 시 수식 시작 문자를 방어하고 `exif.go`의 오프셋 범위 검사를 `uint64`로 통일한다.

---

## 3. 구조

### `[A-01]` [High] 프론트 가짜 데이터(`USE_FIXTURES`) 분기와 실제 서버 API 분기가 어긋나는 곳 (9개 영역)

- **파일**: `web/src/api/ops.ts:233-352, 467, 500, 527`, `web/src/api/fixtures.ts:213-217, 233-325`, `web/src/api/client.ts:352, 615`, `web/src/pages/reserve/ReserveDetailPage.tsx:295` (대조: `server/internal/api/stats.go`, `server/internal/fleet/fleet.go`, `server/internal/api/views.go`, `server/internal/rules/rules.go`, `server/internal/api/fleet.go:24`)
- **문제**: 프론트 개발 환경(`pnpm dev`)은 기본적으로 가짜 데이터 분기를 실행하는데 실제 Go 서버와 아래 9곳의 동작이 서로 다르다.
  1. **통계 총비용**: `ops.ts:238`은 일비·휴일수당·기타비용을 포함한 6항목을 합산하나 `stats.go:244`는 3항목만 합산한다.
  2. **통계 0건 차량 포함 범위**: `ops.ts:272`는 운행 0건인 법인차만 표에 남기나 `stats.go:167`은 등록된 개인차도 0건 행으로 포함한다.
  3. **통계 사원·부서 정렬**: `ops.ts:331`은 주행거리 내림차순이나 `stats.go:270, 290`은 총비용 내림차순이다.
  4. **통계 `gapCount`**: `ops.ts:245`는 `ODO_GAP` 판정 건수(`> 1km`)만 세나 `stats.go:258`은 허용 오차인 `1km` 차이(`d > 0`)까지 `gapCount`에 포함한다.
  5. **정비 알림 규칙·항목명**: 과태료 산식(`ops.ts:500` vs `fleet.go:107`), 전기차 에어클리너 제외(`ops.ts:467` 제외 vs `fleet.go:187` 포함), 의무보험 알림 `item` 문자열(`ops.ts:527` `"보험 갱신"` vs `fleet.go:39` `"의무보험"`)이 서로 다르다.
  6. **운행 중 차량 `lastOdo`**: `fixtures.ts:213-216`은 진행 중 운행의 `startOdo`를 `lastOdo`로 주지만 실서버 `views.go:84-95`는 직전 완료 운행의 `endOdo`를 준다. 이 차이 때문에 `ReserveDetailPage.tsx:295`가 실서버 운행 중 예약 상세에서 `"출발 누적 주행거리"`라는 라벨 옆에 이번 출발값이 아닌 직전 완료 도착값을 표시한다.
  7. **운행 판정 규칙**: `fixtures.ts:251`은 `AI_EDITED` 1,000km 이상 `mismatch` 격상이 없고, 도착 사진 미첨부 시 `END_PHOTO_MISSING` 외에 `MANUAL_ODO`를 중복 부여하며, 출발·도착·취소에 따른 예약 자동 연결 및 상태 전이를 수행하지 않는다.
  8. **개인차 번호판 정규식**: 프론트 `PLATE_RE`(`client.ts:352`)는 지역명 접두어를 거부하나 서버 `plateRe`(`api/fleet.go:24`)는 지역명 번호판(`서울12가3456`)을 허용한다.
  9. **동일 초 도착 보정**: 프론트 `client.ts:615`는 출발·도착이 같은 초면 `+1000ms` 보정하나 실서버 `trips.go:246`은 `400 TIME_REVERSED`로 거부한다.
- **재현 방법**: 같은 시드 데이터로 `VITE_USE_FIXTURES=true` 화면과 `docker-compose up` 실서버 화면에서 운영 통계·정비 알림·운행 중 예약 상세를 열면 수치와 정렬 순서가 다르게 나타난다.
- **고치는 방향**: 계약 문서를 단일 기준으로 삼아 서버와 `ops.ts`·`fixtures.ts`의 산식·정렬·필드 의미를 맞추고, 장기적으로는 프론트 내장 목 비즈니스 로직을 축소해 MSW나 로컬 Go 서버 하나로 검증 경로를 단일화한다.

### `[A-02]` [Medium] 한 파일에 몰린 과도한 책임(`loadWorld` 전체 역직렬화 등) 및 관리자 ID(`E06`) 하드코딩

- **파일**: `server/internal/api/trips.go`(777줄), `server/internal/api/fleet.go`(427줄), `server/internal/api/vehicles.go:278-332`, `server/internal/api/views.go:22-48`, `server/internal/store/store.go`(479줄), `server/internal/erp/erp.go:125`, `web/src/api/client.ts`(1,056줄), `web/src/api/ops.ts`(728줄), `web/src/pages/admin/TripListPage.tsx`(804줄), `web/src/pages/admin/TripDetailPage.tsx`(791줄), `web/src/pages/admin/MaintenancePage.tsx`(782줄), `web/src/pages/reserve/ReserveNewPage.tsx`(750줄), `web/src/styles/admin.css`(1,527줄), `web/src/styles/reserve.css`(1,304줄), `web/src/api/client.ts:230`, `web/src/pages/admin/AdminLayout.tsx:75`
- **문제**:
  1. 백엔드 `api/trips.go` 하나에 HTTP 파싱, 트랜잭션, 운행 상태 머신, 예약 매칭·전이, 이웃 재판정, 관리자 일괄 확인이 몰려 있고, `api/fleet.go`에는 플릿·정비·개인차 등록 외에 범용 사진 업로드(`POST /api/photos`)까지 섞여 있으며 `api/vehicles.go`에는 관리자 설정 API가 들어 있다.
  2. `store.go`가 단일 글로벌 뮤텍스 안에서 동작하면서 단건 조회에서도 매번 `loadWorld`(`views.go:22`)로 전 테이블의 전체 JSON을 역직렬화하고, `erp.saveCache`(`erp.go:125`)는 임시 파일 원자적 교체 없이 `os.WriteFile`로 캐시를 덮어쓴다.
  3. 프론트에서도 `client.ts`와 `ops.ts`가 네트워크 계층과 인메모리 목 DB를 한 파일에 담고 있으며, 관리자 확인 요청에 시드 사원 ID `'E06'`(`client.ts:230`)이 하드코딩되어 ERP 환경의 실제 관리자 사원과 연결되지 않는다.
- **재현 방법**: 코드 구조 및 핸들러 호출 경로 정적 확인(`GET /api/vehicles/{id}` 단건 호출 시에도 `loadWorld`가 전체 운행·예약·차량·사원·설정을 모두 메모리에 적재함).
- **고치는 방향**: 백엔드는 운행·예약 도메인 서비스를 `api` 패키지에서 분리하고 설정·사진 핸들러를 각 전용 파일로 옮기며, 프론트는 실서버 HTTP 클라이언트와 픽스처 어댑터를 별도 모듈로 분리한다.

### `[A-03]` [Medium] 백엔드·프론트 전반의 중복 코드 (`fleet.won` 음수 포맷 버그 등)

- **파일**: `server/internal/api/photos.go:68-92` vs `server/internal/api/fleet.go:97-131`, `server/internal/rules/rules.go:193` vs `server/internal/fleet/fleet.go:92` vs `server/internal/excel/logbook.go:173`, `server/internal/domain/domain.go:11` vs `server/internal/excel/template.go:22` vs `server/internal/erp/erp.go:99`, `web/src/api/client.ts:144-205, 760-783` vs `web/src/api/ops.ts:119-160, 667-686`, `web/src/format.ts` vs `web/src/pages/reserve/reserveHelpers.tsx` vs `web/src/pages/admin/AdminLayout.tsx`, `web/src/pages/driver/StartPage.tsx` vs `web/src/pages/driver/EndPage.tsx`, `web/src/components/Sheet.tsx` vs `web/src/pages/admin/AdminLayout.tsx:121` vs `web/src/pages/reserve/ReserveDetailPage.tsx:400`
- **문제**:
  1. 백엔드: 사진 업로드 로직 중복이 `[B-10]` EXIF 유실 버그를 유발했고, 천 단위 쉼표 포맷 함수가 3곳(`rules.km`, `fleet.won`, `excel.commas`)에 중복 작성되면서 `fleet.won`만 음수 부호 처리를 빼먹어 음수(예: `-100`) 입력 시 `"-,100"`을 반환하는 버그가 생겼다. `KST` 상수(3곳), `firstNonEmpty`(2곳), `Employee`·`ExpenseCategory` 구조체(`domain`, `erp`, `seed`)도 중복되어 있다.
  2. 프론트: `client.ts`와 `ops.ts`에 `fetch` 타임아웃 래퍼(`send` vs `call`), 쿼리스트링 빌더(`qs`), 파일 다운로드(`saveBlob`, `filenameFrom`)가 두 벌씩 있고, 금액 포맷터 `won`(5곳), 날짜 포맷터(3곳), 상단 바(3곳), 모달·시트 다이얼로그(3곳), `StartPage`·`EndPage`의 촬영·10초/30초 타이머 상태 머신이 중복되어 있다.
- **재현 방법**: `fleet.won(-100)`과 `rules.km(-100)`의 문자열 분할 로직을 대조하면 `len(s) > 3` 조건에서 부호 `-`가 자릿수로 계산되어 `"-,100"`이 생성됨을 확인할 수 있다.
- **고치는 방향**: 백엔드 공통 포맷·시간대·사진 저장 헬퍼를 단일 패키지로 모으고, 프론트의 HTTP·다운로드 유틸(`client.ts`로 통합), KST 날짜·원화 포맷터(`format.ts`로 통합), 계기판 촬영 커스텀 훅(`useOdometerCapture`)을 추출한다.

### `[A-04]` [Low] 죽은 코드 및 쓰지 않는 파일·라우트·함수·타입

- **파일**: `server/internal/geo/`(빈 디렉터리), `server/internal/api/fleet.go:26`(`ValidPlate`), `server/internal/excel/logbook.go:20` 및 `server/internal/excel/personal.go:23`(미사용 `from, to` 매개변수), `server/internal/seed/seed.go:13`(`fixtures/*.json` 와일드카드 임베드), `web/src/pages/driver/TripPage.tsx:1-151`, `web/src/App.tsx:26`, `web/src/components/VehicleBlock.tsx:53`(`carPhoto`), `web/src/api/client.ts:1046`(`fixtureEmployees`), `web/src/messages.ts:8`(`MSG.CAP_10`), `web/src/pages/admin/AdminLayout.tsx:222-223, 265-275`(`MoreMenuItem.href`, `download`), `web/src/api/types.ts:12`(`ReservationUsage`)
- **문제**:
  1. 백엔드: `server/internal/geo`는 파일이 하나도 없는 빈 디렉터리이고, `api.ValidPlate`는 어디에서도 호출되지 않으며, `seed.go:13`의 `//go:embed fixtures/*.json`이 테스트 전용인 `conflictingReservations.json`과 `invalidTrips.json`까지 운영 바이너리에 포함시킨다.
  2. 프론트: 홈 화면(`HomePage.tsx`)이 운행 중 대시보드를 흡수하면서 `/driver/trip`(`TripPage.tsx`)으로 이동하는 링크나 `navigate`가 앱 전체에 한 곳도 남지 않았으나 라우트와 파일(151줄)이 그대로 남아 있다. 또한 `carPhoto`, `fixtureEmployees`, `MSG.CAP_10`, `MoreMenuItem`의 링크 분기 등이 미사용 상태다.
- **재현 방법**: 저장소 전체 심볼 참조 검색 시 외부 호출부가 0건임을 확인했다.
- **고치는 방향**: 빈 `server/internal/geo` 디렉터리와 죽은 라우트(`/driver/trip`, `TripPage.tsx`), 미호출 export 심볼을 정리하고 `seed.go` 임베드 대상을 실제 시드 파일 4종으로 명시한다.

### `[A-05]` [Low] 리팩터링 후 남은 미사용 CSS 선택자 (약 350줄)

- **파일**: `web/src/styles/reserve.css:146-254, 348-383, 434-532`, `web/src/styles/driver.css:49-90, 112-114, 222-237, 360-373`, `web/src/styles/my.css:83-151, 163-175`, `web/src/styles/components.css:260-275, 289-292`, `web/src/styles/admin.css:488-490, 793-798, 1049-1053`
- **문제**: 목록 UI가 `ListRow`(`list.css`)로 통합되고 예약 생성 화면이 3단계 `TimeGrid`로 개편된 뒤에도 구버전 마크업 전용 클래스들이 스타일시트에 그대로 남아 있다.
  - `reserve.css`: `.rsv-group-title`, `.rsv-rows`, `.rsv-row`, `.rsv-row-top`, `.rsv-row-info`, `.rsv-period`, `.rsv-meta`, `.rsv-form-grid`, `.rsv-field-optional`, `.rsv-dt-pair`, `select.input.is-empty`, `.rsv-vehicle-pick`, `.rsv-suggest`, `.rsv-date-nav`
  - `driver.css`: `.home-trips`, `.home-trip`, `.home-trip-main`, `.home-trip-route`, `.home-trip-meta`, `.home-trip-km`, `.home-rsv`, `.odo-input-invalid`, `.odo-unit`
  - `my.css`: `.my-list`, `.my-trip`, `.my-trip-top`, `.my-trip-route`, `.my-trip-right`, `.my-trip-cost`, `.my-trip-km`, `.my-trip-meta`, `.my-trip-reason`, `.my-export-bar`
  - `components.css` 및 `admin.css`: `.reading`, `.reading-warn`, `.notice-info`, `.empty-under`, `.photo-actions-row`, `.card-badges`
- **재현 방법**: `web/src/**/*.tsx` 전체에서 해당 클래스명 참조 여부를 검색하면 일치 항목이 없다.
- **고치는 방향**: 현재 JSX에서 참조하지 않는 구버전 선택자를 제거해 스타일시트 크기와 우선순위 충돌 가능성을 줄인다.
