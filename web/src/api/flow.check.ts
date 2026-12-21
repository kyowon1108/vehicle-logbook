// 가짜 데이터 모드(fixtures)의 v2 동작 점검. 브라우저 없이 `pnpm --dir web check`로 돈다(scripts/check-v2.mjs).
// 화면 코드가 이 파일을 불러오지 않으므로 번들에 들어가지 않는다. 타입 검사(pnpm build)에는 들어간다.
import {
  startTrip,
  endTrip,
  ApiError,
  getTrip,
  listAdminTrips,
  listTrips,
  listVehicles,
  tripStatus,
  updateVehicle,
  errorMessage,
  badRequestText,
  stateCodeMessage,
  fieldLabel,
  updateAdminSettings,
  updateTripOdo,
  unconfirmTrip,
} from './client';
import { dateTime, fmtListDate, fmtListDateTime, isOverdue, isUnreservedReturnOverdue } from '../format';
import { MSG } from '../messages';
import { PollGate } from '../pages/driver/pollGate';
import { dmChecks } from '../pages/driver/dm.check';
import {
  MAX_RECEIPT_CONCURRENCY,
  MAX_RECEIPT_PICK,
  ReceiptBatchController,
  fuelRowValueText,
  fuelSummaryInfo,
  isFuelEdited,
  stopsSummaryInfo,
} from '../pages/more/useReceiptReading';
import { combineDateTime, toDateStr, toTimeStr } from '../pages/reserve/reserveHelpers';
import { dayLabel as reserveDayLabel } from '../pages/reserve/timeSlots';
import * as fx from './fixtures';
import * as fxv2 from './flowFixtures';
import { OdoReadingTask, type ReadingSnapshot } from './reading';
import { applyRules, checkReturn, mdHm, mdOfDay, SETTINGS_DEFAULTS, type RuleWorld } from './rules';
import type { ReadingConfig, Reservation, Trip, TripStartInput } from './types';
import {
  ackLedgerGap,
  adminCloseTrip,
  createQuickTrip,
  createRecordRequests,
  exportWaitingCount,
  getAdminDispatch,
  getAdminOverview,
  getLedgerList,
  getStartCheck,
  getVehicleLedger,
  getWhoDrove,
  isWaitingTrip,
  kstDay,
  listAdminRecordRequests,
  listOrganize,
  listRecordRequests,
  previewExport,
  requestReservationCheck,
  saveOrganize,
  supplementTrip,
  v2ErrorMessage,
  createRouteTrip,
  patchTripDriver,
  listRoutes,
  saveRoute,
  type RouteTripInput,
} from './flow';
import { getMaintenanceAlerts, getStats, legalUrgentAlertCount } from './ops';
import { runEmployeeChecks } from './employee.check';

type Win = { location: { search: string; href: string } };
const win = () => (globalThis as unknown as { window: Win }).window;
const setMock = (mode: string) => {
  win().location.search = mode ? `?mock=${mode}` : '';
};
// 점검 대부분은 조건부 출발 사진 정책의 흐름을 본다. 기본값(항상 받기)은 startChecks 첫머리에서 따로 확인한다.
const resetDb = (keepDefaultPolicy = false) => {
  fx.useSeed('legacy');
  win().location.search = '?fixtures=reset';
  const d = fx.db();
  win().location.search = '';
  if (!keepDefaultPolicy) {
    d.adminSettings = { ...d.adminSettings, startPhotoPolicy: 'conditional' };
    fx.commit(d);
  }
};
const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
const rid = () => `chk-${Math.random().toString(36).slice(2)}`;

let failed = 0;
let passed = 0;
function ok(cond: unknown, name: string, detail?: unknown) {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail));
  }
}
async function rejects(p: Promise<unknown>): Promise<ApiError | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return e instanceof ApiError ? e : null;
  }
}

const baseStart = (vehicleId: string, employeeId = fx.V2_DEMO_EMPLOYEE_ID): TripStartInput => ({
  vehicleId,
  employeeId,
  reservationId: null,
  startPhotoId: null,
  manualReason: '',
  origin: '본사',
  originLat: null,
  originLng: null,
  projectCode: '',
  projectName: '',
  usage: 'general',
});

async function startChecks() {
  console.log('출발(09-api 3·4.1)');
  resetDb(true);
  const E = fx.V2_DEMO_EMPLOYEE_ID;
  const byDefault = await getStartCheck('V11', { employeeId: E });
  ok(byDefault.policy === 'always' && byDefault.photoRequired === true, '기본값: 출발할 때마다 사진을 받음', byDefault);
  const noPhoto = await rejects(startTrip(baseStart('V11'), rid()));
  ok(noPhoto?.code === 'START_PHOTO_REQUIRED', '기본값: 사진 없이 출발하면 START_PHOTO_REQUIRED', noPhoto);
  // 아래는 조건부 정책의 흐름
  await updateAdminSettings({ startPhotoPolicy: 'conditional' });
  const free = await getStartCheck('V11', { employeeId: E });
  ok(free.photoRequired === false && free.carriedOdo === 31250, 'V11: 사진 없이 출발 가능, 이어받을 값 31,250', free);
  const id = rid();
  const t = await startTrip(baseStart('V11'), id);
  ok(t.startOdo === 31250 && t.startOdoSource === 'carried' && t.startReading === '', '이어받기 출발: startOdo = carriedOdo, 출처 carried', t);
  const again = await startTrip(baseStart('V11'), id);
  ok(again.id === t.id, '같은 요청 ID로 다시 보내면 같은 운행(NFR-405)');
  const twice = await rejects(startTrip(baseStart('V13'), rid()));
  ok(twice?.code === 'VEHICLE_IN_USE', '같은 사람이 이미 운행 중이면 409 VEHICLE_IN_USE(서버와 같음)', twice?.code);
  resetDb();

  const open = await rejects(startTrip(baseStart('V10'), rid()));
  ok(open?.status === 409 && open.code === 'PREV_TRIP_OPEN' && open.prevTrip?.employeeId === 'E04', 'V10: 409 PREV_TRIP_OPEN + prevTrip', open);
  ok(v2ErrorMessage(open)?.includes('도착 기록을 남기지 않았습니다') === true, 'PREV_TRIP_OPEN 문구는 V2-02', v2ErrorMessage(open));

  const none = await getStartCheck('V14', { employeeId: E });
  ok(none.photoRequired && none.conditions[0]?.code === 'no_history', 'V14: 기록 없음(no_history)', none.conditions);
  const nh = await rejects(startTrip(baseStart('V14'), rid()));
  ok(nh?.code === 'START_PHOTO_REQUIRED' && nh.conditions[0]?.code === 'no_history', 'V14 이어받기 출발: 409 START_PHOTO_REQUIRED + conditions', nh);

  const hours = await getStartCheck('V07', { employeeId: E });
  ok(hours.photoRequired && hours.conditions.some((c) => c.code === 'hours_passed'), 'V07: 직전 도착 뒤 12시간 지남', hours.conditions);

  const trip = await getStartCheck('V09', { employeeId: E });
  ok(trip.prevTrip?.open === true && trip.prevTrip.returnDatePassed === false, 'V09: 출장 중(돌아오는 날 전) → V2-29', trip.prevTrip);
  const passedReturn = await getStartCheck('V10', { employeeId: E });
  ok(passedReturn.prevTrip?.returnDatePassed === true, 'V10: 돌아오는 날 지남 → V2-02 띠', passedReturn.prevTrip);

  // 그사이 다른 사람이 같은 차를 열었을 때(?mock=race-open)
  resetDb();
  setMock('race-open');
  const race = await rejects(startTrip(baseStart('V11'), rid()));
  ok(race?.code === 'PREV_TRIP_OPEN', '?mock=race-open: 미리 보기 뒤 409 PREV_TRIP_OPEN', race);
  setMock('');

  console.log('다녀온 기록(4.4)');
  const q = await rejects(
    createQuickTrip(
      {
        ...baseStart('V09'),
        endPhotoId: null,
        endOdo: 18100,
        destination: '수원',
        destinationLat: null,
        destinationLng: null,
        fuel: null,
        waypoint: '',
        docNo: '',
        accountTitle: '',
        tripType: '',
        clientName: '',
        tollCost: 0,
        parkingCost: 0,
        dailyAllowance: 0,
        holidayPay: 0,
        etcCost: 0,
        endPhotoMissingReason: '사진 없음',
        expenseAccount: '',
        startedAt: new Date(Date.now() - 3600_000).toISOString(),
      },
      rid(),
    ),
  );
  ok(q?.code === 'START_ODO_REQUIRED' && q.prevTrip?.open === true, 'V09 다녀온 기록: 409 START_ODO_REQUIRED + prevTrip', q);
  ok(v2ErrorMessage(q)?.includes('끝나지 않았습니다. 출발 누적 주행거리를 입력해 주세요.') === true, 'START_ODO_REQUIRED 문구는 V2-31', v2ErrorMessage(q));
}

async function organizeChecks() {
  console.log('정리하기·보완(5)');
  resetDb();
  const E = fx.V2_DEMO_EMPLOYEE_ID;
  const list = await listOrganize(E);
  const ids = list.pending.map((t) => t.id);
  ok(list.count >= 3 && ids.includes('T31'), `정리할 기록 ${list.count}건(T31 포함)`, ids);
  ok(list.pending.some((t) => t.endReading === 'pending') && list.pending.some((t) => t.endReading === 'failed'), '읽는 중·판독 실패 카드가 섞임', list.pending.map((t) => [t.id, t.endReading]));
  ok(list.supplement.some((t) => t.id === 'T32' && t.needsSupplement), '보완할 기록 T32(다음 값으로 닫힘)', list.supplement.map((t) => t.id));

  setMock('partial');
  const items = [
    { tripId: 'T31', destination: '판교' },
    { tripId: 'T37', destination: '수원' },
  ];
  const r1id = rid();
  const r1 = await saveOrganize(E, items, r1id);
  ok(r1.saved === 1 && r1.failed === 1 && r1.results[1].ok === false, '?mock=partial: 2건 중 1건 실패(늘 200)', r1);
  const replay = await saveOrganize(E, items, r1id);
  ok(JSON.stringify(replay) === JSON.stringify(r1), '같은 요청 ID는 첫 응답을 그대로');
  const r2 = await saveOrganize(E, [items[1]], rid());
  ok(r2.saved === 1 && r2.failed === 0, '실패한 카드만 새 요청 ID로 다시 보내면 저장', r2);
  setMock('');
  const after = await listOrganize(E);
  ok(!after.pending.some((t) => t.id === 'T31' || t.id === 'T37'), '저장한 카드는 목록에서 빠짐', after.pending.map((t) => t.id));

  const late = await rejects(supplementTrip('T32', { employeeId: E, destination: '판교', endedAt: new Date(Date.now() + 60_000).toISOString() }));
  ok(late?.code === 'END_AFTER_NEXT_START' || late?.code === 'TIME_IN_FUTURE', '보완: 다음 운행 출발보다 늦은 도착 시각은 400', late);
  const sup = await supplementTrip('T32', { employeeId: E, destination: '판교' });
  ok(sup.needsSupplement === false && !!sup.supplementedAt, '보완 저장: needsSupplement false', sup);

  console.log('담당자 닫기(5.4)');
  setMock('changed');
  const ch = await rejects(adminCloseTrip('T35', { employeeId: 'E06', endOdo: 67800, reason: '확인' }));
  ok(ch?.code === 'TRIP_CHANGED' && !!ch.trip, '?mock=changed: 409 TRIP_CHANGED + 최신 운행', ch);
  setMock('');
  resetDb();
  const closed = await adminCloseTrip('T35', { employeeId: 'E06', endOdo: 67800, reason: '사용자 확인' });
  ok(closed.endOdoSource === 'admin' && closed.checks.some((c) => c.code === 'CLOSED_BY_ADMIN'), '닫기: 출처 admin, CLOSED_BY_ADMIN', closed.checks);

  console.log('설정(7)');
  const bad = await rejects(updateAdminSettings({ conditionalHours: 100 }));
  ok(bad?.field === 'conditionalHours' && bad.message === '출발 사진 조건 시간은(는) 1~72 사이로 입력해 주세요.', '설정 범위 밖: 서버와 같은 문구', bad?.message);
  const s = await updateAdminSettings({ longTripKm: 650 });
  ok(s.longTripDailyKm === 650 && s.longTripKm === 650, 'longTripKm으로 보내도 하루 기준이 같이 바뀜', s);
}

function ruleChecks() {
  console.log('판정(8, NFR-404)');
  resetDb();
  const tpl = fx.db().trips.find((t) => t.id === 'T31')!;
  const mk = (o: Partial<Trip>): Trip =>
    ({
      ...tpl,
      startPhotoUrl: null,
      endPhotoUrl: null,
      startPhotoHash: null,
      endPhotoHash: null,
      closedBy: null,
      closeBlock: null,
      objection: null,
      reservationId: null,
      startReading: '',
      endReading: '',
      startOdoSource: 'manual',
      endOdoSource: 'manual',
      manualReason: '확인',
      destination: '현장',
      checks: [],
      stops: [],
      fuels: [],
      ...o,
    }) as Trip;
  const world = (trips: Trip[]): RuleWorld => ({ trips, reservations: [], settings: SETTINGS_DEFAULTS, now: Date.now() });
  const day = (d: number, h: number) => new Date(Date.UTC(2026, 11, d, h - 9)).toISOString();

  const one = mk({ id: 'X1', vehicleId: 'VX', startedAt: day(1, 8), endedAt: day(1, 18), startOdo: 1000, endOdo: 1750 });
  const r1 = applyRules(one, world([one]));
  const lt = r1.checks.find((c) => c.code === 'LONG_TRIP');
  ok(lt?.reason === '1일 동안 750km는 기준 700km보다 깁니다. 출발·도착 누적 주행거리를 확인해 주세요.', '하루 750km: LONG_TRIP(V2-09)', r1.checks);
  const two = mk({ id: 'X2', vehicleId: 'VX', startedAt: day(1, 8), endedAt: day(2, 10), startOdo: 1000, endOdo: 1750 });
  ok(!applyRules(two, world([two])).checks.some((c) => c.code === 'LONG_TRIP'), '이틀 750km: 운행 일수에 맞춰 LONG_TRIP 아님');

  const a = mk({ id: 'XA', vehicleId: 'VY', startedAt: day(3, 9), endedAt: day(3, 10), startOdo: 2000, endOdo: 2100 });
  const b = mk({ id: 'XB', vehicleId: 'VY', startedAt: day(3, 11), endedAt: day(3, 12), startOdo: 2090, endOdo: 2150 });
  const ra = applyRules(a, world([a, b]));
  const rb = applyRules(b, world([a, b]));
  ok(!ra.checks.some((c) => c.code === 'ODO_ORDER'), '어긋남은 앞 줄(ODO_ORDER)에 붙지 않음', ra.checks);
  ok(rb.checks.some((c) => c.code === 'ODO_BACKWARD'), '뒤 줄에만 ODO_BACKWARD', rb.checks);

  const ov = fx.liveTrips().find((t) => t.id === 'T37')!;
  const ovCheck = ov.checks.find((c) => c.code === 'ORGANIZE_OVERDUE');
  ok(
    ovCheck?.level === 'info' && ov.level === 'ok' && ov.organizeStatus === 'pending',
    'T37: 도착 뒤 정리 기한 지남(ORGANIZE_OVERDUE)은 info 등급이라 판정 level은 ok(확인 대기 제외)',
    { level: ov.level, checks: ov.checks },
  );
  const open = fx.liveTrips().find((t) => t.id === 'T35')!;
  ok(open.checks.some((c) => c.code === 'OPEN_TOO_LONG' && c.reason.startsWith('돌아오는 날(')), 'T35: 돌아오는 날 지남(V2-10)', open.checks);
  const trip = fx.liveTrips().find((t) => t.id === 'T34')!;
  ok(!trip.checks.some((c) => c.code === 'OPEN_TOO_LONG'), 'T34: 출장 중(돌아오는 날 전)이면 도착 미기록 아님', trip.checks);

  // 17-final-scope §3.2: AI_EDITED 2km 이하 -> info(정상), 3km 이상 -> check, ODO_GAP 5km 이하 -> 표시 없음, 5km 초과 -> check
  const photoBase = {
    startPhotoUrl: '/mock/s.jpg',
    endPhotoUrl: '/mock/e.jpg',
    startPhotoHash: 'hash-s',
    endPhotoHash: 'hash-e',
    startOdoSource: 'photo' as const,
    endOdoSource: 'photo' as const,
    manualReason: '',
    endPhotoMissingReason: '',
  };
  const ai2 = applyRules(
    mk({
      ...photoBase,
      id: 'X-AI2',
      vehicleId: 'VZ1',
      startedAt: day(4, 9),
      endedAt: day(4, 10),
      startOdo: 5000,
      endOdo: 5052,
      odoAi: {
        start: { value: 5000, rawText: '5000', displayRead: 'ODO', confidence: 'high' },
        end: { value: 5050, rawText: '5050', displayRead: 'ODO', confidence: 'high' },
      },
    }),
    world([]),
  );
  const ai3 = applyRules(
    mk({
      ...photoBase,
      id: 'X-AI3',
      vehicleId: 'VZ2',
      startedAt: day(4, 9),
      endedAt: day(4, 10),
      startOdo: 5000,
      endOdo: 5053,
      odoAi: {
        start: { value: 5000, rawText: '5000', displayRead: 'ODO', confidence: 'high' },
        end: { value: 5050, rawText: '5050', displayRead: 'ODO', confidence: 'high' },
      },
    }),
    world([]),
  );
  ok(
    ai2.checks.some((c) => c.code === 'AI_EDITED' && c.level === 'info') &&
      ai2.level === 'ok' &&
      ai3.checks.some((c) => c.code === 'AI_EDITED' && c.level === 'check') &&
      ai3.level === 'check',
    '17-3.2: AI_EDITED 2km 이하는 info(판정 ok), 3km 이상은 check',
    { ai2: [ai2.level, ai2.checks], ai3: [ai3.level, ai3.checks] },
  );

  const gPrev = mk({ ...photoBase, id: 'G0', vehicleId: 'VG', startedAt: day(5, 8), endedAt: day(5, 9), startOdo: 1000, endOdo: 1100 });
  const g5 = mk({ ...photoBase, id: 'G5', vehicleId: 'VG', startedAt: day(5, 10), endedAt: day(5, 11), startOdo: 1105, endOdo: 1150 });
  const g6 = mk({ ...photoBase, id: 'G6', vehicleId: 'VG', startedAt: day(5, 10), endedAt: day(5, 11), startOdo: 1106, endOdo: 1150 });
  const rg5 = applyRules(g5, world([gPrev, g5]));
  const rg6 = applyRules(g6, world([gPrev, g6]));
  ok(
    !rg5.checks.some((c) => c.code === 'ODO_GAP') &&
      rg6.checks.some((c) => c.code === 'ODO_GAP' && c.level === 'check'),
    '17-3.2: 앞 운행 도착값과 차이 5km 이하는 표시 없음, 5km 초과는 ODO_GAP(check)',
    { rg5: rg5.checks, rg6: rg6.checks },
  );

  const noRoadChecks = !fx
    .liveTrips()
    .some((t) => t.checks.some((c) => c.code === 'ROAD_FAR' || c.code === 'ROUTE_SHORT' || c.code === 'ROUTE_LONG'));
  ok(noRoadChecks, '17-3.3: 법인차량 카카오 경로 거리 판정(ROAD_FAR/ROUTE_SHORT/ROUTE_LONG) 없음');

  // 17-3.2: 앞 운행 도착값보다 1km 이하면 표시 없음, 1km 넘게 작으면 ODO_BACKWARD(mismatch)
  const odoAiPair = (s: number, e: number) => ({
    start: { value: s, rawText: String(s), displayRead: 'ODO' as const, confidence: 'high' as const },
    end: { value: e, rawText: String(e), displayRead: 'ODO' as const, confidence: 'high' as const },
  });
  const bwPrev = mk({
    ...photoBase,
    id: 'BW0',
    vehicleId: 'VBW',
    startedAt: day(6, 8),
    endedAt: day(6, 9),
    startOdo: 2000,
    endOdo: 2100,
    startPhotoHash: 'bw0-s',
    endPhotoHash: 'bw0-e',
    odoAi: odoAiPair(2000, 2100),
  });
  const bw1 = mk({
    ...photoBase,
    id: 'BW1',
    vehicleId: 'VBW',
    startedAt: day(6, 10),
    endedAt: day(6, 11),
    startOdo: 2099,
    endOdo: 2120,
    startPhotoHash: 'bw1-s',
    endPhotoHash: 'bw1-e',
    odoAi: odoAiPair(2099, 2120),
  });
  const bw2 = mk({
    ...photoBase,
    id: 'BW2',
    vehicleId: 'VBW',
    startedAt: day(6, 10),
    endedAt: day(6, 11),
    startOdo: 2098,
    endOdo: 2120,
    startPhotoHash: 'bw2-s',
    endPhotoHash: 'bw2-e',
    odoAi: odoAiPair(2098, 2120),
  });
  const rBw1 = applyRules(bw1, world([bwPrev, bw1]));
  const rBw2 = applyRules(bw2, world([bwPrev, bw2]));
  ok(
    !rBw1.checks.some((c) => c.code === 'ODO_BACKWARD') &&
      rBw1.level === 'ok' &&
      rBw2.checks.some((c) => c.code === 'ODO_BACKWARD' && c.level === 'mismatch') &&
      rBw2.level === 'mismatch',
    '17-3.2: 앞 운행보다 1km 이하 작으면 표시 없음, 1km 넘게 작으면 ODO_BACKWARD(mismatch)',
    { rBw1: [rBw1.level, rBw1.checks], rBw2: [rBw2.level, rBw2.checks] },
  );

  // 17-3.2: 다른 운행과 같은 사진·중복 운행·개인차 EXIF 촬영 시각 차이는 check
  const dupBaseA = mk({
    ...photoBase,
    id: 'DP1',
    vehicleId: 'VDP',
    employeeId: 'E01',
    startedAt: day(7, 9),
    endedAt: day(7, 10),
    startOdo: 3000,
    endOdo: 3050,
    startPhotoHash: 'dup-hash-shared',
    endPhotoHash: 'dup-hash-e1',
    odoAi: odoAiPair(3000, 3050),
  });
  const dupBaseB = mk({
    ...photoBase,
    id: 'DP2',
    vehicleId: 'VDP',
    employeeId: 'E01',
    startedAt: day(7, 9),
    endedAt: day(7, 10),
    startOdo: 3000,
    endOdo: 3050,
    startPhotoHash: 'dup-hash-shared',
    endPhotoHash: 'dup-hash-e2',
    odoAi: odoAiPair(3000, 3050),
  });
  const rDupB = applyRules(dupBaseB, world([dupBaseA, dupBaseB]));
  const exifPers = applyRules(
    mk({
      ...photoBase,
      id: 'EX1',
      vehicleId: 'V05',
      kind: 'personal',
      startedAt: day(8, 10),
      endedAt: day(8, 11),
      startOdo: 4000,
      endOdo: 4030,
      startPhotoHash: 'ex1-s',
      endPhotoHash: 'ex1-e',
      startPhotoTakenAt: day(5, 10),
      endPhotoTakenAt: day(8, 11),
      odoAi: odoAiPair(4000, 4030),
    }),
    world([]),
  );
  ok(
    rDupB.checks.some((c) => c.code === 'DUPLICATE_PHOTO' && c.level === 'check') &&
      rDupB.checks.some((c) => c.code === 'DUPLICATE_TRIP' && c.level === 'check') &&
      rDupB.level === 'check' &&
      exifPers.checks.some((c) => c.code === 'EXIF_MISMATCH' && c.level === 'check'),
    '17-3.2: 타 운행 DUPLICATE_PHOTO · DUPLICATE_TRIP · 개인차 EXIF_MISMATCH 모두 check 등급',
    { rDupB: rDupB.checks, exifPers: exifPers.checks },
  );

  // 지연 기준 통일: 예약 종료 + 30분, 예약 없으면 돌아오는 날 18:00(KST) + 예약 헬퍼 KST 고정
  const rsvSample: Reservation = {
    id: 'RX1',
    vehicleId: 'V01',
    plateNo: '12가3456',
    model: 'K5',
    employeeId: 'E01',
    employeeName: '한서진',
    department: '영업1팀',
    startAt: '2026-12-20T13:00:00+09:00',
    endAt: '2026-12-20T15:00:00+09:00',
    destination: '판교',
    usage: 'general',
    projectCode: '',
    status: 'in_use',
    tripId: 'TX-RSV',
    cancelReason: null,
    updatedAt: '2026-12-20T13:00:00+09:00',
  };
  const openReserved = mk({
    id: 'TX-RSV',
    vehicleId: 'V01',
    reservationId: 'RX1',
    startedAt: '2026-12-20T13:05:00+09:00',
    endedAt: null,
    returnDate: '2026-12-20',
    startOdo: 1000,
    endOdo: null,
  });
  const openUnreserved = mk({
    id: 'TX-NORSV',
    vehicleId: 'V02',
    startedAt: '2026-12-20T09:00:00+09:00',
    endedAt: null,
    returnDate: '2026-12-20',
    startOdo: 1000,
    endOdo: null,
  });
  const at1520 = Date.parse('2026-12-20T15:20:00+09:00');
  const at1531 = Date.parse('2026-12-20T15:31:00+09:00');
  const at1750 = Date.parse('2026-12-20T17:50:00+09:00');
  const at1810 = Date.parse('2026-12-20T18:10:00+09:00');
  ok(
    !isOverdue(rsvSample, at1520) &&
      checkReturn(openReserved, [rsvSample], at1520)?.overdue === false &&
      isOverdue(rsvSample, at1531) &&
      checkReturn(openReserved, [rsvSample], at1531)?.overdue === true &&
      !isUnreservedReturnOverdue('2026-12-20', at1750) &&
      checkReturn(openUnreserved, [], at1750)?.overdue === false &&
      isUnreservedReturnOverdue('2026-12-20', at1810) &&
      checkReturn(openUnreserved, [], at1810)?.overdue === true &&
      combineDateTime('2026-12-21', '09:30') === '2026-12-21T09:30:00+09:00' &&
      toDateStr(new Date('2026-12-20T16:30:00Z')) === '2026-12-21' &&
      toTimeStr(new Date('2026-12-20T16:30:00Z')) === '01:30',
    '지연 기준(예약 종료+30분 · 예약 없으면 돌아오는 날 18:00 KST) 및 예약 헬퍼 KST 고정',
  );
}

async function readingChecks() {
  console.log('판독 흐름(NFR-407, reading.ts)');
  resetDb();
  const cfg: ReadingConfig = { slowMs: 150, manualMs: 250, giveUpMs: 450, requestTimeoutMs: 2000, serverTimeoutMs: 3000, pollMs: 80 };
  const cancelled: string[] = [];
  const deps = {
    config: async () => cfg,
    upload: async (_f: File, o: { vehicleId: string; side: 'start' | 'end'; replaces?: string | null }) =>
      fxv2.uploadOdo({ url: null, hash: rid(), takenAt: null, vehicleId: o.vehicleId, side: o.side, replaces: o.replaces ?? null }),
    get: async (id: string) => fxv2.getReading(id),
    cancel: async (id: string) => {
      cancelled.push(id);
      return fxv2.cancelReading(id);
    },
  };
  const file = new File([new Uint8Array([1, 2, 3])], 'odo.jpg', { type: 'image/jpeg' });

  // 기본(0.9초 뒤 끝남): 끝나면 onSettled 한 번
  let settled: ReadingSnapshot | null = null;
  const t1 = new OdoReadingTask({ deps, onSettled: (s) => (settled = s) });
  await t1.start(file, { vehicleId: 'V12', side: 'end' });
  ok(t1.snapshot.phase === 'pending' && !!t1.snapshot.photoId, '올리면 바로 pending(기다리지 않음)', t1.snapshot.phase);
  await sleep(300);
  ok(t1.snapshot.slow && t1.snapshot.manualOpen, '시간이 지나면 slow(CAP-03) → manualOpen(직접 입력)');
  t1.attach();
  await sleep(1000);
  const s1 = settled as ReadingSnapshot | null;
  ok(s1?.phase === 'done' && s1.aiValue != null, '붙인 사진은 포기 시간이 지나도 끝까지 읽음', s1 && { phase: s1.phase, ai: s1.aiValue });
  ok(cancelled.length === 0, '붙인 사진은 취소하지 않음', cancelled);
  t1.leave();

  // ?mock=hang: 포기 시간에 요청을 끊고 취소 API
  setMock('hang');
  const t2 = new OdoReadingTask({ deps });
  await t2.start(file, { vehicleId: 'V12', side: 'end' });
  const id2 = t2.snapshot.photoId!;
  await sleep(600);
  ok(t2.snapshot.phase === 'gaveUp', '?mock=hang: giveUpMs에 포기(gaveUp)', t2.snapshot.phase);
  ok(cancelled.includes(id2) && fxv2.getReading(id2).readStatus === 'cancelled', '포기하면 서버(가짜) 판독도 cancelled', fxv2.getReading(id2).readStatus);

  // 다시 찍기: 앞 사진은 replaces로 멈추고, 앞 사진 결과는 오지 않음
  const t3 = new OdoReadingTask({ deps });
  await t3.start(file, { vehicleId: 'V12', side: 'end' });
  const first = t3.snapshot.photoId!;
  await t3.start(file, { vehicleId: 'V12', side: 'end' });
  ok(t3.snapshot.photoId !== first && fxv2.getReading(first).readStatus === 'cancelled', '다시 찍기: 앞 사진 판독 멈춤(replaces)', fxv2.getReading(first).readStatus);

  // 저장하지 않고 떠남: 판독 멈춤
  t3.leave();
  await sleep(30);
  ok(fxv2.getReading(t3.snapshot.photoId!).readStatus === 'cancelled', '저장하지 않고 떠나면 판독 멈춤(cancelOnLeave)');
  setMock('');

  // 포기 직후에 온 업로드 응답(끊기 전에 이미 받은 것): done이면 gaveUp을 덮어쓰지 않고, pending이면 이제 안 ID로 취소
  const gate = { open: () => undefined as void };
  const lateDeps = (status: 'done' | 'pending') => ({
    ...deps,
    upload: async (f: File, o: { vehicleId: string; side: 'start' | 'end'; replaces?: string | null }) => {
      await new Promise<void>((res) => (gate.open = res));
      return { ...(await deps.upload(f, o)), readStatus: status };
    },
  });
  let lateSettled = 0;
  const t4 = new OdoReadingTask({ deps: lateDeps('done'), onSettled: () => (lateSettled += 1) });
  const p4 = t4.start(file, { vehicleId: 'V12', side: 'end' });
  await sleep(20);
  t4.giveUp();
  gate.open();
  await p4;
  ok(t4.snapshot.phase === 'gaveUp' && lateSettled === 0, '포기 직후 도착한 done 응답은 gaveUp을 덮어쓰지 않음(onSettled 없음)', { phase: t4.snapshot.phase, lateSettled });
  const t5 = new OdoReadingTask({ deps: lateDeps('pending') });
  const before5 = cancelled.length;
  const p5 = t5.start(file, { vehicleId: 'V12', side: 'end' });
  await sleep(20);
  t5.giveUp();
  gate.open();
  await p5;
  await sleep(10);
  ok(t5.snapshot.phase === 'gaveUp' && cancelled.length === before5 + 1, '업로드 중에 포기했는데 응답이 왔으면 그 사진 ID로 취소를 보냄', { phase: t5.snapshot.phase, sent: cancelled.slice(before5) });
}

// 개인차량 구간 거리(route-contract): 누적 주행거리를 지어내지 않는다
async function routeChecks() {
  console.log('구간 거리 운행(route-contract, POL-206)');
  resetDb();
  const E = fx.V2_DEMO_EMPLOYEE_ID;
  const hourAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const routeTrip = (vehicleId: string, oneWayKm: number, from: number, to: number): RouteTripInput => ({
    employeeId: E,
    vehicleId,
    route: { routeId: null, from: '용인 본사', to: '판교 연구소', oneWayKm, roundTrip: true },
    startedAt: hourAgo(from),
    endedAt: hourAgo(to),
    projectCode: '',
    projectName: '',
    clientName: '',
    tripType: '',
    accountTitle: '',
    expenseAccount: '',
    tollCost: 0,
    parkingCost: 0,
    dailyAllowance: 0,
    holidayPay: 0,
    etcCost: 0,
  });
  const before = await getStartCheck('V05', { employeeId: E });
  const t = await createRouteTrip(routeTrip('V05', 21, 30, 26), rid());
  const odoCodes = ['ODO_GAP', 'ODO_BACKWARD', 'ODO_ORDER', 'ODO_MISSING', 'MANUAL_ODO', 'START_PHOTO_MISSING', 'LONG_TRIP', 'ORGANIZE_OVERDUE', 'ROUTE_FAR'];
  ok(
    t.startOdo === null && t.endOdo === null && t.startOdoSource === 'route' && t.endOdoSource === 'route' && t.distanceKm === 42 && t.route?.roundTrip === true && t.organizeStatus === 'done',
    '구간 거리 운행: 누적 주행거리 null, 출처 route, 거리 = 편도 × 2, 정리 끝',
    { startOdo: t.startOdo, src: t.startOdoSource, km: t.distanceKm, org: t.organizeStatus },
  );
  ok(!t.checks.some((c) => odoCodes.includes(c.code)), '구간 거리 운행에는 누적 주행거리 계열 판정이 붙지 않음(21km, 도로 22km)', t.checks.map((c) => c.code));
  const after = await getStartCheck('V05', { employeeId: E });
  const v05 = fx.db().vehicles.find((v) => v.id === 'V05');
  ok(after.carriedOdo === before.carriedOdo && v05?.lastOdo === 25256, '차의 lastOdo·이어받을 값은 그대로(구간 거리 운행을 건너뜀)', { before: before.carriedOdo, after: after.carriedOdo, lastOdo: v05?.lastOdo });
  // 구간 거리 운행 뒤의 계기판 운행: 직전 운행은 구간 거리 운행(값 없음)이 아니라 T07(도착 25,256). 44km 빈 구간이 그대로 보여야 함
  // 자정 무렵에도 씨앗 운행(T38: 어제 13:00~15:30 등)과 겹치지 않게 고정 시각을 쓴다
  const slotDay = kstDay(Date.now() - 5 * 86_400_000);
  const nextDay = kstDay(Date.now());
  const next = await createQuickTrip(
    { ...baseStart('V05'), startOdo: 25300, manualReason: '확인', startedAt: new Date(Date.now() - 40 * 60_000).toISOString(), endedAt: new Date(Date.now() - 10 * 60_000).toISOString(), endOdo: 25310, endPhotoId: null, endPhotoMissingReason: '확인', destination: '용인 본사', destinationLat: null, destinationLng: null, fuel: null, waypoint: '', docNo: '', accountTitle: '', tripType: '', clientName: '', tollCost: 0, parkingCost: 0, dailyAllowance: 0, holidayPay: 0, etcCost: 0, expenseAccount: '' },
    rid(),
  );
  const gap = next.checks.find((c) => c.code === 'ODO_GAP');
  ok(gap?.reason.includes('25,256') === true, '다음 운행의 직전 운행 찾기는 구간 거리 운행을 건너뜀(직전 = T07 도착 25,256)', next.checks);
  const far = await createRouteTrip(
    { ...routeTrip('V05', 30, 50, 49), startedAt: `${slotDay}T18:00:00+09:00`, endedAt: `${slotDay}T19:00:00+09:00` },
    rid(),
  );
  const farCheck = far.checks.find((c) => c.code === 'ROUTE_FAR');
  ok(farCheck?.level === 'check' && farCheck.reason === '넣은 편도 30km가 도로 거리 22km와 8km 차이 납니다.', 'ROUTE_FAR: 도로 거리와 차이가 크면 확인 필요(문구에 숫자)', farCheck);
  const corp = await rejects(createRouteTrip(routeTrip('V11', 21, 30, 26), rid()));
  const withOdo = await rejects(createRouteTrip({ ...routeTrip('V05', 21, 30, 26), startOdo: 25256 } as RouteTripInput, rid()));
  ok(corp?.code === 'ROUTE_PERSONAL_ONLY' && withOdo?.code === 'ROUTE_NO_ODO', '법인차량은 400 ROUTE_PERSONAL_ONLY, 누적 주행거리를 함께 보내면 400 ROUTE_NO_ODO', [corp?.code, withOdo?.code]);
  // 16.6과 같은 시연 구간: RT01 용인 본사 → 평택 협력사 56km(도로 거리 없음), RT02 판교 연구소(전에 조회해 둔 도로 22km)
  const first = await listRoutes(E);
  ok(first.map((r) => r.id).join(',') === 'RT01,RT02' && first[0].roadKm === null && !first[0].roadChecked && !first[0].farFromRoad, '구간 ID는 RT01·RT02, 최근 저장 순, 도로 거리 없는 구간은 roadKm null·roadChecked false', first);
  ok(first[1].oneWayKm === 30 && first[1].roadKm === 22 && first[1].farFromRoad === true, '시연 구간 RT02(편도 30km, 도로 22km)는 farFromRoad(V2-11·ROUTE_FAR 시연)', first[1]);
  const r1 = await saveRoute(E, { from: ' 용인 본사 ', to: '판교 연구소', oneWayKm: 30 });
  const list = await listRoutes(E);
  ok(r1.id === 'RT02' && r1.farFromRoad && r1.roadKm === 22 && list.length === 2 && list[0].id === 'RT02', '같은 출발지·도착지는 편도 거리만 바뀜(좌표 없이 저장하면 전에 조회한 도로 거리 유지), 방금 저장한 구간이 맨 앞', { r1, ids: list.map((r) => r.id) });
  const r3 = await saveRoute(E, { from: '용인 본사', to: '오창 사업장', oneWayKm: 93 });
  ok(r3.id === 'RT03' && r3.roadKm === null && r3.roadChecked === false && r3.farFromRoad === false, '좌표 없이 만든 구간은 도로 거리를 조회하지 않음(roadKm null)', r3);
  await fxv2.deleteRoute(E, 'RT03');
  const r4 = await saveRoute(E, { from: '용인 본사', to: '청주 협력사', oneWayKm: 93 });
  const partialCoords = await rejects(saveRoute(E, { from: '용인 본사', to: '청주 협력사', oneWayKm: 93, fromLat: 37.24 }));
  ok(r4.id === 'RT04' && partialCoords?.field === 'fromLng', '지운 구간 ID는 다시 쓰지 않음(RT04), 좌표를 일부만 보내면 400 field = 빠진 첫 칸', [r4.id, partialCoords?.field]);
  // 운행 쪽 칸 이름(16.2)
  const fieldOf = async (patch: Record<string, unknown>) => (await rejects(createRouteTrip({ ...routeTrip('V05', 21, 30, 26), ...patch } as RouteTripInput, rid())))?.field;
  const fields = [
    await fieldOf({ route: { routeId: null, from: ' ', to: '판교 연구소', oneWayKm: 21, roundTrip: true } }),
    await fieldOf({ route: { routeId: null, from: '용인 본사', to: '', oneWayKm: 21, roundTrip: true } }),
    await fieldOf({ route: { routeId: null, from: '용인 본사', to: '판교 연구소', oneWayKm: 12.5, roundTrip: true } }),
    await fieldOf({ route: { routeId: null, from: '용인 본사', to: '판교 연구소', oneWayKm: 1001, roundTrip: true } }),
    await fieldOf({ route: { routeId: 'RT99', from: '용인 본사', to: '판교 연구소', oneWayKm: 21, roundTrip: true } }),
    await fieldOf({ startedAt: '' }),
    await fieldOf({ endedAt: '' }),
    await fieldOf({ manualReason: '메모' }),
    await fieldOf({ endPhotoMissingReason: '메모' }),
  ];
  ok(
    fields.join(',') === 'route.from,route.to,route.oneWayKm,route.oneWayKm,route.routeId,startedAt,endedAt,manualReason,endPhotoMissingReason',
    '구간 거리 운행 오류 field: route.from·route.to·route.oneWayKm·route.routeId·startedAt·endedAt, ROUTE_NO_ODO는 보낸 칸 이름',
    fields,
  );
  const reversed = await rejects(createRouteTrip(routeTrip('V05', 21, 26, 30), rid()));
  const inFuture = await rejects(createRouteTrip({ ...routeTrip('V05', 21, 1, 0), endedAt: new Date(Date.now() + 3600_000).toISOString() }, rid()));
  ok(reversed?.code === 'TIME_REVERSED' && inFuture?.code === 'TIME_IN_FUTURE', '시각이 뒤집히면 TIME_REVERSED, 미래면 TIME_IN_FUTURE', [reversed?.code, inFuture?.code]);
  // routeId를 보내면 그 구간이 맨 앞(lastUsedAt), 도로 거리가 없는 구간이라 routeKm null·ROUTE_FAR 없음
  const used = await createRouteTrip(
    {
      ...routeTrip('V05', 56, 12, 11),
      startedAt: `${slotDay}T21:00:00+09:00`,
      endedAt: `${slotDay}T22:00:00+09:00`,
      route: { routeId: 'RT01', from: '용인 본사', to: '평택 협력사', oneWayKm: 56, roundTrip: false },
    },
    rid(),
  );
  const afterUse = await listRoutes(E);
  ok(used.route?.routeId === 'RT01' && used.routeKm === null && used.distanceKm === 56 && !used.checks.some((c) => c.code === 'ROUTE_FAR') && afterUse[0].id === 'RT01' && afterUse[0].lastUsedAt != null, 'routeId로 고른 구간이 맨 앞, 편도면 거리 = 편도, 도로 거리 없으면 routeKm null', { route: used.route, routeKm: used.routeKm, ids: afterUse.map((r) => r.id) });
  // TIME_OVERLAP: 구간 거리 운행끼리는 비교하지 않고(하루 두 번 허용), 누적 주행거리 운행과 겹치면 구간 거리 운행에만(내부 운행 ID 미노출)
  const twice = await createRouteTrip(
    {
      ...routeTrip('V05', 56, 12, 11),
      startedAt: `${slotDay}T21:00:00+09:00`,
      endedAt: `${slotDay}T22:00:00+09:00`,
      route: { routeId: 'RT01', from: '용인 본사', to: '평택 협력사', oneWayKm: 56, roundTrip: false },
    },
    rid(),
  );
  const overlapOdo = await createRouteTrip(
    {
      ...routeTrip('V05', 21, 0.5, 0.25),
      startedAt: new Date(Date.now() - 35 * 60_000).toISOString(),
      endedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
    },
    rid(),
  );
  const nextNow = await getTrip(next.id);
  void nextDay;
  ok(
    !twice.checks.some((c) => c.code === 'TIME_OVERLAP') &&
      overlapOdo.checks.some((c) => c.code === 'TIME_OVERLAP' && c.level === 'mismatch' && !c.reason.includes(next.id) && c.reason.includes('아반떼')) &&
      !nextNow?.checks.some((c) => c.code === 'TIME_OVERLAP'),
    'TIME_OVERLAP: 구간 거리 운행끼리는 없음, 누적 주행거리 운행과 겹치면 구간 거리 운행에만(차량·시각 표기)',
    { twice: twice.checks.map((c) => c.code), overlap: overlapOdo.checks, next: nextNow?.checks.map((c) => c.code) },
  );
}

// 오류 코드·칸 오류 문구(code-review 2-2, 2-3)와 정리하기 다시 읽기 가드(2-4)
async function messageChecks() {
  console.log('오류 문구·정리하기 가드(code-review)');
  resetDb();
  const E = fx.V2_DEMO_EMPLOYEE_ID;
  const codes: [string, string][] = [
    ['ROUTE_NO_ODO', MSG.V2_62],
    ['ROUTE_PERSONAL_ONLY', MSG.V2_63],
    ['TRIP_NOT_ENDED', MSG.V2_64],
    ['END_LOCKED', MSG.V2_65],
    ['NOT_CLOSED_BY_NEXT', MSG.V2_66],
    ['TRIP_NOT_OPEN', MSG.V2_67],
    ['END_AFTER_NEXT_START', MSG.V2_68],
  ];
  const got = codes.map(([code]) => errorMessage(new ApiError(409, code, 'server text'), 'save'));
  ok(
    got.every((m, i) => m === codes[i][1] && m !== MSG.ERR_01) && got.every((m) => m.length <= 46),
    '새 오류 코드 7종이 일반 실패 문구가 아닌 각자의 한 문장(두 줄 이내, 46자 이하)',
    got,
  );
  const next = new ApiError(400, 'END_AFTER_NEXT_START', 'x', { field: 'endedAt' });
  ok(v2ErrorMessage(next) === MSG.V2_68 && v2ErrorMessage(next, { nextStartAt: '2026-12-18T14:00:00+09:00' })?.includes('14:00') === true, 'END_AFTER_NEXT_START: 다음 출발 시각을 모르면 V2-68, 알면 V2-61(시각 포함)', v2ErrorMessage(next));
  // 실제 흐름에서 나는 코드(가짜 응답): 도착한 운행의 돌아오는 날 바꾸기 → TRIP_NOT_OPEN
  const done = fx.db().trips.find((t) => t.employeeId === E && t.endedAt && t.status === 'completed');
  const notOpen = done ? await rejects(patchTripDriver(done.id, { employeeId: E, returnDate: '2027-01-05' })) : null;
  ok(notOpen?.code === 'TRIP_NOT_OPEN' && errorMessage(notOpen, 'save') === MSG.V2_67, '도착한 운행의 돌아오는 날 바꾸기: 409 TRIP_NOT_OPEN → V2-67', notOpen?.code);
  // 칸 오류: 빠진 칸만 "입력해 주세요", 아니면 서버의 화면용 한 문장이나 "다시 확인해 주세요"
  const bad = (field: string, message: string) => errorMessage(new ApiError(400, 'BAD_REQUEST', message, { field }), 'save');
  const cases: [string, string, string][] = [
    ['endOdo', 'endOdo 필요', '도착 누적 주행거리를 입력해 주세요.'],
    ['manualReason', '출발 사진이 없으면 사유가 필요합니다', '사진이 없는 이유를 입력해 주세요.'],
    ['status', '취소된 운행입니다', '취소된 운행입니다.'],
    ['to', 'to가 from보다 빠릅니다', '끝 날짜를 다시 확인해 주세요.'],
    ['route.oneWayKm', '편도 거리는 1km 이상으로 입력해 주세요.', '편도 거리는 1km 이상으로 입력해 주세요.'],
    ['route.from', '출발지를 입력해 주세요.', '출발지를 입력해 주세요.'],
    ['tollCost', 'tollCost는 0 이상', '통행료를 다시 확인해 주세요.'],
    ['fromLng', '좌표는 fromLat, fromLng, toLat, toLng를 모두 보내야 합니다', '출발 위치를 다시 확인해 주세요.'],
    ['fuels[1].amount', '주유량이 있으면 금액이 필요합니다', '주유 금액을 입력해 주세요.'],
  ];
  const texts = cases.map(([f, m]) => bad(f, m));
  ok(texts.every((t, i) => t === cases[i][2]), 'BAD_REQUEST: 빠진 칸만 FLD-01, 값이 맞지 않으면 서버 한 문장 또는 FLD-08(영문 칸 이름을 띄우지 않음)', texts);
  ok(badRequestText('status', '취소된 운행입니다') === '취소된 운행입니다.' && stateCodeMessage('END_LOCKED') === MSG.V2_65, '정리하기 건별 오류도 같은 규칙(itemErrorText가 쓰는 badRequestText·stateCodeMessage)');
  const labels = ['oneWayKm', 'route.routeId', 'fromLat', 'toLng', 'parkingCost', 'dailyAllowance', 'holidayPay', 'etcCost', 'confirmedOnly', 'expected', 'expectedDisplay', 'eval', 'endPhotoMissingReason'].map((f) => fieldLabel(f));
  ok(!labels.includes('입력 내용을'), '서버가 보내는 칸 이름은 모두 한글 이름이 있음', labels);
  // 정리하기 5초 다시 읽기: 저장 중엔 묻지 않고, 묻는 사이 저장이 시작됐으면 그 응답은 버림
  const gate = new PollGate();
  const before = gate.ticket();
  gate.beginSave();
  const during = gate.ticket();
  const staleWhileSaving = before != null && gate.fresh(before);
  gate.endSave();
  const staleAfter = before != null && gate.fresh(before);
  const now = gate.ticket();
  ok(before != null && during === null && !staleWhileSaving && !staleAfter && now != null && gate.fresh(now), '정리하기: 저장 중 다시 읽기 안 함, 저장 전 보낸 다시 읽기 응답은 버림, 저장 뒤엔 다시 읽음', { before, during, staleWhileSaving, staleAfter, now });
}

async function adminApiChecks() {
  console.log('관리자 업무 API(17-final-scope)');
  resetDb();

  // 평소 거리(USUAL_FAR)와 예약 목적지 기본값(suggestedDestination)
  const t01 = await getTrip('T01');
  ok(t01.usualDistanceKm === 46, '평택 사업장 평소 거리 중앙값 46km(T01)', t01.usualDistanceKm);
  const t38 = await getTrip('T38');
  ok(t38.destination === '' && t38.suggestedDestination === '판교 연구소', '예약에서 시작한 빈 도착지 운행은 suggestedDestination만 채우고 저장값은 비워 둠', {
    dest: t38.destination,
    suggested: t38.suggestedDestination,
  });

  const sameDay = kstDay(Date.now() - 3 * 86_400_000);
  const farCorp = await createQuickTrip(
    {
      ...baseStart('V11', 'E02'),
      startOdo: 31250,
      endOdo: 31382,
      manualReason: '확인',
      endPhotoId: null,
      endPhotoMissingReason: '확인',
      destination: '평택 (사업장)',
      destinationLat: null,
      destinationLng: null,
      fuel: null,
      waypoint: '',
      docNo: '',
      accountTitle: '',
      tripType: '',
      clientName: '',
      tollCost: 0,
      parkingCost: 0,
      dailyAllowance: 0,
      holidayPay: 0,
      etcCost: 0,
      expenseAccount: '',
      startedAt: `${sameDay}T14:00:00+09:00`,
      endedAt: `${sameDay}T16:00:00+09:00`,
    },
    rid(),
  );
  const ufc = farCorp.checks.find((c) => c.code === 'USUAL_FAR');
  ok(
    ufc?.level === 'check' && ufc.reason.includes('보통 약 46km') && ufc.reason.includes('132km'),
    '같은 목적지(띄어쓰기·괄호 무시) 중앙값 ±40%·±15km 초과 시 USUAL_FAR 확인 필요',
    ufc,
  );
  const withStop = applyRules(
    { ...farCorp, id: 'T-STOP', stops: ['오창 공장'], waypoint: '오창 공장' },
    { trips: fx.db().trips, reservations: [], settings: SETTINGS_DEFAULTS, now: Date.now() },
  );
  ok(!withStop.checks.some((c) => c.code === 'USUAL_FAR'), '들른 곳이 있으면 USUAL_FAR 판정 안 함');

  resetDb();

  // 운전자 찾기(포함, 가까운 것, 없음)
  const cov = await getWhoDrove({ plate: '12가3456', at: '2026-12-18T09:00' });
  ok(
    cov.vehicle?.plateNo === '12가3456' && cov.trips.length === 1 && cov.trips[0].tripId === 'T01' && cov.trips[0].match === 'covering' && cov.reservations[0]?.id === 'R01',
    '운전자 찾기: 시각 포함 운행(covering) + 예약 조회',
    cov,
  );
  const near = await getWhoDrove({ plate: '12가3456', at: '2026-12-18T12:00' });
  ok(
    near.trips.length >= 1 && near.trips.every((t) => t.match === 'nearest') && near.reservations.some((r) => r.id === 'R02' && r.employeeName === '김지호'),
    '운전자 찾기: 포함 운행이 없으면 앞뒤 3시간 안 가장 가까운 운행(nearest) + 그 시각 예약(R02 김지호)',
    near,
  );
  ok(
    near.before?.match === 'before' && near.after?.match === 'after' && !cov.before && !cov.after,
    '운전자 찾기: 덮는 운행이 없으면 바로 앞·뒤 운행(before·after)',
    near,
  );
  const emptyWho = await getWhoDrove({ plate: '12가3456', at: '2026-12-01T03:00' });
  ok(emptyWho.trips.length === 0 && emptyWho.reservations.length === 0, '운전자 찾기: 앞뒤 3시간 안 운행·예약 없음', emptyWho);

  // 기록 요청(사람별 묶기 + 조건 해소 시 자동 닫힘)
  const createdReq = await createRecordRequests({ tripIds: ['T31', 'T32', 'T35'], note: '이번 주 안으로 정리 부탁드립니다.' });
  const e01Req = createdReq.requests.find((r) => r.employeeId === 'E01');
  const e04Req = createdReq.requests.find((r) => r.employeeId === 'E04');
  ok(
    createdReq.requests.length === 2 && e01Req?.items.length === 2 && e04Req?.items[0]?.kind === 'arrival_missing',
    '기록 요청 사람별 묶음 저장(한서진 2건 · 최도윤 1건)',
    createdReq.requests,
  );
  const openForE01 = await listRecordRequests('E01');
  ok(openForE01.requests.length === 1 && openForE01.requests[0].id === e01Req?.id, '직원 홈 열린 요청 조회', openForE01.requests);
  await saveOrganize('E01', [{ tripId: 'T31', destination: '평택 사업장' }], rid());
  await supplementTrip('T32', { employeeId: 'E01', destination: '수원 센터' });
  const afterFill = await listRecordRequests('E01');
  const adminReqs = await listAdminRecordRequests('2026-12');
  const closedE01 = adminReqs.requests.find((r) => r.id === e01Req?.id);
  ok(afterFill.requests.length === 0 && !!closedE01?.resolvedAt, '대상 운행이 채워지면 요청 자동 닫힘(resolvedAt)', {
    openCount: afterFill.requests.length,
    resolvedAt: closedE01?.resolvedAt,
  });

  resetDb();

  // 월 현황(overview) · 통계(stats) · 엑셀 미리 보기(exportPreview) 기준 통일 및 실제 표 미리 보기
  const month = kstDay(Date.now()).slice(0, 7);
  const [ov, ovPers, stCorp, pvLog, pvRev] = await Promise.all([
    getAdminOverview(month, 'corporate'),
    getAdminOverview(month, 'personal'),
    getStats({ from: `${month}-01`, to: `${month}-31`, kind: 'corporate' }),
    previewExport({ form: 'logbook', from: `${month}-01`, to: `${month}-31` }),
    previewExport({ form: 'review', from: `${month}-01`, to: `${month}-31` }),
  ]);
  const ovCorpTrips = ov.vehicles.reduce((s, v) => s + v.trips, 0);
  const ovCorpKm = ov.vehicles.reduce((s, v) => s + v.km, 0);
  ok(
    ovCorpTrips === stCorp.summary.trips &&
      stCorp.summary.trips === pvLog.count &&
      ovCorpKm === stCorp.summary.distanceKm &&
      stCorp.summary.distanceKm === pvLog.totalKm &&
      ov.trips.total + ovPers.trips.total === pvRev.count &&
      !!ov.basis &&
      !!stCorp.basis &&
      !!pvLog.basis,
    '같은 달 데이터에서 overview·stats·exportPreview 건수·주행거리 일치 + basis 포함',
    {
      ovCorpTrips,
      statsTrips: stCorp.summary.trips,
      logbookCount: pvLog.count,
      ovTotal: ov.trips.total + ovPers.trips.total,
      reviewCount: pvRev.count,
    },
  );

  const secondSheet = pvLog.sheets[1]?.name;
  const pvSheet2 = secondSheet ? await previewExport({ form: 'logbook', from: `${month}-01`, to: `${month}-31`, sheet: secondSheet }) : pvLog;
  // 회사 양식 시트 칸(서버 excel.GridLogbook과 같은 모양): 제목에 그 차, 머리 2~4행, 5행부터 표 미리 보기와 같은 칸
  const g1 = pvLog.grid;
  const t1 = pvLog.table?.rows[0];
  ok(
    !!g1 &&
      g1.cols === 12 &&
      g1.dataFrom === 5 &&
      g1.head.join(',') === '2,3,4' &&
      g1.rows[0][0].includes(g1.sheet) &&
      g1.rows.length >= 31 &&
      (!t1 || t1.every((v, i) => v === g1.rows[4][i])) &&
      g1.colPx.length === 12 &&
      g1.rowPx.length === g1.rows.length &&
      g1.style.length === g1.rows.length &&
      g1.styles[g1.style[1][0]]?.b === true &&
      g1.styles[g1.style[1][0]]?.bg === '#F2F2F2' &&
      pvSheet2.grid?.sheet === secondSheet,
    '엑셀 받기: 운행기록부 시트 칸(grid)이 표 미리 보기와 같고 원본 서식(열 너비·행 높이·칸 모양)과 함께 고른 시트를 따른다',
    g1 && { sheet: g1.sheet, title: g1.rows[0][0], row5: g1.rows[4] },
  );
  // 전체 받기(zip): 고른 양식의 시트마다 파일 하나(가짜 모드는 같은 이름의 CSV). 검토용 목록은 zip이 없다
  const zipEntries = (zb: Uint8Array) => {
    const dv = new DataView(zb.buffer, zb.byteOffset, zb.byteLength);
    const eocd = zb.length - 22;
    const count = dv.getUint16(eocd + 10, true);
    let at = dv.getUint32(eocd + 16, true);
    const out: { name: string; flags: number; madeBy: number }[] = [];
    for (let i = 0; i < count; i++) {
      const len = dv.getUint16(at + 28, true);
      out.push({ name: new TextDecoder().decode(zb.subarray(at + 46, at + 46 + len)), flags: dv.getUint16(at + 8, true), madeBy: dv.getUint16(at + 4, true) >> 8 });
      at += 46 + len + dv.getUint16(at + 30, true) + dv.getUint16(at + 32, true);
    }
    return out;
  };
  const span = `${month.replace('-', '')}01_${month.replace('-', '')}31`;
  for (const form of ['logbook', 'personal'] as const) {
    const pvz = await previewExport({ form, from: `${month}-01`, to: `${month}-31` });
    const zf = fxv2.exportZip({ form, from: `${month}-01`, to: `${month}-31` });
    const ents = zipEntries(zf.body);
    const title = form === 'logbook' ? '운행기록부' : '개인차량정산서';
    const one = fxv2.exportFile({ form, from: `${month}-01`, to: `${month}-31`, sheet: pvz.sheets[0]?.name });
    ok(
      zf.name === `${title}_${span}.zip` &&
        ents.length === pvz.sheets.length &&
        ents.length > 0 &&
        new Set(ents.map((x) => x.name)).size === ents.length &&
        ents.every((x) => x.name.startsWith(`${title}_`) && x.name.endsWith(`_${span}.csv`) && (x.flags & 0x800) !== 0 && x.madeBy === 3) &&
        one.name === ents[0].name &&
        (form !== 'logbook' || ents.every((x, i) => x.name.includes(`_${pvz.sheets[i].name}_`))),
      `엑셀 받기: 전체 받기(${title}) zip은 시트마다 파일 하나, 이름 ${title}_…_기간, 내려받기는 보이는 시트 한 장`,
      { zip: zf.name, files: ents.map((x) => x.name), sheets: pvz.sheets.map((x) => x.name) },
    );
  }
  let reviewZip = '';
  try {
    fxv2.exportZip({ form: 'review', from: `${month}-01`, to: `${month}-31` });
  } catch (err) {
    reviewZip = err instanceof ApiError ? (err.field ?? '') : '';
  }
  ok(reviewZip === 'form', '엑셀 받기: 검토용 목록은 전체 받기 zip이 없다', reviewZip);
  const corpCars = fx.db().vehicles.filter((v) => v.kind === 'corporate' && !v.deletedAt).length;
  const pvEmpty = await previewExport({ form: 'logbook', from: '2020-01-01', to: '2020-01-31' });
  ok(pvEmpty.sheets.length === corpCars, '엑셀 받기: 운행 없는 달도 법인차마다 빈 시트', { sheets: pvEmpty.sheets.length, corpCars });
  const pvPers = await previewExport({ form: 'personal', from: `${month}-01`, to: `${month}-31` });
  ok(pvPers.grid?.dataFrom === 10 && pvPers.grid.sum[0] === 7 && pvPers.grid.cols === 18, '엑셀 받기: 정산서 시트 칸(grid)은 10행부터, 7행 합계', pvPers.grid?.sum);
  const rg = pvRev.grid;
  ok(
    !!rg && rg.dataFrom === 3 && rg.rows[1][0] === pvRev.table?.columns[0]?.label && rg.style.length === rg.rows.length && rg.styles.length > 1,
    '엑셀 받기: 검토용 목록도 시트 칸과 서식(1행 합계 · 2행 머리 · 3행부터)',
    rg && { row2: rg.rows[1].slice(0, 3), rows: rg.rows.length },
  );
  const csvFile = fxv2.exportFile({ form: 'logbook', from: `${month}-01`, to: `${month}-31` });
  const firstSheetName = pvLog.sheets[0]?.name ?? '';
  const firstCsvRow = csvFile.body
    .replace(/^\ufeff/, '')
    .split('\r\n')
    .slice(1)
    .find((line) => line.startsWith(`"${firstSheetName}",`));
  ok(
    !!pvLog.table &&
      pvLog.table.columns.some((c) => c.align === 'right') &&
      Array.isArray(pvLog.table.totals) &&
      pvSheet2.table?.sheet === secondSheet &&
      !!firstCsvRow &&
      firstCsvRow.includes(`"${pvLog.table.rows[0]?.[5] ?? ''}"`) &&
      (pvLog.warnings?.length ?? 0) > 0,
    '엑셀 미리 보기 실제 표(시트 전환·정렬·합계·주의 목록)와 파일 행 일치',
    { sheet1: pvLog.table?.sheet, sheet2: pvSheet2.table?.sheet, warnings: pvLog.warnings },
  );

  // 정비 알림 group 분류 및 법정 배지 수
  const alerts = await getMaintenanceAlerts();
  const legalBadge = legalUrgentAlertCount(alerts);
  ok(
    alerts.every((a) => a.group === 'legal' || a.group === 'consumable' || a.group === 'unknown_base') &&
      alerts.some((a) => a.group === 'unknown_base') &&
      legalBadge > 0 &&
      legalBadge < alerts.length,
    '정비 알림 group(legal/consumable/unknown_base) 분리, 배지는 법정 지남·임박만 집계',
    { total: alerts.length, legalBadge },
  );

  // 판정 이유 문장에 내부 운행 ID(T01, T31 등) 노출 없음
  const leaked = fx
    .liveTrips()
    .flatMap((t) => t.checks.map((c) => ({ id: t.id, code: c.code, reason: c.reason })))
    .filter((x) => /\bT\d{2,}\b/.test(x.reason));
  ok(leaked.length === 0, '판정 이유 문장에 내부 운행 ID 노출 없음', leaked);
}

/** 17-final-scope 관리자 점검: 확인 대기 숫자 일치(메뉴 배지 = 확인할 것 탭 = 양식별 엑셀 경고), 배차 현황, 차량별 보기 */
async function finalScopeAdminChecks() {
  resetDb();
  const today = kstDay(Date.now());
  const month = today.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const lastDay = String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
  const from = `${month}-01`;
  const to = `${month}-${lastDay}`;

  // 1. 메뉴 배지 = 확인할 것 탭(법인/개인 구분별) = 엑셀 받기 경고(양식별) = 시트 목록 대기 합 + stats · ledger · 내 기록 일치
  const [ovCorp, ovPers, stCorp, pvLog, pvPers, ledgerList, corpMonthTrips, persMonthTrips, e01MonthTrips] = await Promise.all([
    getAdminOverview(month, 'corporate'),
    getAdminOverview(month, 'personal'),
    getStats({ from, to, kind: 'corporate' }),
    previewExport({ form: 'logbook', from, to }),
    previewExport({ form: 'personal', from, to }),
    getLedgerList(month),
    listAdminTrips({ month, kind: 'corporate' }),
    listAdminTrips({ month, kind: 'personal' }),
    listTrips({ employeeId: 'E01', from, to }),
  ]);
  const menuBadgeWaiting = ovCorp.review.waiting;
  const tabWaitingCorp = corpMonthTrips.filter(isWaitingTrip).length;
  const tabWaitingPers = persMonthTrips.filter(isWaitingTrip).length;
  const exportWarnCorp = exportWaitingCount(pvLog, 'corporate');
  const exportWarnPers = exportWaitingCount(pvPers, 'personal');
  const sheetWaitingCorp = (pvLog.sheets ?? []).reduce((s, sh) => s + (sh.waiting ?? 0), 0);
  const sheetWaitingPers = (pvPers.sheets ?? []).reduce((s, sh) => s + (sh.waiting ?? 0), 0);
  const statsWaiting = stCorp.summary.waitingCount ?? -1;
  const ledgerWaitingSum = ledgerList.vehicles.reduce((s, v) => s + v.waiting, 0);
  const openIncludedInWaiting = corpMonthTrips.some((t) => tripStatus(t) !== 'completed' && isWaitingTrip(t));

  const e01CorpDone = e01MonthTrips.filter((t) => t.kind === 'corporate' && tripStatus(t) === 'completed');
  const e01MyWaiting = e01CorpDone.filter(isWaitingTrip).length;
  const e01AllUnconfirmed = e01CorpDone.filter((t) => t.reviewStatus !== 'confirmed').length;

  ok(
    !openIncludedInWaiting &&
      menuBadgeWaiting === 7 &&
      menuBadgeWaiting === tabWaitingCorp &&
      exportWarnCorp === sheetWaitingCorp &&
      sheetWaitingCorp === menuBadgeWaiting &&
      pvLog.unconfirmed > exportWarnCorp &&
      ovPers.review.waiting === 2 &&
      tabWaitingPers === 2 &&
      tabWaitingPers === exportWarnPers &&
      exportWarnPers === sheetWaitingPers,
    '확인 대기(끝난 운행의 check·mismatch 미확인): 엑셀 받기 경고 = 시트 목록 대기 합 = 메뉴 배지 = 확인할 것 탭(법인 7건, 개인 2건)',
    {
      menuBadgeWaiting,
      tabWaitingCorp,
      exportWarnCorp,
      sheetWaitingCorp,
      logbookUnconfirmedAll: pvLog.unconfirmed,
      tabWaitingPers,
      exportWarnPers,
      sheetWaitingPers,
    },
  );
  ok(
    menuBadgeWaiting > 0 &&
      menuBadgeWaiting === statsWaiting &&
      menuBadgeWaiting === exportWarnCorp &&
      menuBadgeWaiting === sheetWaitingCorp &&
      menuBadgeWaiting === ledgerWaitingSum &&
      menuBadgeWaiting === tabWaitingCorp &&
      e01MyWaiting < e01AllUnconfirmed &&
      MSG.EXP_01(e01MyWaiting).includes('확인 대기'),
    '같은 달 법인 확인 대기 건수가 overview · stats · exportPreview · 시트 합 · ledger 합 · 운행 목록에서 일치하고 내 기록도 같은 정의·문구를 씀',
    { menuBadgeWaiting, statsWaiting, exportWarnCorp, sheetWaitingCorp, ledgerWaitingSum, tabWaitingCorp, e01MyWaiting, e01AllUnconfirmed },
  );

  // 2. 배차 현황(getAdminDispatch) 시연 상태(17-final-scope 2.2)
  const dispatch = await getAdminDispatch(today);
  const t02 = await getTrip('T02');
  const gapDate = kstDay(new Date(t02.startedAt).getTime());
  const dispatchOnGapDay = gapDate === today ? dispatch : await getAdminDispatch(gapDate);
  const v01GapRow = dispatchOnGapDay.vehicles.find((v) => v.vehicleId === 'V01');
  const v03Row = dispatch.vehicles.find((v) => v.vehicleId === 'V03');
  const v10Row = dispatch.vehicles.find((v) => v.vehicleId === 'V10');
  const hasUntidyBar = dispatch.vehicles.some((v) => v.bars.some((b) => b.state === 'returned_untidy'));

  const v07Obj = (await listVehicles()).find((v) => v.id === 'V07')!;
  await updateVehicle('V07', {
    plateNo: v07Obj.plateNo,
    model: v07Obj.model,
    kind: v07Obj.kind,
    category: v07Obj.category,
    lastOdo: v07Obj.lastOdo,
    status: 'maintenance',
    ownerEmployeeId: null,
  });
  const dispatchMaint = await getAdminDispatch(today);
  const v07MaintRow = dispatchMaint.vehicles.find((v) => v.vehicleId === 'V07');
  await updateVehicle('V07', {
    plateNo: v07Obj.plateNo,
    model: v07Obj.model,
    kind: v07Obj.kind,
    category: v07Obj.category,
    lastOdo: v07Obj.lastOdo,
    status: 'available',
    ownerEmployeeId: null,
  });

  ok(
    dispatch.vehicles.length === 12 &&
      dispatch.summary.late === 2 &&
      dispatch.summary.inUse >= 1 &&
      dispatch.summary.scheduled >= 3 &&
      dispatch.summary.returned >= 2 &&
      Boolean(v03Row?.bars.some((b) => b.state === 'late' && b.reservationId != null)) &&
      Boolean(v10Row?.bars.some((b) => b.state === 'late' && !b.reservationId)) &&
      Boolean(v01GapRow && v01GapRow.gaps.some((g) => g.km === 43)) &&
      Boolean(v07MaintRow?.maintenance && v07MaintRow.status.kind === 'maintenance') &&
      hasUntidyBar,
    '배차 현황 타임테이블 12대 · 지연 2대(예약 1·비예약 1) · 기록 없는 구간 43km · 정비 중 · 도착지 없음 반납 표시',
    {
      summary: dispatch.summary,
      v03Bars: v03Row?.bars.map((b) => b.state),
      v10Bars: v10Row?.bars.map((b) => b.state),
      v01Gaps: v01GapRow?.gaps,
      v07Maint: v07MaintRow?.status,
    },
  );

  // 3. 운행 기록 > 차량별 보기: empty | todo | done 상태 + 행별 앞 도착·이번 출발·평소 거리 참고값 + 기록 없는 구간 문구 + 사유 없이 넘기기 + 마감 잠금 없음
  const validStates = ledgerList.vehicles.every((v) => v.state === 'empty' || v.state === 'done' || v.state === 'todo');
  const doneVehs = ledgerList.vehicles.filter((v) => v.state === 'done').map((v) => v.vehicleId);
  const emptyVehs = ledgerList.vehicles.filter((v) => v.state === 'empty').map((v) => v.vehicleId);
  ok(
    validStates &&
      doneVehs.includes('V04') &&
      doneVehs.includes('V08') &&
      doneVehs.includes('V12') &&
      emptyVehs.includes('V14'),
    '차량별 보기 상태는 empty|todo|done 만 쓰며 확인 끝 차량(V04·V08·V12)과 운행 없음(V14) 구분',
    { doneVehs, emptyVehs },
  );

  const v01Before = await getVehicleLedger('V01', month);
  const t01InLedger = v01Before.rows.find((r) => r.type === 'trip' && r.trip.id === 'T01');
  const t02InLedger = v01Before.rows.find((r) => r.type === 'trip' && r.trip.id === 'T02');
  const gapRow = v01Before.rows.find((r) => r.type === 'gap');
  ok(
    Boolean(
      v01Before.rows.length === 3 &&
        t01InLedger &&
        t01InLedger.type === 'trip' &&
        t01InLedger.trip.verdict === 'ok' &&
        t01InLedger.trip.startOdo === 25000 &&
        t01InLedger.trip.endOdo === 25058 &&
        t01InLedger.trip.usualDistanceKm === 46 &&
        gapRow &&
        gapRow.type === 'gap' &&
        gapRow.km === 43 &&
        gapRow.fromOdo === 25058 &&
        gapRow.toOdo === 25101 &&
        t02InLedger &&
        t02InLedger.type === 'trip' &&
        t02InLedger.trip.prevEndOdo === 25058 &&
        t02InLedger.trip.startOdo === 25101 &&
        t02InLedger.trip.endOdo === 25143,
    ),
    '차량별 보기(V01): 운행 줄과 기록 없는 구간 줄에 앞 운행 도착값(prevEndOdo)·이번 출발값(startOdo)·평소 거리 참고값(46km) 포함',
    v01Before.rows,
  );

  const gapTexts = [
    MSG.V2A_LEDGER.vehicleGapCount(1),
    MSG.V2A_LEDGER.summaryGap(1, 43),
    MSG.V2A_LEDGER.gapLine(43, '25,058→25,101', '그 시간 예약 없음'),
    MSG.V2A_LEDGER.gapSkipModalTitle,
    MSG.V2A_OVERVIEW.todoGapTitle,
    MSG.V2A_STATS.cardGap,
    MSG.V2A_STATS.colGap,
  ];
  ok(
    gapTexts.every((s) => s.includes('기록 없는 구간') && !s.includes('공백')),
    '화면 문구의 기록 누락 구간 표기는 모두 "기록 없는 구간"으로 통일("공백" 노출 없음)',
    gapTexts,
  );

  // 사유 없이 기록 없는 구간 [넘기기](ackLedgerGap, reason 생략)
  const v01AfterSkip =
    gapRow && gapRow.type === 'gap'
      ? await ackLedgerGap('V01', {
          month,
          afterTripId: gapRow.afterTripId,
          beforeTripId: gapRow.beforeTripId,
        })
      : null;
  ok(
    Boolean(
      v01AfterSkip &&
        v01AfterSkip.remaining.gaps === 0 &&
        v01AfterSkip.rows.some((r) => r.type === 'gap' && r.ack != null && r.ack.reason === ''),
    ),
    '기록 없는 구간을 사유 없이 넘기면 ack 기록 및 remaining.gaps 0으로 감소',
    v01AfterSkip?.remaining,
  );

  // 확인 끝(done) 차량(V04, T41)도 마감 잠금(MONTH_CLOSED) 없이 언제든 값 수정·확인 되돌리기 가능
  const unconfirmedT41 = await unconfirmTrip('T41');
  const editedT41 = await updateTripOdo('T41', { startOdo: 31200, endOdo: 31234 });
  ok(
    unconfirmedT41.reviewStatus === 'unconfirmed' && editedT41.endOdo === 31234,
    '확인 끝 차량도 월 마감 잠금 없이 확인 되돌리기·누적 주행거리 수정 가능',
    { reviewStatus: unconfirmedT41.reviewStatus, endOdo: editedT41.endOdo },
  );
}

/** 출발·도착 일시 고치기(FR-115): 정리 저장·보완·단건 수정·관리자 수정 및 앞뒤 운행 재판정 */
async function timeEditChecks() {
  console.log('\n출발·도착 일시 고치기(FR-115)');
  resetDb();
  const E = fx.V2_DEMO_EMPLOYEE_ID;

  // V01에는 T01(25,000 -> 25,058, confirmed)과 T02(25,101 -> 25,143)가 순서대로 있다.
  const t01Before = await getTrip('T01');
  const t02Before = await getTrip('T02');
  const origT02Start = t02Before.startedAt;
  const origT02End = t02Before.endedAt!;

  // 1. 정리 저장(saveOrganize): T31(사진 운행)의 미래 시각·역전 시각 거부 및 정상 일시 수정
  const t31 = await getTrip('T31');
  const futureIso = new Date(Date.now() + 60 * 60_000).toISOString();
  const rFuture = await saveOrganize(E, [{ tripId: 'T31', destination: '판교', endedAt: futureIso }], rid());
  ok(
    rFuture.failed === 1 && rFuture.results[0]?.error?.code === 'TIME_IN_FUTURE',
    '정리 저장: 미래 시각은 TIME_IN_FUTURE 거부',
    rFuture.results[0],
  );
  const rReversed = await saveOrganize(
    E,
    [{ tripId: 'T31', destination: '판교', startedAt: t31.endedAt!, endedAt: t31.startedAt }],
    rid(),
  );
  ok(
    rReversed.failed === 1 && rReversed.results[0]?.error?.code === 'TIME_REVERSED',
    '정리 저장: 도착 ≤ 출발은 TIME_REVERSED 거부',
    rReversed.results[0],
  );

  const newStartMs = Date.parse(t31.startedAt) - 15 * 60_000;
  const newEndMs = Date.parse(t31.endedAt!) - 5 * 60_000;
  const rOk = await saveOrganize(
    E,
    [
      {
        tripId: 'T31',
        destination: '판교',
        startedAt: new Date(newStartMs).toISOString(),
        endedAt: new Date(newEndMs).toISOString(),
      },
    ],
    rid(),
  );
  const savedT31 = rOk.results[0]?.trip;
  ok(
    rOk.saved === 1 &&
      Boolean(savedT31?.edits?.some((ed) => ed.fields.includes('startedAt') && ed.fields.includes('endedAt'))),
    '정리 저장: 사진 운행의 출발·도착 일시 수정 성공 및 edits 기록',
    savedT31?.edits,
  );

  // 2. 관리자 수정(updateTripOdo)으로 T02 일시를 T01과 겹치게 옮기면 T01에도 TIME_OVERLAP 재판정 + 미확인 전환,
  //    다시 원래 시각으로 되돌리면 T01의 TIME_OVERLAP도 해소
  const overlapStart = new Date(Date.parse(t01Before.startedAt) + 10 * 60_000).toISOString();
  const overlapEnd = new Date(Date.parse(t01Before.endedAt!) - 5 * 60_000).toISOString();
  const admOverlapped = await updateTripOdo('T02', { startedAt: overlapStart, endedAt: overlapEnd });
  const t01DuringOverlap = await getTrip('T01');
  ok(
    admOverlapped.checks.some((c) => c.code === 'TIME_OVERLAP') &&
      t01DuringOverlap.checks.some((c) => c.code === 'TIME_OVERLAP') &&
      t01DuringOverlap.reviewStatus === 'unconfirmed',
    '관리자 일시 수정: 앞 운행과 겹치면 앞 운행(T01)도 재판정되어 TIME_OVERLAP 발생 및 확인 해제',
    { t01Checks: t01DuringOverlap.checks, t02Checks: admOverlapped.checks },
  );

  const admRestored = await updateTripOdo('T02', { startedAt: origT02Start, endedAt: origT02End });
  const t01AfterRestore = await getTrip('T01');
  ok(
    !admRestored.checks.some((c) => c.code === 'TIME_OVERLAP') &&
      !t01AfterRestore.checks.some((c) => c.code === 'TIME_OVERLAP') &&
      admRestored.checks.some((c) => c.code === 'ODO_GAP'),
    '관리자 일시 복원: 겹침이 풀리면 앞 운행(T01) TIME_OVERLAP 해소 및 T02 연속성(ODO_GAP) 복원',
    { t01Checks: t01AfterRestore.checks, t02Checks: admRestored.checks },
  );

  // 3. 단건 수정(patchTripDriver) 및 보완(supplementTrip) 일시 수정
  const t32 = await getTrip('T32');
  const supRev = await rejects(
    supplementTrip('T32', {
      employeeId: E,
      destination: '본사',
      startedAt: t32.endedAt!,
      endedAt: t32.startedAt,
    }),
  );
  const shiftedStart = new Date(Date.parse(t32.startedAt) - 20 * 60_000).toISOString();
  const shiftedEnd = new Date(Date.parse(t32.endedAt!) - 10 * 60_000).toISOString();
  const supSaved = await supplementTrip('T32', {
    employeeId: E,
    destination: '본사',
    startedAt: shiftedStart,
    endedAt: shiftedEnd,
  });
  const patchedAgain = await patchTripDriver('T32', {
    employeeId: E,
    startedAt: t32.startedAt,
  });
  ok(
    supRev?.code === 'TIME_REVERSED' &&
      Boolean(supSaved.edits?.some((ed) => ed.fields.includes('startedAt') && ed.fields.includes('endedAt'))) &&
      Date.parse(patchedAgain.startedAt) === Date.parse(t32.startedAt),
    '보완(supplementTrip)·단건 수정(patchTripDriver)에서 startedAt·endedAt 수정 및 검증 동작',
    { supRev: supRev?.code, edits: supSaved.edits },
  );
}

/** 날짜 표기 통일(13-display-rules.md: 12.18(금) 13:00 / 12.18(금)) 및 화면 문구 말투(~습니다/~하세요) 점검 */
async function displayAndToneChecks() {
  console.log('\n날짜 표기·말투(13-display-rules · ui-conventions 3장)');
  const sampleIso = '2026-12-18T13:00:00+09:00';
  const sampleDay = '2026-12-18';
  ok(
    dateTime(sampleIso) === '12.18(금) 13:00' &&
      fmtListDateTime(sampleIso, 2026) === '12.18(금) 13:00' &&
      mdHm(sampleIso) === '12.18(금) 13:00' &&
      fmtListDate(sampleDay, 2026) === '12.18(금)' &&
      mdOfDay(sampleDay) === '12.18(금)' &&
      reserveDayLabel(sampleDay) === '12.18(금)',
    '날짜·일시 표기: dateTime·mdHm·mdOfDay·reserveDayLabel 모두 12.18(금) 13:00 / 12.18(금) 형식 통일',
    {
      dateTime: dateTime(sampleIso),
      mdHm: mdHm(sampleIso),
      mdOfDay: mdOfDay(sampleDay),
      reserveDayLabel: reserveDayLabel(sampleDay),
    },
  );

  // 엑셀 미리 보기의 실제 칸 값은 회사 엑셀 양식 그대로(예: 12/18) 유지되어야 함
  resetDb();
  const pv = await previewExport({ form: 'logbook', from: '2026-12-01', to: '2026-12-31' });
  const firstStartDateCell = pv.table?.rows[0]?.[0] ?? '';
  ok(
    /^\d{1,2}\/\d{1,2}$/.test(firstStartDateCell),
    '엑셀 표 미리 보기의 날짜 칸 값은 실제 엑셀 양식(M/D)을 그대로 유지',
    firstStartDateCell,
  );

  // MSG 객체 전체의 문자열·함수 반환값에 ~어요/~해요/~예요/~나요 등 비격식 어미가 없는지 점검
  const informalRe = /(어요|해요|예요|에요|네요|군요|나요|까요|봐요|줘요|돼요|와요|가요|써요)[.?!]?$/;
  const badTone: string[] = [];
  // 직원 도착 단계의 질문 제목은 서비스 주인이 확정한 목업 문구 그대로(mockups/work-site-m m5-end-2·3·3b)
  const stepQuestions = new Set(['DM.where', 'DM.fuelAsk', 'DM.receiptAsk', 'DM.costAsk']);
  const walk = (prefix: string, obj: unknown) => {
    if (stepQuestions.has(prefix)) return;
    if (typeof obj === 'string') {
      if (informalRe.test(obj.trim())) badTone.push(`${prefix}: ${obj}`);
    } else if (typeof obj === 'function') {
      try {
        const res = (obj as (...args: unknown[]) => unknown)('한서진', 3, 2, '12.18(금) 13:00');
        if (typeof res === 'string' && informalRe.test(res.trim())) badTone.push(`${prefix}(): ${res}`);
      } catch {
        /* 특수 인자 함수 무시 */
      }
    } else if (obj && typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj)) walk(prefix ? `${prefix}.${k}` : k, v);
    }
  };
  walk('', MSG);
  ok(badTone.length === 0, '화면 문구(messages.ts): ~어요/~해요/~예요 등 비격식 말투 0건', badTone);
}

async function receiptBatchChecks() {
  console.log('덧붙이는 기록·주유 영수증 다중 첨부(FuelSheet·useReceiptReading)');
  resetDb();
  setMock('');

  const makeImg = (name: string, sizeBytes: number, lastModified: number) =>
    new File([new Uint8Array(sizeBytes)], name, { type: 'image/jpeg', lastModified });

  // 1) 여러 장 추가 & 최대 2장 동시 판독(나머지 대기) & 한 줄 요약 갱신
  const fastUpload = (file: File, opts: { vehicleId: string; signal: AbortSignal }) =>
    fxv2.uploadReceipt(file, { vehicleId: opts.vehicleId, signal: opts.signal, delayMs: 60 });

  const batch = new ReceiptBatchController({
    vehicleId: 'V11',
    vehicleKind: 'corporate',
    deps: { upload: fastUpload },
  });
  batch.addFiles([
    makeImg('r1.jpg', 101, 1001),
    makeImg('r2.jpg', 102, 1002),
    makeImg('r3.jpg', 103, 1003),
    makeImg('r4.jpg', 104, 1004),
  ]);
  const mid = batch.snapshot;
  const readingNow = mid.entries.filter((e) => e.status === 'reading').length;
  const waitingNow = mid.entries.filter((e) => e.status === 'waiting').length;
  ok(
    mid.entries.length === 4 && readingNow === MAX_RECEIPT_CONCURRENCY && waitingNow === 2 && mid.busy === true,
    '여러 장 추가: 4장 선택 시 동시 판독 2장 + 나머지 2장 대기',
    { total: mid.entries.length, readingNow, waitingNow },
  );
  ok(
    fuelSummaryInfo(mid.entries).text === '4건 · 읽는 중 4',
    '읽는 중 한 줄 목록 주유 요약: "4건 · 읽는 중 4"',
    fuelSummaryInfo(mid.entries),
  );

  await batch.waitForIdle();
  const settled = batch.snapshot;
  ok(
    settled.busy === false &&
      settled.entries.every(
        (e) =>
          e.status === 'done' &&
          e.liters != null &&
          e.amount != null &&
          e.card === 'corporate' &&
          /^\d+(\.\d+)?L · [\d,]+원$/.test(fuelRowValueText(e)) &&
          !isFuelEdited(e),
      ),
    '여러 장 판독 완료: 법인차량 기본 카드(법인카드) + 주유량·금액 표기 + 수정 없음',
    settled.entries.map((e) => ({ status: e.status, text: fuelRowValueText(e), card: e.card })),
  );
  ok(
    /^4건 · [\d,]+원$/.test(fuelSummaryInfo(settled.entries).text),
    '판독 완료 뒤 주유 한 줄 요약: "4건 · 합계원"',
    fuelSummaryInfo(settled.entries),
  );

  // 2) 같은 사진 중복 제외(파일 이름·크기·수정 시각 일치)
  batch.addFiles([makeImg('r1.jpg', 101, 1001)]);
  ok(batch.snapshot.entries.length === 4, '같은 영수증 사진을 다시 고르면 새 줄을 만들지 않음', batch.snapshot.entries.length);

  const dupBatch = new ReceiptBatchController({
    vehicleId: 'V11',
    vehicleKind: 'corporate',
    deps: { upload: fastUpload },
  });
  dupBatch.addFiles([
    makeImg('same.jpg', 222, 5555),
    makeImg('same.jpg', 222, 5555),
    makeImg('other.jpg', 223, 5556),
  ]);
  ok(dupBatch.snapshot.entries.length === 2, '같은 묶음 안에서 이름·크기·수정 시각이 같은 파일은 한 줄만 생성', dupBatch.snapshot.entries.length);
  await dupBatch.waitForIdle();
  dupBatch.dispose();

  // 3) 한 번에 5장 초과 선택 제한
  const overBatch = new ReceiptBatchController({
    vehicleId: 'V11',
    vehicleKind: 'corporate',
    deps: { upload: fastUpload },
  });
  overBatch.addFiles([
    makeImg('s1.jpg', 111, 3001),
    makeImg('s2.jpg', 112, 3002),
    makeImg('s3.jpg', 113, 3003),
    makeImg('s4.jpg', 114, 3004),
    makeImg('s5.jpg', 115, 3005),
    makeImg('s6.jpg', 116, 3006),
  ]);
  ok(
    overBatch.snapshot.entries.length === MAX_RECEIPT_PICK && overBatch.snapshot.notice === MSG.RCP_07,
    '5장 초과: 앞 5장만 추가하고 "한 번에 5장까지 올릴 수 있습니다." 안내',
    { count: overBatch.snapshot.entries.length, notice: overBatch.snapshot.notice },
  );
  await overBatch.waitForIdle();
  overBatch.dispose();

  // 4) 읽기 실패·주유 영수증 아님·취소 전표 → "직접 입력"(manual) 줄 + 개인차량 기본 카드 + 직접 입력 복구
  const failBatch = new ReceiptBatchController({
    vehicleId: 'VP1',
    vehicleKind: 'personal',
    deps: { upload: fastUpload },
  });
  failBatch.addFiles([
    makeImg('fail.jpg', 120, 4001),
    makeImg('coffee.jpg', 121, 4002),
    makeImg('cancel.jpg', 122, 4003),
  ]);
  await failBatch.waitForIdle();
  const failEntries = failBatch.snapshot.entries;
  ok(
    failEntries.length === 3 &&
      failEntries.every((e) => e.status === 'manual' && e.card === 'personal') &&
      failEntries[0].failKind === 'unreadable' &&
      failEntries[1].failKind === 'notFuel' &&
      failEntries[2].failKind === 'cancelOnly',
    '읽기 실패·주유 아님·취소 전표는 모두 manual("직접 입력") 줄 + 개인차량 기본 카드(개인카드)',
    failEntries.map((e) => ({ status: e.status, failKind: e.failKind, card: e.card })),
  );
  ok(
    fuelSummaryInfo(failEntries).text === '3건 · 직접 입력' && fuelSummaryInfo(failEntries).warn === true,
    '실패 줄만 있을 때 한 줄 목록 요약: "3건 · 직접 입력"',
    fuelSummaryInfo(failEntries),
  );
  // 읽기 실패 줄을 눌러 직접 값을 넣으면 done으로 바뀌되 AI가 읽은 값이 없으므로 "수정"은 붙지 않음
  failBatch.updateEntry(failEntries[0].id, { liters: 30, amount: 51000, card: 'personal' });
  const recovered = failBatch.snapshot.entries[0];
  ok(
    recovered.status === 'done' && fuelRowValueText(recovered) === '30.0L · 51,000원' && !isFuelEdited(recovered),
    '읽기 실패 줄 직접 입력 저장 시 값 표기 전환 및 AI 수정 배지 미표시',
    { status: recovered.status, text: fuelRowValueText(recovered), edited: isFuelEdited(recovered) },
  );
  failBatch.dispose();

  // 5) 카드 원탭 토글 + AI 값 고쳤을 때만 "수정" 표기 + 한 줄 요약(들른 곳) + 운행 중·도착 저장 연동
  const first = batch.snapshot.entries[0];
  batch.toggleCard(first.id);
  ok(batch.snapshot.entries[0].card === 'personal', '카드 구분 줄 토글: 법인카드 → 개인카드');
  batch.toggleCard(first.id);
  ok(batch.snapshot.entries[0].card === 'corporate', '카드 구분 줄 토글: 개인카드 → 법인카드');

  batch.updateEntry(first.id, {
    liters: first.liters,
    amount: (first.amount ?? 50000) + 1000,
    card: 'corporate',
  });
  const editedFirst = batch.snapshot.entries[0];
  ok(
    isFuelEdited(editedFirst) === true && !isFuelEdited(batch.snapshot.entries[1]),
    'AI가 읽은 값을 고친 줄에만 "수정" 표기(13-display-rules 4.9)',
    { editedFirst: isFuelEdited(editedFirst), untouchedSecond: isFuelEdited(batch.snapshot.entries[1]) },
  );

  ok(
    stopsSummaryInfo([]).text === MSG.V2C_LABEL.none &&
      stopsSummaryInfo(['대전 지사']).text === '대전 지사' &&
      stopsSummaryInfo(['대전 지사', '오창 공장']).text === '대전 지사 외 1곳',
    '한 줄 목록 들른 곳 요약: 없음 / 1곳 / 외 N곳',
  );

  // 실제 운행 시작 → 운행 중(patchTripDriver) → 도착(endTrip) 저장까지 다중 영수증 연동 확인
  const E = fx.V2_DEMO_EMPLOYEE_ID;
  const trip = await startTrip(baseStart('V11', E), rid());
  const patched = await patchTripDriver(trip.id, {
    employeeId: E,
    startedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    stops: ['대전 지사', '오창 공장'],
    fuels: batch.toFuels(),
  });
  ok(
    patched.stops?.length === 2 && patched.fuels?.length === 4 && patched.fuels[0].aiAmount !== patched.fuels[0].amount,
    '운행 중 다중 주유·들른 곳 저장(patchTripDriver): 4건 주유 + AI 원본값 보존',
    { stops: patched.stops, fuelCount: patched.fuels?.length },
  );
  const ended = await endTrip(
    trip.id,
    {
      employeeId: E,
      endOdo: (trip.startOdo ?? 31250) + 84,
      endPhotoId: null,
      endPhotoMissingReason: '터널 주차장',
      destination: '본사',
      destinationLat: null,
      destinationLng: null,
      fuel: null,
      waypoint: '',
      docNo: '',
      accountTitle: '',
      tripType: '',
      clientName: '',
      tollCost: 0,
      parkingCost: 0,
      dailyAllowance: 0,
      holidayPay: 0,
      etcCost: 0,
      expenseAccount: '',
      stops: ['대전 지사', '오창 공장'],
      fuels: batch.toFuels(),
    },
    rid(),
  );
  ok(
    ended.status === 'completed' && ended.destination === '본사' && ended.fuels?.length === 4 && ended.stops?.length === 2,
    '도착 저장(endTrip): 도착지·들른 곳·다중 주유 4건 정상 반영',
    { destination: ended.destination, stops: ended.stops, fuels: ended.fuels?.length },
  );
  batch.dispose();
}

/** 실패한 항목 수를 돌려준다 */
/** 화면 기본 가짜 데이터(관리자·직원 목업과 같은 상황, worksiteSeed.ts) */
async function worksiteChecks() {
  console.log('목업 데이터(worksite)');
  fx.useSeed('worksite');
  win().location.search = '?fixtures=reset';
  const d = fx.db();
  win().location.search = '';
  const corp = d.vehicles.filter((v) => v.kind === 'corporate');
  ok(corp.length === 10, `법인차 10대 (${corp.length})`, corp.map((v) => v.plateNo));
  ok(d.vehicles.some((v) => v.kind === 'personal' && v.plateNo === '23러4567' && v.ownerEmployeeId === 'E03'), '개인차량: 이수아 투싼 23러4567');
  // 같은 사람이 같은 시각에 두 차를 타지 않는다(반납 안 한 운행은 반납 예정 시각까지)
  const spans: { who: string; s: number; e: number; id: string }[] = [];
  for (const t of d.trips) {
    if (t.status === 'cancelled') continue;
    const r = d.reservations.find((x) => x.id === t.reservationId);
    const end = t.endedAt ?? r?.endAt ?? `${t.returnDate}T18:00:00+09:00`;
    spans.push({ who: t.employeeId, s: Date.parse(t.startedAt), e: Date.parse(end), id: t.id });
  }
  for (const r of d.reservations) if (r.status === 'active') spans.push({ who: r.employeeId, s: Date.parse(r.startAt), e: Date.parse(r.endAt), id: r.id });
  const clash: string[] = [];
  spans.forEach((a, i) => spans.slice(i + 1).forEach((b) => a.who === b.who && a.s < b.e && b.s < a.e && clash.push(`${a.id}↔${b.id}`)));
  ok(clash.length === 0, '같은 사람이 같은 시각에 두 차를 타지 않음', clash);

  const dp = await getAdminDispatch();
  // 시연 데이터는 지금 시각을 기준으로 놓여 있어, 하루 중 시각에 따라 미출발 예약 수가 늘 수 있다(레이는 늘 포함).
  ok(dp.summary.late === 2 && dp.summary.notStarted >= 1 && dp.summary.inUse === 1, `배차: 지연 2·미출발 1건 이상·운행 중 1`, dp.summary);
  const row = (plate: string) => dp.vehicles.find((v) => v.plateNo === plate);
  ok(row('11허1211')?.status.kind === 'maintenance' && !!row('11허1211')?.status.at, '그랜저: 정비 중 + 끝 날짜', row('11허1211')?.status);
  ok(row('12가3456')?.legalAlert?.level === 'overdue', 'K5: 정기검사 만료', row('12가3456')?.legalAlert);
  const ray = row('12허1212');
  ok(ray?.status.kind === 'not_started' && !ray.status.requestedAt, '레이: 미출발(요청 전)', ray?.status);
  const waiting = d.trips.filter((t) => t.kind === 'corporate' && isWaitingTrip(fxv2.view(d, t)));
  // 목업은 8건이지만 반납 안 한 운행(아이오닉 5 도착 기록 없음)은 확인 대기에 세지 않는다(17-final-scope 3.1)
  ok(waiting.length === 7, `확인 대기 ${waiting.length}건`, waiting.map((t) => `${t.id} ${t.reasonWord ?? ''}`));
  const fuelAt = d.trips.find((t) => t.id === 'T206')?.fuels?.[0]?.at;
  ok(!!fuelAt && fuelAt.endsWith('+09:00'), '주유 시각이 있음(T206)', fuelAt);

  // [확인 요청] → 예약자 홈 "담당자 요청"
  const rsvId = ray?.status.reservationId ?? '';
  const sent = await requestReservationCheck(rsvId);
  ok(sent.request.items[0]?.kind === 'reservation_check' && sent.request.items[0]?.reservationId === rsvId, '확인 요청 저장(reservation_check)', sent.request);
  const mine = await listRecordRequests(sent.request.employeeId);
  ok(mine.requests.some((r) => r.id === sent.request.id), '예약자의 기록 요청 목록에 뜸', mine.requests.map((r) => r.id));
  const dp2 = await getAdminDispatch();
  ok(!!dp2.vehicles.find((v) => v.plateNo === '12허1212')?.status.requestedAt, '배차 현황: 요청함 시각');
  fx.useSeed('legacy');
}

export async function run(): Promise<number> {
  await worksiteChecks();
  await startChecks();
  await organizeChecks();
  ruleChecks();
  await routeChecks();
  await readingChecks();
  await messageChecks();
  await adminApiChecks();
  await finalScopeAdminChecks();
  await timeEditChecks();
  await displayAndToneChecks();
  await receiptBatchChecks();
  const dm = await dmChecks();
  passed += dm.passed;
  failed += dm.failed;
  const emp = await runEmployeeChecks();
  passed += emp.passed;
  failed += emp.failed;
  console.log(`\n${passed}개 통과, ${failed}개 실패`);
  return failed;
}
