// 직원 화면(예약 · 내 기록 · 개인차량) 점검. flow.check.ts의 run()이 부른다(pnpm --dir web check).
import { ApiError, createPersonalVehicle, createReservation, getReservation, updateReservation } from './client';
import * as fx from './fixtures';
import type { Trip } from './types';
import { dayHeadOf, hmRange, mdDayOf, monthBounds, shiftMonth } from '../components/WmParts';
import { personalFuelCost, wonValue } from '../pages/more/PersonalCost';
import { purposeOf, todoOf } from '../pages/more/MyRecordsPage';
import { inspectionExpired, reservationOptions } from '../pages/reserve/options';
import { isPast, isUpcoming } from '../pages/reserve/ReserveListPage';
import { reasonText } from '../pages/reserve/ReserveForm';

type Win = { location: { search: string } };
const win = () => (globalThis as unknown as { window: Win }).window;
const resetDb = () => {
  win().location.search = '?fixtures=reset';
  fx.db();
  win().location.search = '';
};
const rid = () => `emp-${Math.random().toString(36).slice(2)}`;
const iso = (ms: number) => new Date(ms).toISOString();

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

async function reserveChecks() {
  console.log('예약(목업 m8 · m8b · w2 · w3)');
  resetDb();
  const day = '2026-12-28';
  const at = (hm: string) => `${day}T${hm}:00+09:00`;
  // 정비 중 차 하나
  const d = fx.db();
  const v04 = d.vehicles.find((v) => v.id === 'V04');
  if (v04) v04.status = 'maintenance';
  fx.commit(d);

  const mine = await createReservation({ vehicleId: 'V01', employeeId: 'E01', startAt: at('09:00'), endAt: at('12:00'), usage: 'general', destination: '판교 고객사', projectCode: '', purpose: '장비 시연' }, rid());
  ok(mine.purpose === '장비 시연', '새 예약: 방문 목적(purpose) 저장', mine);
  await createReservation({ vehicleId: 'V11', employeeId: 'E05', startAt: at('10:00'), endAt: at('11:00'), usage: 'general', destination: '수원', projectCode: '' }, rid());

  const opts = await reservationOptions(at('09:30'), at('11:30'), 'E01');
  const by = (id: string) => opts.options.find((o) => o.vehicle.id === id);
  ok(by('V11')?.available === false && by('V11')?.reason === 'reserved' && reasonText(by('V11')!) === '다른 예약 있음 · 정하린님', '쓸 수 없는 차: 다른 예약 있음 · ○○님', by('V11'));
  ok(reasonText(by('V11')!, by('V11')!.reservation?.employeeId ?? '-') === '내 예약', '쓸 수 없는 차: 본인 예약이면 "내 예약"', by('V11'));
  ok(by('V04')?.reason === 'maintenance' && reasonText(by('V04')!) === '정비 중', '쓸 수 없는 차: 정비 중', by('V04'));
  ok(by('V02')?.reason === 'inspection_expired' && reasonText(by('V02')!) === '검사 만료', '쓸 수 없는 차: 검사 만료(기한 + 31일 지남)', by('V02'));
  ok(by('V07')?.available === true && by('V07')?.reason === '', '다른 일이 없는 차는 쓸 수 있는 차', by('V07'));
  ok(opts.options.every((o) => o.vehicle.kind === 'corporate'), '개인차량은 예약 후보에 없음');
  const firstOff = opts.options.findIndex((o) => !o.available);
  ok(firstOff > 0 && opts.options.slice(firstOff).every((o) => !o.available), '쓸 수 있는 차가 먼저, 쓸 수 없는 차가 뒤');
  ok(opts.employeeConflict?.id === mine.id, '같은 시간 내 예약 알림: employeeConflict에 내 예약', opts.employeeConflict);
  const free = await reservationOptions(at('13:00'), at('14:00'), 'E01');
  ok(free.employeeConflict == null, '겹치지 않는 시간에는 알림 없음');
  const editing = await reservationOptions(at('09:30'), at('11:30'), 'E01', mine.id);
  ok(editing.employeeConflict == null && editing.options.find((o) => o.vehicle.id === 'V01')?.available === true, '변경 중에는 자기 예약을 겹침에서 뺌', editing.employeeConflict);

  const dup = await rejects(createReservation({ vehicleId: 'V07', employeeId: 'E01', startAt: at('10:00'), endAt: at('11:00'), usage: 'general', destination: '', projectCode: '' }, rid()));
  ok(dup?.status === 409 && dup.code === 'EMPLOYEE_RESERVATION_CONFLICT' && dup.conflict?.reservation.id === mine.id, '같은 사람 같은 시간 다른 차: 409 EMPLOYEE_RESERVATION_CONFLICT(서버와 같음)', dup?.code);

  // 운행 중: 최도윤의 열린 운행(V03)은 지금을 덮는 시간에 "운행 중 최도윤님"
  const now = Date.now();
  const live = await reservationOptions(iso(now - 30 * 60_000), iso(now + 60 * 60_000), 'E01');
  const v03 = live.options.find((o) => o.vehicle.id === 'V03');
  ok(v03?.reason === 'in_use' && reasonText(v03) === '운행 중 최도윤님', '쓸 수 없는 차: 운행 중 ○○님', v03);

  // 변경
  const changed = await updateReservation(mine.id, { employeeId: 'E01', vehicleId: 'V07', startAt: at('14:00'), endAt: at('16:00'), destination: '평택 고객사', purpose: '고객 미팅' });
  const again = await getReservation(mine.id);
  ok(changed.vehicleId === 'V07' && again.startAt === at('14:00') && again.purpose === '고객 미팅' && again.destination === '평택 고객사', '예약 변경: 차·시간·목적지·방문 목적', again);
  const clash = await rejects(updateReservation(mine.id, { employeeId: 'E01', startAt: at('10:00'), endAt: at('11:00'), vehicleId: 'V11' }));
  ok(clash?.code === 'RESERVATION_CONFLICT', '변경도 다른 사람 예약과 겹치면 409', clash?.code);
  const notMine = await rejects(updateReservation(mine.id, { employeeId: 'E02', purpose: 'x' }));
  ok(notMine?.code === 'NOT_OWNER', '남의 예약은 변경 못 함(403 NOT_OWNER)', notMine?.code);

  ok(isUpcoming({ ...again, status: 'active', endAt: iso(now + 3600_000) }, now) && !isUpcoming({ ...again, status: 'active', endAt: iso(now - 60_000) }, now) && isUpcoming({ ...again, status: 'in_use' }, now), '다가오는 예약: 끝나지 않은 예정 + 운행 중');
  ok(
    !isPast({ ...again, status: 'cancelled', endAt: iso(now + 86_400_000) }, now) &&
      !isUpcoming({ ...again, status: 'cancelled', endAt: iso(now + 86_400_000) }, now) &&
      isPast({ ...again, status: 'cancelled', endAt: iso(now - 60_000) }, now) &&
      isPast({ ...again, status: 'returned', endAt: iso(now - 60_000) }, now),
    '지난 예약: 끝 시각이 지난 것만(취소한 미래 예약은 어느 쪽에도 없음)',
  );
  ok(inspectionExpired('2026-11-10', at('09:00')) && !inspectionExpired('2026-11-30', at('09:00')) && !inspectionExpired(null, at('09:00')), '검사 만료 = 기한 + 31일이 지난 날');
}

async function personalChecks() {
  console.log('개인차량(목업 m9 · m9b · m9c)');
  resetDb();
  const bad = await rejects(createPersonalVehicle({ employeeId: 'E01', model: '투싼', plateNo: '23-4567' }));
  ok(bad?.code === 'PLATE_INVALID' && bad.field === 'plateNo', '차량번호 형식이 틀리면 PLATE_INVALID(번호 칸)', bad?.code);
  const v = await createPersonalVehicle({ employeeId: 'E01', model: '투싼', plateNo: '23러 4567' });
  ok(v.kind === 'personal' && v.ownerEmployeeId === 'E01' && v.plateNo === '23러4567', '개인차량 등록: 내 차, 공백 없는 번호', v);
  const dup = await rejects(createPersonalVehicle({ employeeId: 'E01', model: '투싼', plateNo: '23러4567' }));
  ok(dup?.code === 'PLATE_EXISTS', '같은 번호 다시 등록하면 PLATE_EXISTS', dup?.code);
  const fuel = personalFuelCost(96, 190);
  ok(fuel === 18240, '유류비 = 주행거리 × km당 단가(96km × 190원 = 18,240원)', fuel);
  ok(fuel + wonValue('4600') + wonValue('3000') === 25840 && wonValue('') === 0, '합계 = 유류비 + 통행료 + 주차비(25,840원), 빈칸은 0');
  ok(personalFuelCost(null, 190) === 0 && personalFuelCost(10.4, 190) === 1976, '거리가 없으면 0, 원 단위 반올림');
}

function recordChecks() {
  console.log('내 기록(목업 m7 · m7b · w1 · w1b)');
  ok(dayHeadOf('2026-12-20T08:00:00+09:00') === '12월 20일 일요일' && dayHeadOf('2026-12-20T23:30:00+09:00') === '12월 20일 일요일', '날짜 머리: "12월 20일 일요일"(KST 날짜)');
  ok(mdDayOf('2026-12-03T14:00:00+09:00') === '12.03(목)', '표 날짜: "12.03(목)"');
  ok(hmRange('2026-12-15T07:30:00+09:00', '2026-12-15T19:50:00+09:00') === '07:30~19:50' && hmRange('2026-12-20T08:00:00+09:00', null) === '08:00~', '시간: 같은 날 "07:30~19:50", 운행 중 "08:00~"');
  ok(hmRange('2026-12-13T08:00:00+09:00', '2026-12-15T18:30:00+09:00') === '08:00~12.15(화) 18:30', '시간: 다른 날 끝이면 끝 날짜도');
  ok(shiftMonth('2026-01', -1) === '2025-12' && shiftMonth('2026-12', 1) === '2027-01', '달 넘기기: 해를 넘어감');
  ok(monthBounds('2026-02').to === '2026-02-28' && monthBounds('2028-02').to === '2028-02-29' && monthBounds('2026-12').from === '2026-12-01', '달 범위: 첫날~끝날(윤년 포함)');
  // 홈 "미입력 기록"과 같은 규칙(isMissingRecord = 서버 정리 대기: 도착지·누적 주행거리가 빔)
  const base = { kind: 'corporate', status: 'completed', endedAt: '2026-12-15T19:50:00+09:00', destination: '부산 고객사', memo: '', startOdo: 1000, endOdo: 1100 } as unknown as Trip;
  ok(todoOf(base) === null, '할 일: 도착지·누적 주행거리가 있으면 할 일 없음(방문 목적은 세지 않음)');
  ok(todoOf({ ...base, destination: '' }) === '도착지 입력', '할 일: 도착지가 비면 "도착지 입력"(먼저)');
  ok(todoOf({ ...base, endOdo: null }) === '누적 주행거리 입력', '할 일: 누적 주행거리가 비면 "누적 주행거리 입력"');
  ok(todoOf({ ...base, organizeStatus: 'pending' } as Trip) === '계기판 숫자 확인' && todoOf({ ...base, organizeStatus: 'done', destination: '' } as Trip) === null, '할 일: 서버 정리 상태(organizeStatus)가 있으면 그대로 따름');
  ok(todoOf({ ...base, needsSupplement: true } as Trip) === '도착 기록 채우기', '할 일: 보완할 운행은 "도착 기록 채우기"');
  ok(purposeOf({ ...base, memo: '서류 제출' }) === '서류 제출' && purposeOf({ ...base, purpose: '고객 미팅' } as Trip) === '고객 미팅', '방문 목적 = purpose, 없으면 적요(memo)');
  ok(todoOf({ ...base, status: 'in_use', endedAt: null }) === null && todoOf({ ...base, status: 'cancelled', destination: '' }) === null, '운행 중(출발값 있음)·취소는 할 일 줄 없음');
}

/** 실패한 항목 수 */
export async function runEmployeeChecks(): Promise<{ passed: number; failed: number }> {
  await reserveChecks();
  await personalChecks();
  recordChecks();
  return { passed, failed };
}
