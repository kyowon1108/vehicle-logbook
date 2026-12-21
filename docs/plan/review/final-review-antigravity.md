과제 필수 흐름(차량 선택·촬영·AI 판독·수정·확인·양식 엑셀·예약·운전자 찾기)은 뼈대와 핵심 기능이 갖춰져 있으나, **무인증 구조·소유권 우회·차량 상태 덮어쓰기 등 실서비스 결함**이 남아 있어 그대로 배포하기 어렵습니다.
`docs/plan/17-final-scope.md`가 금지한 **법인차량 카카오/OSRM 경로 대조(`ROUTE_SHORT`/`ROUTE_LONG`)**가 서버·규칙·기동 백필에 그대로 살아 있고, 판정 등급 5종·정리하기 일시 수정·지연 기준 3중 불일치·사진 확대 모달 오버레이 옵션이 문서와 어긋납니다.
`mockups/out/final/`의 `d02`·`d05`·`d06-records`·`d08`은 실제 해당 화면 대신 홈 화면이 오캡처되었고 `d04`는 누락되었으며, `a01`·`a02c`·`a03`·`d03`·`d06-my`에서 잘림·버튼 미노출·마스코트 오삽입·하단 바 겹침이 확인됩니다.

> 본 검토는 코드 수정·git 변경·브라우저 도구 실행·금지 경로(`data/provided/`, `.data/`, `.uploads/`, `.env*`, 저장소 밖) 열람 없이 수행한 **정적 검토**입니다. 모든 서버·화면 결함은 **실행 없이 코드 판독만으로 판단**했으며, 확인되지 않은 추정은 `[추측]`으로 표시했습니다.

---

## 심각도별 지적 사항

### 높음

| 위치 | 문제 | 고치는 방법 |
| --- | --- | --- |
| `server/internal/api/server.go:140-227`, `server/internal/api/photos.go:699-720` | 전체 API에 인증·역할(사원/관리자) 미들웨어가 없어 `/api/admin/*`, 차량 삭제, 통계, 엑셀, `/api/admin/import`(AI 호출), `/uploads/*` 사진이 무인증 공개 상태 | 세션/토큰 기반 인증·역할 인가 미들웨어를 `/api/admin/*`·변경 API·`/uploads/*`·`/api/photos/{id}`에 적용 |
| `server/internal/api/trips.go:851-853`, `server/internal/api/trips.go:988-990` | `endTrip`·`cancelTrip`이 `employeeId`를 비우거나 생략하면 소유자 검사(`NOT_OWNER`)를 건너뛰어 타인 운행 종료·취소 가능 | 서버 세션의 사용자 ID를 소유자 기준으로 강제하고, 최소한 빈 `employeeId`는 즉시 거부 |
| `web/src/pages/admin/AdminLayout.tsx:237`, `web/src/components/DriverShell.tsx:14`, `web/src/api/client.ts:355-357` | 관리자 `[나가기]`가 `localStorage`의 관리자 ID를 지우지 않으며, 일반 직원 상단 메뉴에 `/admin` 직링크가 노출되고 미설정 시 `'E06'`으로 폴백 | `[나가기]` 시 관리자 저장값을 삭제하고, 서버 세션·역할 응답에 따라 `/admin` 메뉴 노출과 `'E06'` 폴백 제거 |
| `server/cmd/app/main.go:59,82`, `server/internal/api/route.go:27-30,35-136`, `server/internal/api/trips.go:891,956`, `server/internal/rules/rules.go:856-858,1173-1196` | 17장 §3.3이 금지한 **법인차량 경로 거리 대조**가 기동 백필·도착 후 비동기 조회·`ROUTE_SHORT`/`ROUTE_LONG` 판정에 활성 상태로 잔존 | `routeWanted`에서 법인차량을 제외(또는 개인차량 구간 기록 외 경로 조회·백필·`routeCheck` 제거), `excel/review.go:75,370` 노출도 정리 |
| `server/internal/exif/exif.go:28-38` | `len(tiff) < 8` 검사가 `tiff[:2]` 슬라이스보다 뒤에 있어 0~1바이트 손상 EXIF에서 패닉 발생 | `if len(tiff) < 8 { return time.Time{}, false }`를 `switch string(tiff[:2])` 위로 이동 |
| `server/internal/excel/cache.go:48-51` | 숫자가 아닌 캐시값(빈 문자열 등)에 `t="str"`을 붙일 때 기존 `t="n"` 등 `t=` 속성을 지우지 않아 중복 속성 XML 손상 가능 | 정규식으로 기존 `t="[^"]*"` 속성을 제거한 뒤 `t="str"` 부여 |
| `server/internal/api/idem.go:80,122-141` | `defer` 누락으로 핸들러 패닉 시 동일 `X-Request-Id` 대기자가 영구 블로킹되고, 키에 사용자·본문이 없어 타 사용자 응답 유출 가능 | `defer`로 `delete`·`close(e.done)` 보장하고, 멱등 키에 인증 사용자 ID와 요청 본문 해시를 포함 |
| `web/src/pages/admin/VehiclesPage.tsx:464`, `server/internal/api/vehicles.go:164` | `in_use` 차량을 수정할 때 정비 체크가 꺼져 있으면 `status: 'available'`을 전송하고 서버가 그대로 덮어써 운행 중 상태 소실 | 수정 페이로드·서버 핸들러 모두 `in_use` 상태를 `available`로 강등하지 못하게 보호(정비 전환만 별도 제어) |
| `server/internal/api/trips.go:423-438`, `server/internal/api/reservations.go:472-477`, `server/internal/api/trips.go:882`, `server/internal/api/organize.go:447` | `buildStart`가 명시적 `reservationId`의 소유자·차량·활성 여부를 미검증하고, `adminCancelReservation` 후 `endTrip`/`adminCloseTrip`이 `cancelled_by_admin`을 `returned`로 덮어씀 | `buildStart`에 예약 일치·상태 검사를 추가하고, `setReservation`이 `cancelled_by_admin` 상태를 덮지 않도록 차단 |
| `server/internal/api/trips.go:501-532`, `server/internal/api/organize.go:248,509` | `checkFuels`가 주유 `liters`/`amount`의 음수·0·NaN/Inf를 막지 않아 통계·비용 왜곡 가능 | `liters > 0`, `amount >= 0`, `math.IsNaN/IsInf` 검사 추가 |
| `server/internal/ai/ai.go:180-191`, `server/internal/api/photos.go:391-400` | AI 파서가 `"-123"` → `123`, `"120km / 0km"` → `1200`, `float64` 음수·절삭을 허용하고 `applyReading`이 `0`/음수 검증 없이 반영 | 파서에서 음수·다중 숫자 후보를 실패(`unreadable`) 처리하고, `OdoValue`/`applyReading`에 양수/범위 가드 추가 |
| `server/internal/imgutil/imgutil.go:36-47` | `image.DecodeConfig` 픽셀 수 상한 검사가 없어 10MB 이하 고해상도 이미지 폭탄으로 OOM 가능 | 디코드 전 `Width * Height` 상한(예: 4,000만 px) 초과 시 즉시 거부 |
| `server/internal/api/route.go:39-45,81-96`, `server/cmd/app/main.go:41,96-110` | `fillRoute` 고루틴이 `context.Background()`로 실행되고 종료 대기가 없어 `st.Close()` 이후 DB 접근 가능하며, 취소/수정 여부 미재확인으로 확인 완료를 `reopenIfFlagged`로 되돌림 | 서버 종료 시 취소·`WaitGroup` 대기 추가, 재진입 시 `!t.Cancelled()`·`routeWanted(*t)`·좌표 일치 여부 재확인 |
| `mockups/out/final/d02-select.png`, `d05-tidy.png`, `d06-records.png`, `d08-personal.png` | 4장 모두 실제 화면 대신 `HomePage`가 캡처됐고 `d04`(도착 기록)는 누락됨. `d03-start.png`·`d06-my.png`·`d-debug.png`는 이전 시각(03:58~03:59) 캡처 | 최종 캡처 스크립트 경로·상태 진입을 고쳐 `d02`~`d08` 전체를 동일 빌드로 다시 촬영하고 `d-debug.png` 제거 |
| `mockups/out/final/a02c-trips-vehicle.png` | 코드(`TripListPage.tsx:788-824`, 04:09)에는 기록 없는 구간 `[요청]`/`[넘기기]` 버튼이 있으나, 캡처(04:14)에는 버튼·`넘김` 문구가 모두 미노출 | `[추측]` 캡처에 쓰인 빌드/번들이 최신 코드 이전인지 확인하고, 버튼이 정상 노출된 상태에서 재검증 |

### 보통

| 위치 | 문제 | 고치는 방법 |
| --- | --- | --- |
| `server/internal/rules/rules.go:644-647,663-666,849-852`, `web/src/api/rules.ts:538-550,678` | 17장 §3.2는 타 운행 `DUPLICATE_PHOTO`·`DUPLICATE_TRIP`·개인차량 `EXIF_MISMATCH`를 `check`로 정의하나 서버는 `mismatch`, 프론트 mock은 `DUPLICATE_PHOTO`를 둘 다 `check`·`EXIF_MISMATCH`를 `mismatch`로 구현 | 서버·mock 모두 17장 §3.2대로 `check`로 통일(같은 운행 동일 사진은 기존 `400 SAME_PHOTO` 저장 거부 유지) |
| `server/internal/rules/rules.go:702-707,713-720,730-742` | 17장 §3.2는 앞 운행보다 작은 값을 `mismatch`로 정의하나 코드는 1km 이하 역전을 `check`로 강등하고 `ODO_ORDER`도 항상 `check` | 기준 문서에 1km 허용 오차를 명시하거나, 문서대로 `ODO_BACKWARD`·`ODO_ORDER`를 `mismatch`로 통일 |
| `server/internal/rules/rules.go:202-206` | `usualMedian`이 `gap = abs(tStart - oStart)`를 써서 과거 운행 판정에 **미래 180일 운행**이 표본으로 섞임 | `oStart`가 `tStart` 이전 180일 이내인지 단방향 비교(`tStart.Sub(oStart) >= 0 && <= UsualWindow`)로 수정 |
| `server/internal/api/organize.go:115-122`, `web/src/pages/driver/TidyPage.tsx`, `web/src/api/types.ts:469-476` | 17장 §4는 정리하기에서 출발·도착 일시 수정을 요구하나 API 입력과 UI 모두 미구현(`TimeEdit.tsx`는 미사용) | `organizeInput`·`OrganizeItem`·`TidyPage`에 `startedAt`/`endedAt` 편집과 시간 검증 추가 |
| `server/internal/api/dispatch.go:25,333,508`, `server/internal/rules/rules.go:333-344`, `server/internal/api/overview.go:356,360`, `web/src/format.ts:45-47` | 지연 기준 3중 불일치: `dispatch`는 당일 18:00/예약종료 즉시 `late`, `rules`는 익일 00:00/예약종료+30분 `OPEN_TOO_LONG`(취소 예약 미필터) | 지연 판정 단일 헬퍼로 통합(17장 §7 가정 기준 30분 유예 여부·18:00 반납 예정 통일, 취소 예약 제외) |
| `web/src/api/ops.ts:463-464`, `server/internal/api/stats.go:383-404` | `clampToToday(query)` 결과를 버리고 원본 `query.from`/`to`를 전송하며, 서버도 `to`를 오늘로 자르지 않아 당월 가동률 분모에 미래 평일 포함 | `ops.ts`에서 `q.from`/`q.to`를 보내고, 서버 `stats`도 `to`를 오늘(KST) 이하로 제한 |
| `web/src/pages/admin/StatsPage.tsx:79-93,314-317`, `web/src/pages/admin/TripListPage.tsx:123` | 통계 `전체` 보기에서 개인차량 행 클릭 시 URL에 `kind`가 빠져 `TripListPage` 기본값(`corporate`)으로 열려 빈 목록 표시 | `buildTripsUrl`에 `kind: v.kind` 전달 |
| `web/src/pages/admin/ReservationsPage.tsx:476-483` | `findTripForReservation`의 마지막 폴백이 같은 차량의 임의 `in_use` 운행을 연결해 과거·취소·미래 예약이 타인 운행과 묶일 수 있음 | 차량 기준 무제한 `in_use` 폴백 제거(`tripId`·`reservationId` 일치만 허용) |
| `web/src/pages/admin/VehiclesPage.tsx:470-486,506-509` | 차량 수정 시 `Promise.all` 부분 저장, 생성 후 `updateFleet` 실패 시 재시도 `PLATE_EXISTS`, 삭제 실패 시에도 모달 닫힘 | 단일 API로 묶거나 생성 후 재시도 시 `updateVehicle` 전환, 삭제 실패 시 모달 유지 |
| `web/src/pages/admin/TripDetailPage.tsx:1011,1025-1035` | 본문 사진에는 오버레이가 없으나 사진 확대 모달에 `[읽은 자리 보기]` 체크박스가 남아 17장 §2.3("사진 위에는 아무것도 그리지 않는다") 위반 | 확대 모달의 `showReadBox` 체크박스와 `OdoPhoto`의 `box` 전달 제거 |
| `server/internal/api/export.go:543,578-580`, `server/internal/api/stats.go:282-284`, `web/src/pages/more/MyRecordsPage.tsx:107,339`, `web/src/pages/admin/ExportPage.tsx:174` | `Unconfirmed`는 정상·`info` 포함 미확인 전체이고 `Review.Waiting`은 `check`/`mismatch`만 집계해, `MyRecordsPage`("확인하지 않은 운행")와 `ExportPage`("확인 안 한 N건") 숫자가 서로 다른 의미 | 용어와 필드를 `unconfirmedAll`(전체 미확인)과 `waiting`(확인 대기)로 분리하고 UI 문구 통일 |
| `server/internal/api/export.go:237-239,353-357,560-570,654-675` | `exportPreview`의 `Trips`/`Review`/`Gaps`는 `scopeTrips`, `Count`/`TotalKm`는 `b.trips` 기준이라 수치가 어긋나며, 시트별 `Waiting`에 엑셀에서 제외된 미도착·값 없음 운행 포함, 검토 엑셀 `GapKm`은 5km 이하·음수까지 합산 | 미리 보기 집계 기준과 `GapKm` 5km 임계치를 `ledger`/`overview`와 일치시킴 |
| `server/internal/api/vehicles.go:245-280`, `server/internal/api/reservations.go:259-265,349-360,491-541` | `deleteVehicle`이 예약 없는 `in_use` 운행 차량 삭제를 허용하고, 예약 생성·조회·수정에 `kind == "corporate"` 검증 누락(개인차량 예약 가능) | `deleteVehicle`에 진행 중 운행 검사 추가, 예약·가용성 조회에서 법인차량 여부 및 정비 상태 검증 |
| `server/internal/api/trips.go:1154-1215`, `server/internal/api/organize.go:541-546`, `server/internal/api/record_requests.go:131-132` | 관리자 `patchTrip`은 취소 운행 수정을 막지 않고(`startOdo`/`endOdo`/`employeeId` 외 수정 불가), `patchTripDriver`는 `stops` 변경 후 재판정/확인 해제를 안 하며, `record_requests`는 무관한 편집만으로 요청을 해소 처리 | 취소 운행 수정 차단·필요 필드 확장, `patchTripDriver`에 `reopenIfFlagged`·`rejudgeNext` 호출, 요청 해소 조건을 대상 필드 변경으로 한정 |
| `server/internal/api/dispatch.go:441-444,525,663`, `server/internal/api/ledger.go:307-314` | `dispatch`가 `gapAcks` 처리 구간을 `gaps`에 남기고 `EndOdo == nil`·`EndReading == pending` 운행을 `returned`로 오표시, `ledger`는 `inUse`/`missing`/`unackedGaps`가 있어도 `Waiting == 0`이면 `done` 반환 | `gapAcks` 제외, `EndReading == pending` 분기 수정, `ledger` `done` 조건에 `inUse == 0 && missing == 0 && unackedGaps == 0` 추가 |
| `server/internal/api/overview.go:125-136`, `server/internal/api/stats.go:219,274,280`, `server/internal/api/stats.go:114-122` | `ODO_REVERSED` 음수 거리가 합계·유류비에서 차감되고, `BusinessDays`에 기간 상한이 없어 극단적 연도 입력 시 CPU 부하 위험 | 음수 거리는 `0` 클램프(또는 집계 제외), `from~to` 최대 조회 기간 상한(예: 1년) 적용 |
| `server/internal/api/views.go:275-326`, `server/internal/api/trips.go:751-767` | `rejudgeNext`가 타 차량 `DUPLICATE_PHOTO`·`USUAL_FAR`·3자 `TIME_OVERLAP`을 재판정하지 않고, `closePrevious`가 `o.StartedAt < t.StartedAt` 조건 없이 역방향 `CloseBlock` 기록 가능 | 영향받는 운행 전체 재판정(또는 조회 시 동기화) 및 `closePrevious`에 시각 선후 조건 추가 |
| `web/src/pages/admin/DispatchPage.tsx:284-286`, `web/src/pages/admin/TripDetailPage.tsx:517-519,972-977` | 배차 새 예약에서 종료 <= 시작일 때 잘못된 문구(`MSG.FLD_05`, 지난 시간 불가) 표시; 운행 상세 경비 합계에서 `holidayPay` 누락 | `MSG.FLD_04`(반납 일시 순서 안내)로 수정하고 `holidayPay`를 경비 합계·행에 포함 |
| `web/src/pages/driver/StartPage.tsx:106-107`, `web/src/pages/driver/EndPage.tsx:134-135`, `web/src/pages/driver/Extras.tsx:196-358` | `cap.reading.attach()`를 저장 응답 후에 불러 타임아웃 경쟁 가능; `FuelSheet`가 `Extras.tsx`와 `more/FuelSheet.tsx` 두 벌로 갈려 재촬영 값 갱신·오류 처리 불일치 | `attach()`를 요청 직전 호출(실패 시 detach), `FuelSheet`를 단일 컴포넌트로 통합 |
| `server/internal/api/fleet.go:128,145-152,294-322`, `server/internal/fleet/fleet.go:200-208,224-227,311` | 주유 영수증 AI 추출값(`AiLiters`/`AiAmount`) 미저장; 과거 운행 없는 정비 기록에 현재 `LastOdo` 주입 및 검사 만료+31일 자동 이월로 경고 소실; 전기차 판별 목록(테슬라 등) 누락 | 영수증 AI 원값 저장, 과거 정비 기록에 `v.LastOdo` 대입 금지, 미수검 만료 유지, EV 판별 보완 |
| `server/internal/api/server.go:101-103`, `server/internal/api/photos.go:663-676,713` | 비-`*apiError` 원문(`%v`)이 응답에 노출; `importPhotos`가 `vehicleId`/`side` 미검증 및 200MB 오류에 "10MB" 표시; `getPhoto`에 `UploadDir` prefix 방어 검증 없음 | 내부 오류는 일반 문구로 치환해 로그만 남기고, `importPhotos` 검증·문구 수정 및 `filepath.Rel` 탈출 검사 추가 |
| `mockups/out/final/a03-export.png` | 미리 보기 표 오른쪽 `주유(ℓ / 금액` 열이 잘리고 스크롤 단서가 없으며, `확인 안 한 9건` 합계가 왼쪽 시트 대기 건수 합(7건)과 불일치(진행 중/미도착 2건 누락) | 표 가로 스크롤 표시·열 폭 조정, 안내 문구와 시트 목록 대기 건수의 집계 범위를 일치시킴 |
| `mockups/out/final/a01-dispatch.png` | 전일 지연·새벽 반납(`02:32`/`03:24`) 막대가 `07:00` 칸에 좁은 점·화살표로만 뭉개져 누구인지 식별 불가, 범례 7종 중 `운행 중`/`미출발` 파란 테두리가 유사 | 시간표 범위 밖 운행은 왼쪽 화살표 라벨(이름·지연)로 표시하고, 미출발은 중립 회색 점선으로 구분 |

### 낮음

| 위치 | 문제 | 고치는 방법 |
| --- | --- | --- |
| `server/internal/store/store.go:41,74-93,121-138` | SQLite DSN 미이스케이프, 단일 손상 JSON으로 전체 로드 실패, `NextID`가 삭제된 최신 ID 재사용 가능 | URI 이스케이프 적용, 시퀀스 테이블로 ID 단조 증가 유지 |
| `server/internal/api/vehicles.go:115-118,205,338-343`, `server/internal/api/trips.go:330,601`, `server/internal/api/geo.go:19-26` | 관리자 차량 번호 `plateRe` 미검증, `createVehicle` 200 반환(타 생성 201), `FuelRatePerKm` 상한 없음, 위경도 범위·NaN 미검증 | `plateRe`·201·단가 상한·좌표 범위/NaN 검사 추가 |
| `server/internal/api/stats.go:213-215`, `server/cmd/logbook-replay/main.go:434-438` | `stats.go`의 `BusinessRatio = 1` 하드코딩(`excel/review.go`와 정의 불일치), `logbook-replay`가 `info`를 `check`에 합산 | 업무 비율 정의 통일, `logbook-replay`에 `LevelInfo` 분리 |
| `server/internal/ai/ai.go:41-61,170-177,215-217`, `server/internal/ai/providers.go:98-109,215-229` | 미사용 `Usage`/`PromptVersion` dead code 잔존, `{`~`}` 단순 슬라이스 파싱, `OTHER`+`high`의 무조건 `ODO` 승격 | 미사용 `Usage` 제거(또는 `odo-eval` 전용 이동), JSON 코드블록 우선 파싱 및 승격 보수화 |
| `server/internal/geo/geo.go:29,39-40,87,110-123,235`, `server/internal/erp/erp.go:122-126,162-172,249-253` | 캐시 맵 무제한 누적, 응답 `io.LimitReader` 누락, 카카오 `ResultCode` 미검사, ERP `json.Valid`만 통과 시 `connected` 오표시, 동명이인 누락 | 캐시 TTL/크기 제한, 응답 상한, `ResultCode`·`Unmarshal` 검사, ERP ID 기준 병합 |
| `server/internal/excel/personal.go:106-120,186-198`, `server/internal/excel/logbook.go:150-183,228` | 개인차량 80행 초과 시 드롭다운·인쇄 영역 미확장, 주유량 소수 1자리 반올림, XLSX 문자열 선두 `=`/`+`/`-`/`@` 미방어 | 데이터 유효성 범위 확장, 소수 정밀도 유지, 외부 재임포트 대비 수식 접두사 정책 확인 |
| `server/internal/api/trips.go:576` | 동일 사진 비교가 SHA-256 완전 일치만 검사해 재압축·EXIF 제거 사본은 통과 | 필요 시 지각 해시(pHash) 보조 검토 `[추측]` |
| `server/internal/api/dispatch.go:246`, `ledger.go:422`, `record_requests.go:354,392`, `erp.go:224,299` | GET 핸들러가 DB에 쓰기(요청 갱신·ERP 캐시 저장) 부수효과 수행 | 갱신 작업을 백그라운드 루프 또는 쓰기 엔드포인트로 분리 |
| `server/internal/api/server.go:206`, `web/src/pages/admin/MaintenancePage.tsx`, `web/src/components/TimeEdit.tsx`, `web/src/messages.ts:590-594,624` | 17장 메뉴에 없는 `POST /api/admin/import` 라우트와 미사용 컴포넌트·문구·`TripCheck.Level` 주석(`domain.go:172`) 잔존 | 미사용 파일·키 제거, `import`는 개발 환경 한정 또는 문서화 |
| `web/src/pages/admin/TripListPage.tsx:183-236,1364`, `TripDetailPage.tsx:202-232,485,1168`, `DispatchPage.tsx:515-532`, `ReserveNewPage.tsx:202-213,336-378` | 요청 시퀀스 가드 미적용, `tab=list` 시 `onTripsChanged` 구독 누락, 사용자 지정 기간에서 일괄 확인 모달이 월 라벨만 표시 | 요청 시퀀스 `ref` 가드·구독·기간 라벨 통일 |
| `web/src/pages/admin/AdminLayout.tsx:193`, `VehiclesPage.tsx:594`, `flowFixtures.ts:2775` | 배차·정비 뱃지 `sr-only`가 `, 확인 필요 N건`으로 고정, 정비 요약이 `info` 포함(사이드바와 불일치), mock 장부 `mismatchCount`가 확인 완료 포함 | 뱃지별 스크린리더 문구 분리, 요약·mock 카운트를 `check`/`mismatch` 미확인 기준으로 통일 |
| `web/src/pages/driver/HomePage.tsx:283,289`, `SelectPage.tsx:120-125,181` | 출발·도착 정상 흐름이 셔터 포함 **4탭**(17장 목표 3탭 초과), `SelectPage` 차량 변경 시 `project`/`returnDate` 미초기화 | 도착 `[도착 기록]`에서 카메라 즉시 오픈 검토, 차량 변경 시 파생 상태 초기화 |
| `web/src/pages/reserve/reserveHelpers.tsx:65-72,103-120`, `web/src/pages/admin/VehiclesPage.tsx:250-261`, `StatsPage.tsx:146,187,611` | 예약 헬퍼가 로컬 타임존 사용, 차량 목록 N+1 정비 호출, `role="radio"`에 잘못된 `aria-selected` 사용 | KST 고정 포맷 헬퍼 공용화, 정비 요약 단일 API화, `aria-checked`로 수정 |
| `web/src/pages/admin/SettingsPage.tsx` (`a06-settings.png`), `server/internal/domain/domain.go:583-597` | 17장 §2.6 "판정 기준값" 중 `LongTripDailyKm`만 노출되고 `5km`·`110km/h`·`40%+15km` 등은 하드코딩 | 조정 가능한 기준값 범위를 17장 §2.6과 맞춰 노출하거나 문서에서 축소 |
| `mockups/out/final/d-debug.png`, `web/src/pages/driver/OdoCapture.tsx` (`d03-start.png`) | `d-debug.png` 잔재 파일과, `d03-start.png` 사진 칸에 계기판 대신 3D 마스코트가 삽입됨(코드상 `Mascot`은 `HomePage.tsx:213` 한 곳뿐) | `d-debug.png` 삭제 및 테스트/시연 사진 fixture 교체 |

---

## 1. 과제 필수 기능 및 관리자 확인 상황 점검

기준: `docs/archive/hackathon/session-2-vehicle-log.md`, `docs/plan/01-problem.md` §1.1·1.2, `docs/plan/17-final-scope.md`.

### 1.1 직원 모바일 필수 기능

| 항목 | 상태 | 코드 위치·근거 |
| --- | --- | --- |
| 차량 선택(법인 목록, 개인 직접 등록) | 있음 | `server/internal/api/server.go:153,158`, `fleet.go:41-99`, `web/src/pages/driver/SelectPage.tsx` |
| 사용자 입력(운전자 선택) | 있음 | `server/internal/api/server.go:146`, `web/src/pages/driver/LoginPage.tsx:41-55` (역할 필드·서버 인증 없음) |
| 출발·도착 사진 등록(카메라·파일) | 있음 | `server/internal/api/server.go:169,175-176`, `StartPage.tsx`, `EndPage.tsx`, `OdoCapture.tsx` (`SelectPage.tsx:181` 첫 진입은 카메라 우선) |
| 값 확인과 수정(사진 값·최종 값) | 있음 | `server/internal/api/trips.go:580-588,864-866`, `StartPage.tsx:94`, `EndPage.tsx` (`0`/음수 파서 방어 미흡) |
| 출발지·목적지 입력 | 부분 | 목적지·경유지는 `TidyPage`/`EndPage` 구현, 출발지 입력은 `StartPage.tsx:96`에 없어 `origin: ''` 고정(다녀온 기록·개인 구간만 보유) |
| 목적·프로젝트 선택(API 제공) | 부분 | `server/internal/api/server.go:150`, `SelectPage.tsx:323`(접힌 영역)·`PersonalPage.tsx:622`·`ReserveNewPage.tsx:744`에만 있고 `EndPage`·`TidyPage`·관리자 새 예약(`DispatchPage.tsx:299`)에는 없음 |
| 출발·도착 일시 수정(17장 §4) | 부분 | `FillPage`(`endedAt`), `QuickTripPage`(`startedAt`)만 가능. `TidyPage`·`organizeInput`(`server/internal/api/organize.go:115-122`) 미구현 |
| 주유 입력(직접·영수증 AI, 선택) | 부분 | `server/internal/api/fleet.go:104-155`, `driver/Extras.tsx:196-358`, `more/FuelSheet.tsx` (두 벌 분기·`AiLiters`/`AiAmount` 미저장) |
| 개인차량 경비(유류비·통행료·촬영 시각) | 있음 | `server/internal/api/trips.go:46-56`, `rules.go:841-854`, `PersonalPage.tsx` (실서버에서 구간 좌표 미전송으로 `ROUTE_FAR` 미발동) |
| 법인차량 예약(조회·등록·변경·취소·중복 방지) | 있음 | `server/internal/api/server.go:155,213-217`, `reservations.go:143-541`, `Reserve*Page.tsx` (`kind == "corporate"` 검증 누락) |

### 1.2 웹 필수·선택 기능

| 항목 | 상태 | 코드 위치·근거 |
| --- | --- | --- |
| 첫 화면 사원·관리자 나눔 | 부분 | `web/src/pages/driver/LoginPage.tsx:41-55` UI는 분리됐으나 서버 인증·역할 검사 및 로그아웃 정리 없음(`AdminLayout.tsx:237`) |
| 사원 개인차량 목록·엑셀·예약 | 있음 | `web/src/pages/more/MyRecordsPage.tsx`, `exportMine.ts`, `Reserve*Page.tsx` |
| 관리자 차량 등록·조회·수정·삭제 | 있음 | `server/internal/api/vehicles.go:176-280`, `web/src/pages/admin/VehiclesPage.tsx` (`in_use` 덮어쓰기 결함) |
| 관리자 운행 AI 거리 추출 | 있음 | `server/internal/api/photos.go`, `server/internal/ai/ai.go` (파서 음수/다중숫자 버그) |
| 관리자 확인 여부 표시·처리 | 있음 | `server/internal/api/trips.go:1247-1363`, `TripListPage.tsx`, `TripDetailPage.tsx` |
| 관리자 법인/개인·차량·사용자·기간 조회·수정 | 부분 | 조회·필터 구현(`TripListPage.tsx`, `trips.go`). `patchTrip`(`trips.go:1156-1160`)은 `startOdo`/`endOdo`/`employeeId`만 수정 가능 |
| 양식 엑셀 출력(법인·개인·검토용) | 있음 | `server/internal/api/export.go:691-724`, `server/internal/excel/*`, `ExportPage.tsx` (`cache.go` 중복 `t=` 위험) |
| 관리자 예약 현황·취소 | 있음 | `server/internal/api/dispatch.go:220`, `reservations.go:446`, `DispatchPage.tsx`, `ReservationsPage.tsx` |
| 선택: 정비 주기 알림·차량 운영 현황 | 있음 | `server/internal/api/fleet.go:179-477`, `stats.go`, `VehiclesPage.tsx`, `StatsPage.tsx` |

### 1.3 관리자 확인 상황 4가지

기준 문서에 "관리자 확인 상황 4가지"라는 고정 목차는 없어, `17-final-scope.md` §2.2~2.5·§3.3의 핵심 4장면 `[추측]` 기준으로 확인했습니다.

| 상황 | 상태 | 코드 위치·근거 |
| --- | --- | --- |
| 배차 지연·미반납 확인·요청 | 부분 | `server/internal/api/dispatch.go:333,508`, `DispatchPage.tsx`, `ReservationsPage.tsx` (유예 없는 지연 판정·시간표 `07:00` 뭉개짐) |
| 운행 기록 이상 판정·확인(역전·수정·직접입력·중복·실패) | 있음 | `server/internal/rules/rules.go:623-896`, `TripListPage.tsx`, `TripDetailPage.tsx` (등급 오분류 5건 존재) |
| 기록 없는 구간(5km 초과) 확인·요청·넘기기 | 부분 | `server/internal/api/ledger.go:453`, `TripListPage.tsx:788-824` (`a02c` 캡처본에 버튼 미노출, `dispatch` `gapAcks` 미제외) |
| 과태료·사고 시 운전자 찾기 | 있음 | `server/internal/api/who_drove.go:114`, `web/src/pages/admin/WhoDroveModal.tsx` (`a10` 입력칸 중복 개선 필요) |

참고로 `17-final-scope.md` §3.3의 **거리 검증 4가지** 상태: ① 사진 대조(있음, `rules.go:760-784`) ② 앞뒤 운행 연속성(있음, `rules.go:692-720`) ③ 평소 거리 비교(있음, 단 미래 180일 포함 버그 `rules.go:202-206`) ④ 시간·속도 한도(있음, 단 문서 미명시 `300km` 추가 기준 `rules.go:33-38,818-829`).

---

## 2. `17-final-scope.md` 대비 불일치 및 제거 기능 잔재

### 2.1 판정 3등급(`mismatch` / `check` / `info`) 숫자 집계

- **정상 제외 확인**: `rules.LevelOf`(`server/internal/rules/rules.go:559-570`, `web/src/api/rules.ts:307-311`), `ReasonSummary`(`reason_word.go:13-28`), `summarizePeriodTrips`(`overview.go:158-167`), `stats.go:205-212`, `export.go:658`, `reopenIfFlagged`(`trips.go:1233-1243`)는 모두 `info`를 확인 대기·담당자 숫자에서 제외함.
- **불일치 지점**: `export.go:578-580`과 `stats.go:282-284`의 `Unconfirmed`, `MyRecordsPage.tsx:107`은 정상·`info` 포함 미확인 전체를 집계해 `Review.Waiting`과 의미가 다름. `VehiclesPage.tsx:594` 정비 요약은 `info` 포함, `flowFixtures.ts:2775` `mismatchCount`는 확인 완료 포함, `logbook-replay/main.go:434-438`은 `info`를 `check`에 합산함.
- **등급 오분류**: 타 운행 `DUPLICATE_PHOTO`(`rules.go:645`)·`DUPLICATE_TRIP`(`664`)·`EXIF_MISMATCH`(`850`)가 문서(`check`)와 달리 `mismatch`. `ODO_BACKWARD`(1km 이하, `703-707`)와 `ODO_ORDER`(`736-740`)는 문서(`mismatch`)와 달리 `check`.

### 2.2 지웠다고 한 기능 잔재 (§6)

| 제거 항목 | 잔재 여부 | 확인 결과(`파일:줄`) |
| --- | --- | --- |
| 차량별 마감·해제·잠금 | 없음(주석·호환 잔재) | 라우트·DB·UI 없음. `api/fixtures.ts:422,478` 주석, `api/flow.ts:602` 구상태 매핑만 잔존(`adminCloseTrip`은 미도착 강제 마무리 기능) |
| 기록 없는 구간 사유 필수 | 없음 | `server/internal/api/ledger.go:453` 사유 선택 허용(`adminCloseTrip` `organize.go:395-397`은 사유 필수 유지) |
| 차 상태 읽기(연료·주행 가능 거리·경고등) | 없음 | AI 스키마·프롬프트·도메인·화면 제거 완료(`displayRead == "RANGE"`는 오촬영 판별용) |
| 사진 읽기 점검 화면·AI 호출 기록 집계 | 부분 잔재 | 화면·DB 집계 없음. 단 `eval=1` 메타 응답(`photos.go:71-86,299-324`), 미사용 `ai.Usage`(`ai.go:41-61`, `providers.go:98-109,215-229`), `POST /api/admin/import`(`server.go:206`), `TripDetailPage.tsx:1011,1025-1035` 읽은 자리 보기 체크박스 잔존 |
| 법인 경로 대조(카카오/OSRM) | **활성 잔재** | `main.go:59,82`, `route.go:27-30,35-136`, `trips.go:891,956`, `rules.go:856-858,1173-1196`, `excel/review.go:75,370`, `api/geo.go:18-36` |
| 독립 메뉴 "차량별 장부"·"월말 제출" | 없음 | `/admin/ledger`·`/admin/reservations`·`/admin/maintenance` 모두 `web/src/pages/admin/routes.tsx:39-45`에서 리다이렉트 |
| 미출발 경고색·연비 대조·아침 점검표·반납 사진·주간 보기·단축키 | 없음 | UI·규칙·CSS에서 확인되지 않음(`prompt.txt`의 "연비"는 오인식 방지 제외어뿐) |

### 2.3 기타 17장 어긋남

- **마스코트·아이콘**: 코드상 `Mascot`은 `HomePage.tsx:213` 한 곳뿐이며 `lucide-react`만 사용. 다만 사이드바/로그인에 자동차 일러스트 `BrandMark`(`mark.png`)가 쓰이고, `d03-start.png` 사진 칸에 3D 마스코트가 오삽입됨.
- **엑셀 받기**: 파일 이름·칸 목록·양식 설명 미노출 준수. 단 17장 §2.4에 없는 `확인 완료만` 체크박스(`ExportPage.tsx:253-261`)가 있으며 `검토용 목록 받기`가 같은 탭 묶음 안에 놓임.
- **미사용 설정 항목**: 17장 §2.6 판정 기준값 중 `LongTripDailyKm`만 노출되고 `5km`·`110km/h`·`40%+15km` 등은 코드 상수.

---

## 3. 실무 사용성 점검 (`mockups/out/final/*.png`)

관리자 `1440` (`a00~a10`) 및 직원 `390` (`d00~d08`) 화면 그림 전체를 확인했습니다. 공통적으로 유리 패널(`#EDF1F6` + 반투명 흰색)은 `docs/design-guide.md` 기준과 맞으나, 빈 영역이 큰 카드 높이·표 옆 과다 여백·중복 정보·3D AI풍 마스코트 크기가 눈에 띕니다.

### 3.1 관리자 화면 (1440px)

#### `a00-login.png` (참고: 관리자 로그인)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 줄이기 | 이름/팀 검색창 | 관리자가 2명뿐이라 검색창이 과함. 일정 인원(예: 8명) 이하일 때 숨김 |
| 고치기 | 검색 placeholder `"예: 한서진, 영업"` | 관리자 탭에서는 `"예: 박민재, P&C"`로 탭별 예시 분기 |

#### `a01-dispatch.png` (배차 현황 · 시간표)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 없애기 | 하단 `오늘 처리할 일` 중복 표 | 오른쪽 `지금` 열과 같은 내용·버튼이 두 번 나옴. 한곳으로 합치거나 미처리 3건 이상일 때만 접힌 요약으로 축소 |
| 줄이기 | 상단 4개 대형 요약 카드 | 17장 §2.2처럼 한 줄 요약 스트립으로 낮춰 시간표 노출 면적 확보 |
| 줄이기 | 하단 범례 7종 | 실제 빈도 높은 상태 위주로 줄이고, `미출발`은 `운행 중` 파란 테두리와 다른 중립 회색 점선으로 구분 |
| 고치기 | `07:00`에 뭉개진 지연·새벽 반납(`02:32`/`03:24`) 막대 | 점·화살표만 남아 식별 불가. 범위 밖 운행은 이름·지연 시간이 보이는 왼쪽 배너형 막대로 표시 |
| 고치기 | `한서진 → 판교...` 말줄임 | 2시간 이하 막대는 도착지 우선 또는 호버 툴팁 제공 |
| 고치기 | `카니발 34나5678` `도착지 없음` 주황색 | `info` 항목이므로 경고색 대신 중립 글자 사용 |

#### `a02-trips.png` (운행 기록 · 확인할 것)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 없애기 | `주행거리`·`이유`·`확인` 열 중복 문구 | `스타리아`·`아이오닉 5`의 `운행 중`, `레이`의 `도착 기록 없음`이 두 열에 반복됨. 한 열에만 표기 |
| 줄이기 | 표 아래 빈 유리 카드 영역 | 행이 9건뿐인데 카드가 화면 끝까지 늘어나 빈 공간이 약 35% 차지. 내용 높이 또는 적절한 `min-height`로 축소 |
| 고치기 | `[확인 처리]`·`[기록 요청]` 미노출 | 체크 전에도 비활성 버튼 또는 안내 문구로 일괄 처리 동선을 드러냄 |
| 고치기 | 탭 `확인할 것 9` vs `법인차량 9 \| 개인차량 2` | 개인차량 2건이 전체 대기 수 `9`에 포함되지 않은 것처럼 보여 혼란스러움. 합계(`11`) 또는 탭별 범위 명시 |

#### `a02b-trips-all.png` (운행 기록 · 전체)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 줄이기 | 상단 월 선택기 + 하단 날짜 입력 2칸 | 기간 제어 수단이 두 줄로 겹침. 월 이동 시 날짜 입력값을 동기화하거나 하나로 통합 |
| 고치기 | `YYYY-MM-DD ~ YYYY-MM-DD` 영문 placeholder | `시작일 ~ 종료일` 또는 실제 선택된 해당 월 날짜(`2026-12-01 ~ 2026-12-31`) 표시 |
| 고치기 | `확인` 열 용어 불일치(`완료`/빈칸/`운행 중`) | 정상 확인은 `확인`, 미확인은 `-`, 운행 중은 상태 열에만 표시해 열 의미 단일화 |
| 고치기 | `확인 완료 9/22` vs `확인할 것 9` | 기준 차이를 `자동 정상 N · 대기 9` 등으로 짧게 설명 |

#### `a02c-trips-vehicle.png` (운행 기록 · 차량별)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 없애기 | 하단 빈 공간 뒤 외따로 떨어진 `개인차량 보기` | 차량 목록 상단 탭(`법인 | 개인`)으로 올려 발견성 개선 |
| 고치기 | 노란 `기록 없는 구간` 행의 `[요청]`·`[넘기기]` 미노출 | 캡처 빌드가 최신 `TripListPage.tsx:788-824`를 반영하는지 확인 후 오른쪽에 버튼 두 개 노출 보장 |
| 고치기 | `상태·이유` 열에 배지만 있고 이유 없음 | `K5` 두 번째 행(42km, 평소 약 25km, 기록 없는 구간)처럼 복수 사유가 있으면 `확인 필요 · 구간 43km 외 1` 등으로 사유 표기 |
| 고치기 | 완료 행 확인 여부 표시 부재 | `확인 1/2`인데 첫 행은 `-`만 보여 어느 줄이 확인 완료인지 알 수 없음. `확인` 배지 또는 체크 표시 추가 |

#### `a03-export.png` (엑셀 받기)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 줄이기 | 미리 보기·시트 목록 아래 큰 빈 패널 | 행 수에 맞춰 카드 높이 조정 |
| 고치기 | `주유(ℓ / 금액` 오른쪽 열 잘림 | 가로 스크롤바/그라데이션 그림자 cue 제공 또는 기본 열 너비 축소 |
| 고치기 | `검토용 목록 받기`가 탭 묶음 안에 배치 | 17장 §2.4대로 양식 탭 2개 밖 옆에 보조 버튼으로 분리(즉시 다운로드인지 탭 전환인지 혼란 해소) |
| 고치기 | `확인 안 한 9건` vs 시트 대기 합 `7`(3+2+1+1) | 미도착/제외 건이 합계에 섞인 점을 표시하거나 시트 대기 합과 일치시킴 |

#### `a04-vehicles.png` (차량·정비)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 없애기 | 상단 오른쪽과 하단 푸터에 중복된 `총 12대 · 운행 중 3대` | 한 곳만 유지하고 푸터의 무의미한 `-` 셀 제거 |
| 고치기 | `반납 지연` 배지 노란색(`#FEF3C7`) | `a01`·`a08`은 빨간색(`#FEE2E2`). 전체 화면에서 지연 상태 색 통일 |
| 고치기 | 수정·삭제 진입 단서 없음 | 행 오른쪽 `>` 셰브런 또는 `[수정]` 아이콘 추가 |

#### `a05-stats.png` (통계)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 없애기 | 장식용 `비중` 둥근 진행 바(AI 대시보드풍) | 11열 과밀 표를 줄이고 숫자·간단한 비중(%)만 표시 |
| 줄이기 | 11열 스프레드시트(`비용 합계`·`법인카드`·`개인카드`·`출퇴근 비율`) | 과제 밖 `출퇴근 비율`을 분리·축소하고, 법인/개인 탭에 맞는 열만 표시 |
| 줄이기 | 오른쪽 상단 긴 집계 기준 문장 | `12월 · 끝난 운행 · 영업일 15일`처럼 짧게 축약 |
| 고치기 | `총 주행거리 1,486km (20건)` vs `a02b` 끝남 22건 | 거리 없는 완료 2건 제외 사실을 툴팁 또는 `20/22건`으로 명시 |

#### `a06-settings.png` (설정)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 줄이기 | 비대칭 2열 카드 배치(왼쪽 1장, 오른쪽 2장) | 단일 세로 열(최대 720px)로 정리해 빈 좌하단 공백 제거 |
| 고치기 | `항상 / 조건부 / 최소` 설명 부재 | 선택된 옵션 아래 한 줄 설명만 표시해 동작 차이 전달 |
| 고치기 | 17장 §2.6 판정 기준값 누락(`110km/h`·`5km` 등) | 변경 가능 항목을 문서와 일치시키거나 문서 범위를 현재 2항목으로 확정 |
| 고치기 | 비활성 `저장` 버튼의 흐린 파랑 | 디자인 기준대로 `#E1EAFB` 배경 / `#526174` 글자로 명확히 구분 |

#### `a07-old-ledger.png` (구 `/admin/ledger` 리다이렉트)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 고치기 | `a02c-trips-vehicle.png`와 동일 | 리다이렉트 정상 동작 확인. `a02c` 개선안(`요청`/`넘기기` 노출 등) 동일 적용 |

#### `a08-list.png` (배차 현황 · 예약 목록)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 줄이기 | `반납 예정(15:00) 1일 지남` / `12.19 귀가 예정 지남` | 같은 지연 상태를 한 문구 형식으로 통일 |
| 고치기 | 요약 `운행 중 2건 · 대기 7건 · 반납 지연 2건` | `a01`(`운행 중 1`)과 집계 기준 불일치, 과거 `미출발` 3건이 `대기 7건`에 섞임. `오늘 예정`과 `지난 미출발` 분리 |
| 고치기 | `YYYY-MM-DD ~ YYYY-MM-DD` placeholder | 한국어 라벨(`시작일 ~ 종료일`)로 교체 |
| 고치기 | `예약됨` 행의 `[취소]` 단서 부재 | 행 클릭 가능 표시(`>`) 또는 인라인 `[취소]` 버튼 검토 |

#### `a09-detail.png` (운행 상세)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 없애기 | 상단 `[← 운행 기록]`과 `[×]` 닫기 중복 | 하나만 유지하고 `[< 이전 | 다음 >]`와 역할 분리 |
| 줄이기 | 사진 카드 상하 과다 여백 | 가로형 계기판 비율(`aspect-[4/3]` 등)에 맞춰 높이 축소 |
| 고치기 | 왼쪽 목록 선택 행 강조 없음 | 현재 열린 `카니발 34나5678`(12.18 12:00) 행을 `#D3E8FF`로 강조 |
| 고치기 | `최종 값` 입력칸 옆 저장 버튼 부재 | 값 변경 시 인라인 `[저장]` 또는 자동 저장 여부를 명확히 표시 |
| 고치기 | 사진 우상단 라벨 없는 `↻` 아이콘 | 회전인지 AI 재인식인지 구분 불가. 아이콘에 텍스트(`회전`) 또는 `aria-label`·툴팁 추가 |
| 고치기 | 목록 `판정` 열의 `운행 중` 혼재 | 진행 중 상태는 거리/상태 열에만 표시하고 판정 열은 비워 통일 |

#### `a10-who.png` (운전자 찾기 모달)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 줄이기 | 차량번호 텍스트 입력 + `전체 차량` 드롭다운 중복 | 17장 §2.5대로 검색 가능한 콤보박스 1개 + 일시 입력 1개로 단순화 |
| 고치기 | `일치 여부: 포함` 문구 | `그 시각 운행 중` 등 과태료 담당자가 즉시 이해하는 표현으로 변경 |
| 고치기 | 결과 행 클릭 이동 단서 부재 | 행 오른쪽 `>` 셰브런 또는 `상세 보기` 텍스트 추가 |

### 3.2 직원 모바일 화면 (390px)

#### `d00-login.png` (직원 로그인)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 줄이기 | 팀 헤더(`경영지원본부 › P&C팀`)와 우측 팀명 중복 | 우측 반복 팀명 생략 시 목록이 더 깔끔해짐 |
| 고치기 | 특이 잘림 없음 | 스크롤 안내 또는 자주 쓰는 이름 최근 목록 표시 검토 `[추측]` |

#### `d01-home.png` (직원 홈)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 줄이기 | 상단 대형 3D 클레이 마스코트(AI풍 과다 장식) | `clamp(96px,16dvh,140px)`로 첫 화면 1/3을 차지해 주요 CTA를 아래로 밀어냄. 크기 축소 또는 단색 미니멀 마크로 절제 |
| 줄이기 | `최근 운행`의 파스텔 3D 자동차 썸네일 | `그랜저`·`아반떼`가 같은 이미지로 AI 클립아트 인상. 17장 §4 원칙에 맞춰 단순 차량번호 중심 행으로 축소 검토 |
| 고치기 | `"다음 운행(31,168km)으로 마무리됐습니다."` | 차종·날짜가 없어 어느 운행인지 알기 어려움. `"아반떼(12/18) 도착 기록이 비어 있어요"`처럼 대상 명시 |
| 고치기 | `아반떼` 행 3줄 줄바꿈 vs `그랜저` 1줄 | 배지가 붙을 때 높이 불균형. 날짜·경로와 거리·배지 영역 폭 고정 |

#### `d02-select.png` (차량 선택 — **오캡처**)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 고치기 | 홈 화면이 오캡처되고 하단 탭 바가 중간 `최근 운행` 위에 겹침 | `SelectPage` 실제 진입 상태로 재캡처 필요(캡처 시 `position: fixed` 하단 바가 스크롤 페이지 중간에 찍힌 것으로 보임 `[추측]`, `driver.css:384`) |

#### `d03-start.png` (출발 계기판 — 구버전 03:58 캡처)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 없애기 | 사진 칸 안의 3D 마스코트 이미지 | 17장 §4("마스코트는 홈 인사 한 곳") 및 실무 이해 방해. 실제 계기판 예시 사진으로 교체 |
| 고치기 | 사진 없이 수기 입력 진입 경로 미노출 | 사진 촬영 실패·미보유 직원을 위해 보조 버튼 영역에 `[사진 없이 입력]` 동선 유지 확인 |
| 고치기 | 사진 위 우상단 확대 버튼(`⤢`) | 사진 영역 탭으로 확대를 열면 오버레이 아이콘 제거 가능 |

#### `d04` (도착 기록 — **파일 없음**)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 고치기 | `mockups/out/final/`에 `d04` 그림 누락 | 도착 촬영·값 확인·저장 화면(`EndPage`)을 최종 캡처 세트에 추가 |

#### `d05-tidy.png` (정리하기 — **오캡처**)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 고치기 | 홈 화면 오캡처 + 하단 탭 바 겹침 | `TidyPage` 진입 후 재캡처 및 17장 §4 출발·도착 일시 수정 UI 추가 여부 확인 |

#### `d06-my.png` (내 기록 — 구버전 03:59 캡처)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 고치기 | `"확인하지 않은 운행 4건이 함께 들어갑니다."` | 직원 입장에서 "내가 정리 안 한 건"인지 "관리자 미확인"인지 불명확. `"관리자 확인 전 4건 포함"`처럼 주체 명시 |
| 고치기 | `[기록부 받기]` 고정 바와 하단 탭 바가 목록 중간 덮음 | full-page 캡처의 `position: fixed`(`driver.css:384`, `native.css:225`) 겹침 현상 `[추측]`. 실제 390×844 뷰포트에서 `padding-bottom: 176px` 확보 여부 재확인 |
| 고치기 | `"도착 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어..."` 잘림 | 문장을 `"도착 거리 입력 필요"` 한 줄로 축약 |
| 고치기 | `12/18` 운행에 `읽는 중` 스피너 잔존 | 오래된 `pending` 운행에 타임아웃·직접 입력 전환 안내 필요 |

#### `d06-records.png` (내 기록 — **오캡처**)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 고치기 | 홈 화면 오캡처 + 하단 탭 바 겹침 | `MyRecordsPage` 최신 빌드(개인차량 탭 포함)로 재캡처 필요 |

#### `d07-reserve.png` (예약 목록)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 줄이기 | `지난 예약 3건`과 `[새 예약]` 사이 과다 빈 공간 | 고정 버튼은 유지하되 내용 영역 밀도 정리(가까운 날짜 빈 시간 요약 등 `[추측]`) |
| 고치기 | 차량별 예약 가능 여부 바로 보기 없음 | `[새 예약]` 누르기 전에 가능 시간표를 바로 볼 수 있는지 시연 동선 점검 |

#### `d08-personal.png` (개인차량 기록 — **오캡처**)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 고치기 | 홈 화면 오캡처 + 하단 탭 바 겹침 | `PersonalPage`(계기판/구간 기록·경비·촬영 시각) 실제 화면 재캡처 필요 |

#### `d-debug.png` (참고: 디버그 잔재)

| 구분 | 대상 | 개선안 |
| --- | --- | --- |
| 없애기 | `mockups/out/final/d-debug.png`(03:58) | 마스코트 상단이 잘린 디버그용 캡처 파일 삭제 |

---

## 4. 결함 요약 (정적 판독 기준)

실행·부하 테스트·동시 요청 재현은 수행하지 않았으며, 코드 흐름상 발생 가능한 결함만 추렸습니다.

- **권한·보안**: 서버 전체 무인증(`server.go:140-227`), `/uploads/` 직접 서빙(`server.go:224`), `endTrip`/`cancelTrip`의 빈 `employeeId` 소유권 우회(`trips.go:851,988`), 클라이언트 `adminEmployeeId` 미정리·`'E06'` 폴백(`AdminLayout.tsx:237`, `client.ts:355-357`), 내부 오류 원문 노출(`server.go:103`).
- **경쟁 상태·수명주기**: `idem.go:122-141` 패닉 시 영구 블로킹·타 사용자 응답 재전송(`idem.go:80`), `fillRoute` 종료 시 `st.Close()` 경합 및 취소/확인 상태 덮어쓰기(`route.go:39-45,81-96`), `StartPage`/`EndPage`의 `attach()` 호출 지연, `TripListPage`/`DispatchPage`/`ReservationsPage` 요청 시퀀스 가드 및 `tab=list` 구독 누락.
- **검증 누락·데이터 손상**: `exif.go:28-38` 패닉, `imgutil.go:36-47` OOM, `excel/cache.go:48-51` 중복 `t=` XML 손상, `VehiclesPage.tsx:464`/`vehicles.go:164` `in_use` 강등, `checkFuels` 음수·NaN 미검증(`trips.go:501-532`), `ai.go:180-191` 비숫자/음수 오파싱, `buildStart` 예약 가로채기(`trips.go:423-438`), `adminCancelReservation`→`returned` 덮어쓰기(`reservations.go:472-477`, `trips.go:882`), `deleteVehicle` 주행 중 삭제 허용(`vehicles.go:245-280`), 예약 `kind == "corporate"` 검증 누락.
- **계산·표시 불일치**: `rules.go:202-206` 미래 180일 포함, `ops.ts:463-464` `clampToToday` 무시, `StatsPage.tsx:85,317` 개인차량 드릴다운 `kind` 누락, `ReservationsPage.tsx:480` 임의 `in_use` 연결, `DispatchPage.tsx:284-286` 오류 문구 오매핑, `TripDetailPage.tsx:517-519` `holidayPay` 누락, `overview.go`/`stats.go` 음수 거리 합산, `dispatch.go`/`ledger.go`/`export.go` 간 지연·확인 대기·갭 기준 불일치.
