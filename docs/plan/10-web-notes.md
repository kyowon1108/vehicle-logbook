# 10. v2 화면 작업 메모 (web)

화면을 만드는 사람이 보는 파일 자리·경로·API·공용 부품 안내.

기준일 2026-12-21. 기준은 [17-final-scope.md](17-final-scope.md). 관리자 화면 구조는 17 2장과 [06-screens.md](06-screens.md) 4장을 따르고, 이 메모의 관리자 부분은 그에 맞춰 고쳤다. v2 화면(직원 핵심, 직원 보조, 관리자)을 만드는 사람이 보는 짧은 안내입니다. 화면 모양은 목업(`mockups/driver/`, `mockups/driver-more/`, `mockups/admin/`의 HTML과 README, 그림은 `mockups/out/`)을, API 뜻은 [09-api.md](09-api.md)를, 문구는 [화면 규약 6장 "v2" 표](../ui-conventions.md)를 따릅니다.

## 1. 돌리기

```bash
pnpm --dir web install
pnpm --dir web dev          # http://localhost:5173, 서버 없이 가짜 데이터
pnpm --dir web build        # 타입 검사 + 빌드
pnpm --dir web check     # 가짜 데이터 모드의 v2 동작 점검(브라우저 없이)
```

- v2 흐름은 사원 **E01**로 눌러 봅니다. 차와 상태, 주소 뒤 `?mock=` 갈래(판독 느림·실패·409·일부만 저장 등)는 [09-api.md 13절](09-api.md#13-화면-개발용-가짜-응답)에 있습니다. 처음 상태로: `?fixtures=reset`.
- 실제 서버에 붙이려면 `VITE_USE_FIXTURES=false pnpm --dir web dev`(`/api`는 8080으로 넘어감).

## 2. 파일 자리 (서로 부딪치지 않게)

| 담당 | 화면 | 페이지 폴더 | 경로 등록 | CSS |
| --- | --- | --- | --- | --- |
| 운전자 핵심 | SCR-D01 홈, D02 차 고르기, D03 출발 계기판, D05 도착 기록, D09 정리하기 | `web/src/pages/driver/` | `pages/driver/routes.tsx` | `pages/driver/driver-v2.css` |
| 운전자 보조 | SCR-D04 운행 중, D06 다녀온 기록, D07 개인차량 기록, D08 내 기록·보완 | `web/src/pages/more/` | `pages/more/routes.tsx` | `pages/more/more-v2.css` |
| 관리자 | SCR-A01 배차 현황, A02 운행 기록, A03 운행 상세, A05 엑셀 받기, A06 차량·정비, A07 통계, A08 설정, A10 운전자 찾기 창 | `web/src/pages/admin/` | `pages/admin/routes.tsx` | `pages/admin/admin-pages.css` |

**경로.** `App.tsx`와 `pages/routes.tsx`는 고치지 않습니다. 자기 묶음의 `routes.tsx` 배열에 화면 하나당 한 줄을 더합니다.

```tsx
// pages/driver/routes.tsx
import { TidyPage } from './TidyPage';
export const DRIVER_ROUTES: V2Route[] = [
  { path: '/driver/tidy', element: <TidyPage /> },
];
```

v2 경로는 기존 경로보다 먼저 등록되므로, **같은 path를 쓰면 v2 화면이 기존 화면을 가립니다**(react-router는 점수가 같으면 먼저 등록된 쪽을 고름). 기존 화면을 대신하는 화면은 기존 path를, 새 화면은 새 path를 씁니다. 권장 path:

| 화면 | path |
| --- | --- |
| 홈 / 차 고르기 / 출발 계기판 / 도착 기록 / 정리하기 | `/` · `/driver` · `/driver/start` · `/driver/end` · `/driver/tidy` |
| 운행 중 / 다녀온 기록 / 개인차량 기록 / 내 기록 / 보완 | `/driver/trip` · `/driver/quick` · `/driver/personal` · `/my` · `/my/trips/:id/fill` |
| 배차 현황 / 운행 기록 / 운행 상세 / 엑셀 받기 / 차량·정비 / 통계 / 설정 | `/admin` · `/admin/trips` · `/admin/trips/:id` · `/admin/export` · `/admin/vehicles` · `/admin/stats` · `/admin/settings` |
| 옛 주소(넘김) | `/admin/ledger` → `/admin/trips?view=vehicle`, `/admin/reservations` → `/admin?tab=list`, `/admin/maintenance` → `/admin/vehicles?tab=maintenance`, `/admin/quality` → `/admin/settings` |

다른 묶음의 화면으로 가는 링크는 이 path로 겁니다(아직 없으면 기존 화면이 열림). 하단 탭과 상단 메뉴(`components/DriverShell.tsx`)는 `/`, `/reserve`, `/my`, `/admin`을 가리키므로 그대로 둡니다. 관리자 메뉴는 5개(배차 현황 · 운행 기록 · 엑셀 받기 · 차량·정비 · 통계)이고 아래쪽에 운전자 찾기·설정을 둡니다(`pages/admin/AdminLayout.tsx`의 `NAV_ITEMS`, 17 2.1).

**CSS.** 화면 묶음마다 파일 하나를 만들고 그 묶음의 페이지에서 `import './driver-v2.css'`처럼 불러옵니다. 목업 `screen.css`의 "v2 추가" 부분에서 그 화면에 필요한 클래스만 옮깁니다(예: `tidy-*`, `home-*`, `sel-*`). 여러 묶음이 함께 쓰는 것은 이미 `components/v2/v2.css`에 있습니다(`.nw`, `.hint-row`, `.input-pending`, `.input-unit-lg`, `.cal*`, `.reading-inline`). 색·그림자·모서리는 `tokens.css` 변수만, 디자인 가이드에 없는 색·그라데이션·알약 버튼·밑줄 탭·이모지는 쓰지 않습니다. 전역 `styles/*.css`는 고치지 않습니다.

**공용 파일(`web/src/api/*`, `components/v2/*`, `components/*`, `messages.ts`, `styles/*`).** 더하기만 합니다. 공용 부품에 기능이 필요하면 기본값이 지금 동작과 같은 선택 prop을 더하고, PR 본문에 적습니다. 기존 페이지(`pages/driver`, `pages/my`, `pages/admin`)는 v2 경로가 대신하므로 고치지 않습니다.

**문구.** 새 문구는 화면 규약 6장 "v2" 표 끝에 먼저 넣고, `messages.ts` 맨 아래 자기 묶음 주석(운전자 핵심 / 운전자 보조 / 관리자) 밑에 같은 ID로 더합니다. 말투는 "~습니다 / ~하세요", 홈 인사만 10.6 말투(V2-56, V2-57).

## 3. API (`web/src/api`)

모든 함수는 가짜 데이터 모드에서도 서버와 같은 뜻으로 동작합니다.

**기존 함수(`client.ts`), v2 필드와 동작이 들어감**

| 함수 | 엔드포인트 | v2에서 달라진 것 |
| --- | --- | --- |
| `startTrip(input, requestId)` | `POST /api/trips/start` | `startOdo`·`startPhotoId`를 생략할 수 있음(세 가지 출발). `returnDate`. 409 `PREV_TRIP_OPEN`·`START_PHOTO_REQUIRED` |
| `endTrip(id, input, requestId)` | `POST /api/trips/{id}/end` | `endOdo` 생략(사진만), `startOdo`(출발값 바로잡기), `stops`, `fuels`, `employeeId` |
| `listTrips(query)` / `getTrip(id)` | `GET /api/trips` | `organizeStatus` 필터. 운행에 새 필드(2절) |
| `listVehicles()` | `GET /api/vehicles` | 차마다 `openTrip`. `lastOdo`는 도착 시각 기준 |
| `cancelTrip(id, employeeId, reason?)` | `POST /api/trips/{id}/cancel` | 앞 운행을 닫은 운행을 취소하면 앞 운행에 V2-37 |
| `updateTripOdo(id, patch)` | `PATCH /api/admin/trips/{id}` | 이어받은 출발값을 고치면 `startOdoCarried`에 처음 값 |
| `getAdminSettings()` / `updateAdminSettings(partial)` | `GET`/`PUT /api/admin/settings` | 정책(기본 항상)·조건부 시간·하루 장거리 기준·정리 기한·정산 단가. 보낸 칸만 바뀜. 범위 밖은 400(field = 그 칸, 문구는 서버 것) |
| `extractOdometer(...)` | `POST /api/odometer/extract`(기다림) | 기존 화면용 그대로. v2 화면은 아래 `useOdoReading` |

**새 함수(`v2.ts`)**

| 함수 | 엔드포인트 |
| --- | --- |
| `getStartCheck(vehicleId, { employeeId, at? })` | `GET /api/vehicles/{id}/start-check` (사진이 필요한지, 이유, 이어받을 값, 앞 열린 운행, 돌아오는 날 기본값) |
| `createQuickTrip(input, requestId)` | `POST /api/trips` (다녀온 기록. 409 `START_ODO_REQUIRED`면 출발값 칸을 열고 다시 보냄) |
| `patchTripDriver(id, { employeeId, stops?, fuels?, returnDate? })` | `PATCH /api/trips/{id}` (목록은 전체를 보냄) |
| `listOrganize(employeeId)` | `GET /api/trips/organize` (`pending`, `supplement`, `count`, `oldestEndedAt`) |
| `saveOrganize(employeeId, items, requestId)` | `POST /api/trips/organize` (늘 200, 건마다 `ok`/`error`) |
| `supplementTrip(id, input)` | `POST /api/trips/{id}/supplement` |
| `adminCloseTrip(id, input)` | `POST /api/admin/trips/{id}/close` (409 `TRIP_CHANGED`면 `changedTripOf(err)`) |
| `uploadOdoPhoto(file, opts)` / `uploadOriginalOdoPhoto(original, opts)` | `POST /api/odometer/extract` `wait=false`, `replaces` |
| `getPhotoReading(id, signal?)` / `cancelPhotoReading(id)` | `GET /api/photos/{id}/reading`, `POST …/reading/cancel` |
| `getReadingConfig()` | `GET /api/config/reading` (한 번 받아 둠, 실패하면 기본값 `READING_DEFAULTS`) |
| (지움) `listAiCalls` / `getAiQuality` | AI 판독 점검 화면과 호출 기록 집계를 뺌(17 6장). 코드에서 걷어 내는 중 |

판독 함수는 보통 직접 부르지 않고 4절의 훅을 씁니다.

**오류.** 모든 실패는 `ApiError`(`status`, `code`, `message`, `field`, `prevTrip`, `conditions`, `trip`, `photoId`)입니다.

```ts
import { isApiError } from '../../api/client';
import { v2ErrorMessage, needsStartPhoto, prevTripOf } from '../../api/v2';

try { await startTrip(input, rid.id); }
catch (err) {
  if (needsStartPhoto(err)) { /* PREV_TRIP_OPEN·START_PHOTO_REQUIRED → 출발 계기판(SCR-D03)으로, 고른 값 유지 */ }
  setError(v2ErrorMessage(err) ?? errorMessage(err, 'save'));   // v2 코드 문구, 없으면 기존 규칙
}
```

`v2ErrorMessage`가 다루는 코드: `PREV_TRIP_OPEN`(V2-02), `START_PHOTO_REQUIRED`(서버가 준 조건 문구), `START_ODO_REQUIRED`(V2-31/V2-32), `TRIP_CHANGED`(V2-48), `STOPS_LIMIT`(V2-30), `END_AFTER_NEXT_START`(V2-61, `{ nextStartAt }`을 넘김), `RETURN_DATE_PAST`, 설정 범위. 칸 이름이 필요한 400은 기존 `errorMessage`가 `fieldLabel(field)`로 만듭니다(`fuels[0].amount`도 됨).

**요청 ID(NFR-405).** 저장 버튼 하나에 `useRequestId()` 하나. 다시 시도는 같은 ID(서버가 첫 응답을 돌려줌), 저장이 끝났거나 보낼 내용이 바뀌면 `rid.renew()`. 정리 저장은 같은 ID면 실패까지 그대로 돌아오므로, 실패한 카드만 다시 보낼 때는 `renew()` 뒤에 보냅니다.

**운행 읽기 도우미**(`v2.ts`에서 다시 내보냄, 서버 `domain.Trip` 메서드와 같은 규칙. 예전 운행에도 값이 나옴): `startSource(t)`, `endSource(t)`, `stopList(t)`, `fuelList(t)`, `policyOf(t)`, `tripDays(t)`(판정의 운행 일수), `returnDay(t)`, `mdHm(iso)`(지금 "12/19 14:00". 표기 규약 DSP-121 `12.19(토) 14:00`으로 맞출 대상), `kstDay(ms)`.

**주의.** `startOdo`·`endOdo`는 `null`일 수 있습니다(사진만으로 출발·도착하고 판독 중이거나 실패). 취소한 운행의 `organizeStatus`는 `""`. 시각은 KST ISO, `returnDate`는 `YYYY-MM-DD`.

## 4. 계기판 판독: `useOdoReading` (`components/v2`)

사진 올리기(기다리지 않음) → 상태 조회 → 5초 CAP-03 → 10초 "직접 입력" → 30초 포기(요청을 끊고 취소 API)를 한 훅이 합니다. 시간 값은 `GET /api/config/reading`에서 옵니다(코드에 숫자를 쓰지 않음).

```tsx
const typed = useRef(false);
const [odo, setOdo] = useState('');
const [manual, setManual] = useState(false);   // "직접 입력"을 눌렀는지
const rid = useRequestId();
const reading = useOdoReading({
  vehicleId: trip.vehicleId,
  side: 'end',
  onSettled: (s) => { if (!typed.current && s.aiValue != null) setOdo(String(s.aiValue)); },  // 늦게 온 값이 덮어쓰지 않게
});

<PhotoPicker onPick={(f) => reading.pick(f)} />                    // 다시 찍기도 pick(앞 사진 판독은 멈춤)
{reading.notice?.kind === 'band' && <div className="notice notice-danger" role="alert">{reading.notice.text}</div>}
<OdoField id="odo" label="도착 누적 주행거리" value={odo} onChange={setOdo} onTyped={() => (typed.current = true)}
          pending={reading.busy && !manual} hint={baselineLine({ start: trip.startOdo, end: odoNumber(odo) })}
          warn={reading.notice?.kind === 'line' ? reading.notice.text : undefined}
          action={{ label: '출발값 고치기', onClick: openStartFix }} />
{reading.busy && reading.manualOpen && <button className="btn-link" onClick={() => setManual(true)}>직접 입력</button>}
{reading.busy && <p className="action-hint">{MSG.V2_26}</p>}       // 읽는 중에도 저장 버튼은 켜 둠

async function save() {
  await endTrip(trip.id, { ...rest, endPhotoId: reading.photoId, endOdo: odoNumber(odo) ?? undefined }, rid.id);
  reading.attach();   // 이 사진은 저장에 붙음: 떠나도·30초가 지나도 서버가 끝까지 읽고 운행에 채운다(FR-109)
  navigate('/');
}
```

- **읽는 동안에도 저장**: `busy`여도 저장을 막지 않습니다. 사진 ID만 보내면 서버가 판독 결과로 값을 채웁니다. 저장이 끝나면 `attach()`.
- **떠난 뒤에도 판독은 끝까지**: `attach()`한 사진은 화면을 떠나도 멈추지 않고, 결과는 운행에 들어가 정리하기에 보입니다. 저장하지 않고 떠나면 그 사진 판독은 멈춥니다(`cancelOnLeave: false`로 끌 수 있음).
- `phase`: `idle`·`uploading`·`pending`·`done`·`failed`·`skipped`·`cancelled`·`gaveUp`·`error`. `aiValue`는 누적 주행거리 화면을 읽었을 때만 값.
- `notice`: `band`(숫자 칸 위 띠: CAP-12·13·14·15), `line`(칸 아래: CAP-11, 시간 초과, HEIC), `info`(CAP-03). 정리하기 카드의 판독 실패는 V2-23을 직접 씁니다.
- 앱을 잠시 벗어났다 오면 바로 다시 묻고, 이미 30초가 지났으면 바로 포기 단계로 갑니다.
- 저장된 사진의 결과를 기다리기만 할 때(정리하기·홈): `watchReading(photoId, onDone)`(`api/reading.ts`), 돌려준 함수로 멈춤. 운행 목록을 다시 불러와도 됩니다(`startReading`/`endReading`).
- 기존 화면(`pages/driver/StartPage`, `EndPage`)은 `odoRead.ts`(기다리는 추출)를 그대로 씁니다.

## 5. 공용 표시 부품 (`components/v2`, `import { … } from '../../components/v2'`)

| 부품 | 쓰임 |
| --- | --- |
| `OdoField` | 큰 숫자 칸 + 아래 한 줄(오류 > 확인 요청 > 도움말) + 오른쪽 글자 버튼. `pending`이면 "읽는 중"(CAP-04). `large={false}`는 정리하기 카드처럼 좁은 곳 |
| `baselineLine({ start, end })` / `({ prevEnd })` | "출발 51,728km · 이번 +132km"(HINT-02), "직전 도착 51,728km"(HINT-01) |
| `odoDigits` · `odoText` · `odoNumber` | 칸 값 다루기(숫자 글자 ↔ 쉼표 글자 ↔ 숫자) |
| `OdoPhoto tone="brand"` | 사진 위 읽은 자리(회사 색 네모 + "51,860km"). 기본 `danger`는 기존 화면의 빨간 네모 |
| `ReadingInline` | 목록 행·카드 안 작은 "읽는 중" |
| `SourceBadge` · `sourceText` · `tripSources(t)` | 값 출처: 이어받음 / 사진 / 직접 입력 / 다음 운행 출발값 / 담당자 / 구간 거리(badge-neutral) |
| `TripPeriod` · `periodText` · `isMultiDay` · `calendarDays` | 며칠짜리 일시. 지금 "12/16 08:30 ~ 12/17 08:40", 표기 규약 DSP-121로 맞출 대상(조각마다 줄바꿈 금지). `layout="stacked"`는 관리자 표의 둘째 줄, 운행 중이면 `returnDate`로 "돌아오는 날 12/18" |
| `Calendar` · `DateSheet` · `dayShort` · `todayKst` | 달력(화면 안) / 달력 시트. `mode="single"`(돌아오는 날, 04c)·`"multiple"`(개인차량 여러 날, 07). `min`·`max`, `marked`(기록 있는 날 점), `legend`, `validate`(V2-42처럼 버튼을 끄는 오류), `note`(V2-13). 고른 날은 `aria-pressed`, 라벨은 "12월 18일 금요일, 오늘, 기록 있음"(고름은 라벨에 넣지 않음), 화살표·PageUp/Down으로 이동 |
| `OrganizeMark` | 목록 행 표시 "정리 전"(V2M-05), "보완 전"(V2M-06) |
| `tidyRowText(t)` · `readingStateOf(t)` | "12/17 도착 · 도착지 없음", 판독 중·실패 여부 |

## 6. 그 밖에 정해 둔 것

- 하단 탭의 선택 표시는 연한 배경(`--blue-100`) + 회사 색 글자·아이콘(`styles/driver.css .tabbar a.active`).
- 전역에 `word-break: keep-all`(낱말 단위 줄바꿈)과 `overflow-wrap: break-word`가 있습니다(`styles/base.css`). 숫자+단위·일시 조각은 `.nw`로 묶습니다.
- 가짜 데이터의 판정은 `api/rules.ts`가 서버 `rules.go`와 같은 규칙으로 합니다. 서버 규칙이 바뀌면 이 파일을 함께 맞추고 `check`를 돌립니다.
