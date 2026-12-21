// 직원 모바일 화면(dm) 흐름 점검: pnpm --dir web check 에서 flow.check.ts가 부른다. 화면 코드가 불러오지 않는다.
// 도착 단계(어디·방문 목적·사용 구분 저장), 영수증 한 장씩, 미입력 한 건씩, 운행 시작이 예약 차로 바로 가는지.
import { endTrip, listVehicles, startTrip } from '../../api/client';
import * as fx from '../../api/fixtures';
import { listOrganize, saveOrganize } from '../../api/flow';
import type { Fuel, ReceiptUpload, Reservation, Trip, TripEndInput, Vehicle } from '../../api/types';
import { FuelSync } from '../more/fuelSync';
import { ReceiptBatchController, fuelMissingAmountIndex } from '../more/useReceiptReading';
import { EXIF_MISMATCH_MS, odoStepReady, photoTakenNote, tripTypeOf } from './dmLogic';
import { fuelTotals, inspectionExpired, isMissingRecord, josaRo, litersText, mdDay, missingKeys, nextReceiptIndex, nextReservation, purposeOf, rangeText, requestTodoText, reservedTarget, routeText, startGap, usableReservations } from './dmLogic';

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
const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
const rid = () => `dm-${Math.random().toString(36).slice(2)}`;
type Win = { location: { search: string } };
const resetDb = () => {
  const w = (globalThis as unknown as { window: Win }).window;
  w.location.search = '?fixtures=reset';
  const d = fx.db();
  w.location.search = '';
  d.adminSettings = { ...d.adminSettings, startPhotoPolicy: 'conditional' };
  fx.commit(d);
};

const H = 3600_000;
const iso = (t: number) => new Date(t).toISOString();
const veh = (id: string, over: Partial<Vehicle> = {}): Vehicle => ({
  id,
  plateNo: `${id}가1234`,
  model: '카니발',
  kind: 'corporate',
  category: '승합',
  status: 'available',
  ownerEmployeeId: null,
  lastOdo: null,
  lastDestination: null,
  deletedAt: null,
  openTrip: null,
  ...over,
});
const rsv = (id: string, vehicleId: string, start: number, end: number, over: Partial<Reservation> = {}): Reservation => ({
  id,
  vehicleId,
  plateNo: '',
  model: '카니발',
  employeeId: 'E01',
  employeeName: '',
  department: '',
  startAt: iso(start),
  endAt: iso(end),
  destination: '오창 공장',
  usage: 'general',
  projectCode: '',
  status: 'active',
  tripId: null,
  cancelReason: null,
  updatedAt: iso(start),
  ...over,
});

function logicChecks() {
  console.log('직원 화면 글자·판단(dmLogic)');
  ok(josaRo('카니발') === '로' && josaRo('투싼') === '으로' && josaRo('아이오닉 5') === '로' && josaRo('K5') === '로' && josaRo('레이') === '로', '차종 뒤 조사 로/으로(ㄹ 받침은 로)');
  ok(mdDay('2026-12-08T09:00:00+09:00') === '12.08(화)', '날짜 "12.08(화)" 두 자리');
  ok(rangeText('2026-12-23T09:00:00+09:00', '2026-12-23T12:00:00+09:00') === '12.23(수) 09:00~12:00', '같은 날 범위는 시각만 이어 씀');
  ok(rangeText('2026-12-20T08:00:00+09:00', '2026-12-22T18:00:00+09:00') === '12.20(일) 08:00 ~ 12.22(화) 18:00', '여러 날 범위');
  ok(routeText('용인 본사', ['청주 협력사', ' '], '오창 공장') === '용인 본사 → 청주 협력사 → 오창 공장', '경로: 출발지 → 경유지 → 도착지(빈 칸 뺌)');
  ok(litersText(42.6) === '42.6L' && fuelTotals([{ liters: 42.6, amount: 76700 }, { liters: 31.2, amount: 56000 }]).liters === '73.8', '주유량 단위 L, 합계 소수 한 자리');
  const g = startGap(15638, 15583);
  ok(g?.kind === 'more' && g.diff === 55 && startGap(15583, 15583) === null && startGap(15500, 15583)?.kind === 'less', '출발값이 앞 운행 도착보다 많으면 more(확인 시트), 작으면 less');
  ok(nextReceiptIndex(2, 0) === 1 && nextReceiptIndex(2, 1) === null, '영수증 한 장씩: 마지막 다음은 모음 화면');

  const now = Date.parse('2026-12-21T09:00:00+09:00');
  const v1 = veh('V1');
  const t1 = reservedTarget([rsv('R1', 'V1', now + 30 * 60_000, now + 26 * H)], [v1, veh('V2')], now);
  ok(t1?.vehicle.id === 'V1' && t1.reservation.id === 'R1', '운행 시작: 지금 앞뒤 1시간 안의 예약 차로 바로 감');
  ok(reservedTarget([rsv('R1', 'V1', now + 30 * 60_000, now + 2 * H), rsv('R2', 'V2', now + 40 * 60_000, now + 3 * H)], [v1, veh('V2')], now) === null, '예약 차가 둘이면 차 선택으로');
  ok(reservedTarget([rsv('R1', 'V1', now + 30 * 60_000, now + 2 * H)], [veh('V1', { status: 'maintenance' })], now) === null, '예약 차가 정비 중이면 차 선택으로');
  ok(
    reservedTarget([rsv('R1', 'V1', now + 30 * 60_000, now + 2 * H)], [veh('V1', { openTrip: { tripId: 'T', employeeId: 'E02', employeeName: '최도윤', startedAt: iso(now - H), startOdo: 1, returnDate: '2026-12-21', returnDatePassed: false, open: true } })], now) === null,
    '예약 차를 다른 사람이 타고 있으면 차 선택으로',
  );
  ok(reservedTarget([rsv('R1', 'V1', now + 50 * H, now + 53 * H)], [v1], now) === null, '이틀 뒤 예약은 바로 가지 않음');
  const expired = { level: 'overdue', kind: 'inspection', label: '정기검사', date: '2026-10-01', expired: true } as const;
  ok(
    inspectionExpired(veh('V1', { legalAlert: expired })) && !inspectionExpired(veh('V1', { legalAlert: { ...expired, kind: 'insurance' } })) && !inspectionExpired(v1),
    '검사 만료: legalAlert(inspection, expired)만',
  );
  ok(reservedTarget([rsv('R1', 'V1', now + 30 * 60_000, now + 2 * H)], [veh('V1', { legalAlert: expired })], now) === null, '예약 차가 검사 만료면 차 선택으로');
  ok(nextReservation([rsv('R1', 'V1', now + H, now + 2 * H), rsv('R2', 'V1', now + 50 * H, now + 53 * H)], now, 'R1')?.id === 'R2', '다음 예약: 카드에 나온 예약은 뺌');

  const base = { origin: '본사', destination: '협력사', projectCode: '', projectName: '', purpose: '', memo: '', startOdo: 1, endOdo: 2, endedAt: iso(now), startReading: '', endReading: '' } as unknown as Trip;
  ok(missingKeys(base).join(',') === 'purpose,project', '미입력 칸: 방문 목적·프로젝트만 빔', missingKeys(base));
  ok(!missingKeys({ ...base, memo: '협력사 방문' }).includes('purpose') && purposeOf({ memo: '협력사 방문' }) === '협력사 방문', '옛 데이터는 memo를 방문 목적으로');
  ok(missingKeys({ ...base, destination: '', endOdo: null } as Trip).join(',') === 'endOdo,destination,purpose,project', '도착값·도착지가 비면 그 칸부터');
}

async function fixtureChecks() {
  console.log('도착 단계·미입력 기록 저장(가짜 데이터)');
  resetDb();
  const E = fx.V2_DEMO_EMPLOYEE_ID;
  const vs = await listVehicles();
  const v = vs.find((x) => x.kind === 'corporate' && !x.openTrip && x.status !== 'maintenance')!;
  const started = await startTrip(
    { vehicleId: v.id, employeeId: E, reservationId: null, startPhotoId: null, startOdo: (v.lastOdo ?? 1000) + 1, manualReason: '사진 없음', origin: '', originLat: null, originLng: null, projectCode: '', projectName: '', usage: 'general' },
    rid(),
  );
  const end = (over: Partial<TripEndInput>): TripEndInput => ({
    endOdo: (started.startOdo ?? 0) + 120,
    endPhotoId: null,
    destination: '오창 공장',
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
    employeeId: E,
    ...over,
  });
  await sleep(1100);
  let bad: unknown = null;
  try {
    await endTrip(started.id, end({ usage: 'weekend' as never }), rid());
  } catch (e) {
    bad = e;
  }
  ok((bad as { field?: string } | null)?.field === 'usage', '도착: 사용 구분은 일반업무·출퇴근만');
  const t = await endTrip(started.id, end({ stops: ['청주 협력사'], origin: '용인 본사', usage: 'commute', purpose: '오창 출장', projectCode: 'PJ2611', projectName: '오창 2공장 설비 점검' }), rid());
  ok(
    t.origin === '용인 본사' && t.usage === 'commute' && t.purpose === '오창 출장' && t.projectCode === 'PJ2611' && t.stops?.join() === '청주 협력사' && t.destination === '오창 공장',
    '도착 2단계: 출발지·경유지·사용 구분·방문 목적·프로젝트 저장',
    t,
  );

  // 나중에 입력: 도착지를 비워 두면 미입력 기록에 남고, 한 건씩 채우면 빠진다
  const v2 = (await listVehicles()).find((x) => x.kind === 'corporate' && !x.openTrip && x.status !== 'maintenance' && x.id !== v.id)!;
  const s2 = await startTrip(
    { vehicleId: v2.id, employeeId: E, reservationId: null, startPhotoId: null, startOdo: (v2.lastOdo ?? 1000) + 1, manualReason: '사진 없음', origin: '본사', originLat: null, originLng: null, projectCode: '', projectName: '', usage: 'general' },
    rid(),
  );
  await sleep(1100);
  await endTrip(s2.id, end({ endOdo: (s2.startOdo ?? 0) + 30, destination: '' }), rid());
  const before = await listOrganize(E);
  ok(before.pending.some((p) => p.id === s2.id), '나중에 입력(도착지 없음) → 미입력 기록');
  ok(before.pending.every((p) => isMissingRecord(p)), '서버 정리 대기(pending)는 모두 isMissingRecord(홈·내 기록 같은 규칙)', before.pending.filter((p) => !isMissingRecord(p)).map((p) => p.id));
  const res = await saveOrganize(E, [{ tripId: s2.id, destination: '협력사', purpose: '협력사 방문', projectCode: 'PJ1', projectName: '설비' }], rid());
  const saved = res.results[0]?.trip;
  const after = await listOrganize(E);
  ok(res.saved === 1 && saved?.purpose === '협력사 방문' && saved.projectCode === 'PJ1' && !after.pending.some((p) => p.id === s2.id), '미입력 한 건 저장: 방문 목적·프로젝트 반영, 목록에서 빠짐', res);
}

/** 홈 [운행 시작]과 차 선택의 예약 판단, 담당자 요청 문구 */
function requestAndWindowChecks() {
  const now = Date.parse('2026-12-21T10:30:00+09:00');
  const r = { id: 'R1', vehicleId: 'V1', status: 'active', tripId: null, startAt: '2026-12-21T09:00:00+09:00', endAt: '2026-12-21T10:00:00+09:00' } as unknown as Reservation;
  const v = { id: 'V1', kind: 'corporate', status: 'available', deletedAt: null, openTrip: null } as unknown as Vehicle;
  ok(usableReservations([r], now).length === 1 && reservedTarget([r], [v], now)?.reservation.id === 'R1', '끝난 지 1시간 안 예약: 홈과 차 선택이 같이 예약 차로');
  ok(usableReservations([r], now + 3600_000).length === 0 && reservedTarget([r], [v], now + 3600_000) === null, '끝 + 1시간이 지나면 둘 다 예약 차 아님');
  ok(requestTodoText('arrival_missing') === '반납 요청' && requestTodoText('mismatch') === '계기판 숫자 확인', '담당자 요청 문구: 반납 요청 · 계기판 숫자 확인(판정 낱말 없음)');
}

/** 직원 화면 결함 회귀: 주유 저장 무한 반복, 금액만 읽힌 영수증, 읽는 중 버튼, 개인차 촬영 시각 */
async function driverBugChecks() {
  // 3. 운행 중 화면: 주유량만 넣고 금액을 비움 → 보내지 않고 한 번만 알림. 서버가 실패해도 자동으로 다시 보내지 않음
  let sent = 0;
  let entries: { status: 'done'; liters: number | null; amount: number | null }[] = [{ status: 'done', liters: 30, amount: null }];
  const toFuels = (): Fuel[] => entries.map((e) => ({ liters: e.liters, amount: e.amount, card: 'corporate', receiptUrl: null, receiptPhotoId: null, aiLiters: null, aiAmount: null }));
  const sync = new FuelSync({
    toFuels,
    missingIndex: () => fuelMissingAmountIndex(entries),
    send: async () => {
      sent += 1;
      throw new Error('400 주유량이 있으면 금액이 필요합니다');
    },
  });
  sync.changed();
  const first = await sync.auto();
  for (let i = 0; i < 50; i += 1) await sync.auto(); // 화면이 다시 그려질 때마다 effect가 부르는 것과 같다
  ok(first.kind === 'missingAmount' && first.index === 0 && sent === 0, '주유량만 있고 금액 빈 줄: 저장 요청을 보내지 않고 금액 칸 오류(missingAmount)', { first, sent });
  entries = [{ status: 'done', liters: 30, amount: 50000 }];
  sync.changed();
  const r1 = await sync.auto();
  for (let i = 0; i < 50; i += 1) await sync.auto();
  ok(r1.kind === 'failed' && sent === 1, '저장 실패 뒤 다시 그려도 같은 내용을 다시 보내지 않음(요청 1번)', { r1: r1.kind, sent });
  await sync.retry();
  ok(sent === 2 && sync.dirty, '[다시 시도]를 눌렀을 때만 한 번 더 보냄', { sent });
  let ok2 = 0;
  const sync2 = new FuelSync({ toFuels, missingIndex: () => -1, send: async () => void (ok2 += 1) });
  sync2.changed();
  await sync2.auto();
  await sync2.auto();
  ok(ok2 === 1 && !sync2.dirty, '저장 성공 뒤 바뀐 것이 없으면 다시 보내지 않음', { ok2 });

  // 4. 영수증에서 금액만 읽힘(주유량 못 읽음): 화면 값(65,000원)과 저장 값이 같아야 한다
  const upload = async (): Promise<ReceiptUpload> => ({
    photoId: 'PH-rcp-1',
    url: '/api/photos/PH-rcp-1',
    takenAt: null,
    receipt: { isFuelReceipt: true, cancelOnly: false, fuelLiters: null, fuelAmount: 65000, unitPrice: null, finalPaid: 65000, excluded: [], flags: { liters: 'unreadable' } },
  });
  const ctrl = new ReceiptBatchController({ vehicleId: 'V1', deps: { upload, createPreview: () => null, revokePreview: () => undefined } });
  ctrl.addFiles([new File([new Uint8Array([1])], 'rcp.jpg', { type: 'image/jpeg' })]);
  await ctrl.waitForIdle();
  const shown = ctrl.snapshot.entries[0];
  const fuels = ctrl.toFuels();
  ok(shown?.amount === 65000 && fuels.length === 1 && fuels[0].amount === 65000 && fuels[0].liters == null && fuels[0].receiptPhotoId === 'PH-rcp-1', '금액만 읽힌 영수증: 화면 65,000원 = 저장 65,000원', { shown: shown && { status: shown.status, amount: shown.amount }, fuels });
  const ctrl2 = new ReceiptBatchController({
    vehicleId: 'V1',
    deps: {
      upload: async () => ({ ...(await upload()), photoId: 'PH-rcp-2', receipt: { isFuelReceipt: true, cancelOnly: false, fuelLiters: 40, fuelAmount: null, unitPrice: null, finalPaid: null, excluded: [], flags: { amount: 'unreadable' } } }),
      createPreview: () => null,
      revokePreview: () => undefined,
    },
  });
  ctrl2.addFiles([new File([new Uint8Array([2])], 'rcp2.jpg', { type: 'image/jpeg' })]);
  await ctrl2.waitForIdle();
  ok(fuelMissingAmountIndex(ctrl2.snapshot.entries) === 0, '주유량만 읽힌 영수증은 저장 전에 금액 칸 오류로 잡힘');

  // 5. 사진을 읽는 중에는 [출발]·[다음]이 꺼짐. 끝나면 켜지고, 앞 운행보다 작으면 막힘(이유는 칸 아래)
  const base = { hasPhoto: true, photoId: 'PH1', inputOpen: false };
  ok(!odoStepReady({ ...base, busy: true, odo: null }), '읽는 중: 출발·다음 꺼짐');
  ok(!odoStepReady({ ...base, photoId: null, busy: true, odo: null }), '올리는 중(사진 ID 전): 꺼짐');
  ok(odoStepReady({ ...base, busy: false, odo: 52000 }), '읽기 끝(값 있음): 켜짐');
  ok(!odoStepReady({ ...base, busy: false, odo: 41000, blocked: true }), '읽은 값이 출발보다 작음: 막힘');
  ok(!odoStepReady({ ...base, busy: false, inputOpen: true, odo: null }) && odoStepReady({ ...base, busy: false, inputOpen: true, odo: 52000 }), '읽기 실패: 직접 입력 칸에 값을 넣어야 켜짐');

  // 2. 개인차 촬영 시각: EXIF 없으면 "미확인", 하루 이상 다르면 경고(서버 EXIF_MISSING·EXIF_MISMATCH와 같은 기준)
  const at = Date.parse('2026-12-21T09:00:00+09:00');
  ok(photoTakenNote(undefined, at) === null, '올리는 중이면 촬영 시각 줄 없음');
  ok(photoTakenNote(null, at)?.missing === true && photoTakenNote(null, at)?.value === '미확인', 'EXIF 없음 → 미확인');
  ok(photoTakenNote('2026-12-21T08:50:00+09:00', at)?.tone === undefined, '같은 때 찍은 사진은 경고 없음');
  ok(photoTakenNote(new Date(at - EXIF_MISMATCH_MS).toISOString(), at)?.far === true, '24시간 이상 다름 → 경고');
  ok(tripTypeOf('국내출장') === '국내출장' && tripTypeOf('') === '외근' && tripTypeOf('아무거나') === '외근', '외근·출장 구분: 정산서 목록 값만, 기본 외근');
}

/** 실패 수를 돌려준다 */
export async function dmChecks(): Promise<{ passed: number; failed: number }> {
  logicChecks();
  requestAndWindowChecks();
  await driverBugChecks();
  await fixtureChecks();
  return { passed, failed };
}
