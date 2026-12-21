// 운영 통계·정비·내 기록 API (docs/archive/hackathon/planning/fleet-rules.md).
// client.ts와 같은 방식: 모든 함수가 가짜 데이터 구현(USE_FIXTURES)을 함께 가진다.
// 가짜 데이터 모드는 listTrips/listVehicles 결과로 화면에서 계산하고, 정비 기록·차량 정보는 localStorage에 둔다.
import { ApiError, USE_FIXTURES, getAdminSettings, listTrips, listVehicles, tripStatus } from './client';
import type { Trip, Vehicle, VehicleKind } from './types';
import { companyReady, fuelList, isCancelled, isRouteTrip, previousTrip } from './rules';
import { kstDate, ms } from '../format';
import { fixtureSeedKind } from './fixtures';
import { loadWorksite } from './worksiteSeed';

// ───────────────────────── 타입 ─────────────────────────

export interface StatsQuery {
  from: string;
  to: string;
  vehicleId?: string;
  kind?: VehicleKind;
}

export interface StatsSummary {
  distanceKm: number;
  trips: number;
  fuelLiters: number;
  fuelAmount: number;
  checkCount: number;
  mismatchCount: number;
  unconfirmed: number;
  /** 확인하지 않은 불일치·확인 필요(overview.review.waiting과 같은 기준) */
  waitingCount?: number;
  gapCount: number;
  gapKm: number;
}

export interface VehicleStats {
  vehicleId: string;
  plateNo: string;
  model: string;
  kind: VehicleKind;
  trips: number;
  distanceKm: number;
  commuteKm: number;
  /** 0–1 */
  businessRatio: number;
  /** 0–1 */
  commuteRatio: number;
  activeDays: number;
  /** 0–1 */
  utilization: number;
  fuelLiters: number;
  fuelAmount: number;
  fuelByCard: { corporate: number; personal: number };
  fuelCost: number;
  tollCost: number;
  parkingCost: number;
  totalCost: number;
  gapCount: number;
  checkCount: number;
  mismatchCount: number;
  /** 이 차를 쓴 사람(끝난 운행). 예전 서버는 칸이 없다 */
  users?: StatsUse[];
}

/** 한 사람이 한 차를 쓴 것(server stats.go statsUse). 차의 users면 id·name·sub = 사원·이름·부서, 사람의 cars면 차·차종·번호 */
export interface StatsUse {
  id: string;
  name: string;
  sub: string;
  trips: number;
  distanceKm: number;
  /** 운행 출발일(YYYY-MM-DD) */
  days: string[];
  /** 이 운행들의 주유(모든 건의 L, 금액은 카드별) */
  fuelLiters?: number;
  fuelByCard?: { corporate: number; personal: number };
}

export interface EmployeeStats {
  employeeId: string;
  name: string;
  department: string;
  trips: number;
  distanceKm: number;
  totalCost: number;
  fuelLiters?: number;
  fuelByCard?: { corporate: number; personal: number };
  cars?: StatsUse[];
}

export interface DepartmentStats {
  department: string;
  trips: number;
  distanceKm: number;
  totalCost: number;
}

export interface FuelCardStats {
  count: number;
  liters: number;
  amount: number;
}

export interface Stats {
  /** 세는 기준 문구 */
  basis?: string;
  period: { from: string; to: string; businessDays: number };
  summary: StatsSummary;
  vehicles: VehicleStats[];
  employees: EmployeeStats[];
  departments: DepartmentStats[];
  fuelByCard: { corporate: FuelCardStats; personal: FuelCardStats };
}

export type AlertKind = 'inspection' | 'insurance' | 'consumable';
export type AlertBasis = '법정' | '권장' | '자체';
export type AlertLevel = 'info' | 'check' | 'mismatch';
/** 정비 알림 묶음 */
export type AlertGroup = 'legal' | 'consumable' | 'unknown_base';

export interface MaintenanceAlert {
  vehicleId: string;
  plateNo: string;
  model: string;
  kind: AlertKind;
  group?: AlertGroup;
  item: string;
  basis: AlertBasis;
  dueAt: string | null;
  dueOdo: number | null;
  remainingDays: number | null;
  remainingKm: number | null;
  level: AlertLevel;
  message: string;
  fineEstimate: number | null;
  noRecord: boolean;
  /** 남은 km를 최근 90일 하루 평균으로 나눠 본 예상 날짜(YYYY-MM-DD). 계산할 수 없으면 없음(09-api 15.4) */
  dueDateEstimate?: string | null;
}

/** 서버 응답에 group이 없어도 같은 규칙으로 묶는다 */
export function alertGroupOf(a: Pick<MaintenanceAlert, 'group' | 'kind' | 'noRecord'>): AlertGroup {
  if (a.group === 'legal' || a.group === 'consumable' || a.group === 'unknown_base') return a.group;
  if (a.kind === 'inspection' || a.kind === 'insurance') return 'legal';
  if (a.noRecord) return 'unknown_base';
  return 'consumable';
}

/** 메뉴 배지 수 = 법정(검사·보험) 지남·임박만(17-final-scope.md 2.1) */
export function legalUrgentAlertCount(alerts: MaintenanceAlert[]): number {
  return alerts.filter((a) => alertGroupOf(a) === 'legal' && (a.level === 'mismatch' || a.level === 'check')).length;
}

export const MAINTENANCE_ITEMS = [
  '엔진오일·필터',
  '타이어 위치 교환',
  '브레이크액',
  '실내 공조 필터',
  '에어클리너',
  '정기검사',
  '보험 갱신',
  '수리',
  '기타',
] as const;
export type MaintenanceItem = (typeof MAINTENANCE_ITEMS)[number];

export interface MaintenanceRecord {
  id: string;
  vehicleId: string;
  date: string;
  odo: number | null;
  item: string;
  cost: number | null;
  vendor: string;
  memo: string;
  createdBy: string;
  /** 정기검사·보험 갱신: 이 기록으로 정한 다음 만료일(YYYY-MM-DD) */
  nextDueAt?: string | null;
}

export interface MaintenanceInput {
  date: string;
  odo: number | null;
  item: string;
  cost: number | null;
  vendor: string;
  memo: string;
  employeeId: string;
  /** 정기검사·보험 갱신의 다음 만료일. 비우면 서버가 검사일 + 2년(보험 + 1년) */
  nextDueAt?: string | null;
}

/** 정기검사·보험 갱신 기록의 기본 다음 만료일: 검사 + 2년(승합·화물 차령 4년 넘으면 1년), 보험 + 1년 (서버 fleet.NextDue와 같음) */
export function defaultNextDue(item: string, date: string, fleet?: Pick<FleetInfo, 'registeredAt'>, category?: string): string | null {
  if (!date) return null;
  if (item === '보험 갱신') return addMonths(date, 12);
  if (item !== '정기검사') return null;
  const van = category === '승합' || category === '화물';
  const old = van && fleet?.registeredAt != null && date > addMonths(fleet.registeredAt, 48);
  return addMonths(date, old ? 12 : 24);
}

export type Ownership = 'owned' | 'lease' | 'rent';

export interface FleetInfo {
  registeredAt: string | null;
  ownership: Ownership;
  inspectionDueAt: string | null;
  insuranceDueAt: string | null;
  harshUse: boolean;
  turbo: boolean;
}

// ───────────────────────── 요청 ─────────────────────────

async function call<T>(url: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: ctrl.signal });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw new ApiError(0, 'TIMEOUT', '요청 시간이 지났습니다');
    throw new ApiError(0, 'NETWORK', (err as Error)?.message ?? '네트워크 오류');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { code?: string; message?: string; field?: string } | null;
    const code = body?.code ?? (res.status === 404 ? 'NOT_FOUND' : res.status >= 500 ? 'INTERNAL' : `HTTP_${res.status}`);
    throw new ApiError(res.status, code, body?.message ?? `요청에 실패했습니다 (${res.status})`, { field: body?.field });
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

function qs(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

const wait = (n: number) => new Promise((r) => setTimeout(r, n));

// ───────────────────────── 날짜 ─────────────────────────

const DAY = 86_400_000;
const dayNum = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10));
const ymdOf = (n: number) => new Date(n).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((dayNum(to) - dayNum(from)) / DAY);
export function addMonths(ymd: string, months: number): string {
  const d = new Date(dayNum(ymd));
  d.setUTCMonth(d.getUTCMonth() + months);
  return ymdOf(d.getTime());
}
export const addDays = (ymd: string, n: number) => ymdOf(dayNum(ymd) + n * DAY);

/** 기간 안 영업일(주말 제외) */
export function businessDays(from: string, to: string): number {
  let n = 0;
  for (let t = dayNum(from); t <= dayNum(to); t += DAY) {
    const w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) n += 1;
  }
  return n;
}

/** 그 달 1일 ~ 말일. 오늘이 든 달은 오늘까지(아직 안 온 날을 영업일로 세지 않게) */
/**
 * 한 사람 한 달 요약(끝난 운행만, 개인·법인 모두). 홈 "이번 달"과 내 기록 합계가 같은 규칙을 쓴다.
 * trips는 그 사람 운행. 날짜는 출발 시각의 KST 날짜로 range 안에 드는 것.
 */
export function monthSummary(trips: Trip[], range: { from: string; to: string } = monthRange(0)): { count: number; km: number; check: number } {
  const done = trips.filter((t) => {
    const d = kstDate(new Date(t.startedAt));
    return tripStatus(t) === 'completed' && d >= range.from && d <= range.to;
  });
  return {
    count: done.length,
    km: done.reduce((s, t) => s + Math.max(0, t.distanceKm ?? 0), 0),
    check: done.filter((t) => t.reviewStatus !== 'confirmed' && (t.level === 'check' || t.level === 'mismatch')).length,
  };
}

export function monthRange(offset = 0, base = kstDate()): { from: string; to: string } {
  const first = addMonths(`${base.slice(0, 7)}-01`, offset);
  const last = addDays(addMonths(first, 1), -1);
  const today = kstDate();
  return { from: first, to: first <= today && today < last ? today : last };
}

/** 기간 끝이 오늘을 넘으면 오늘까지로 자른다(가동률 분모가 미래 영업일을 세지 않게) */
function clampToToday(q: StatsQuery): StatsQuery {
  const today = kstDate();
  return q.from <= today && q.to > today ? { ...q, to: today } : q;
}

// ───────────────────────── 운영 통계 ─────────────────────────

/** 한 운행의 비용: 법인차는 주유 금액, 개인차는 거리 × 단가 + 통행료 + 주차비 (fleet-rules 5장) */
export function tripCost(t: Trip, ratePerKm: number): { fuel: number; toll: number; parking: number; other: number; total: number } {
  const fuel = t.kind === 'personal' ? Math.max(0, t.distanceKm ?? 0) * ratePerKm : (t.fuel?.amount ?? 0);
  const toll = t.tollCost ?? 0;
  const parking = t.parkingCost ?? 0;
  // 일비·휴일 근무·기타: 도착 화면 합계와 엑셀 합계에 들어가므로 여기서도 더한다
  const other = (t.dailyAllowance ?? 0) + (t.holidayPay ?? 0) + (t.etcCost ?? 0);
  return { fuel, toll, parking, other, total: fuel + toll + parking + other };
}

/** 한 운행이 차를 쓴 평일들(출발일부터 도착일까지, 기간 끝까지). 서버 stats.go와 같다(FR-121) */
function weekdaysUsed(t: Trip, until: string): string[] {
  const first = kstDate(new Date(t.startedAt));
  const last = t.endedAt ? kstDate(new Date(t.endedAt)) : first;
  const stop = Math.min(dayNum(last < first ? first : last), dayNum(until));
  const out: string[] = [];
  for (let d = dayNum(first); d <= stop; d += DAY) {
    const w = new Date(d).getUTCDay();
    if (w !== 0 && w !== 6) out.push(new Date(d).toISOString().slice(0, 10));
  }
  return out;
}

const STATS_BASIS = '출발일 기준 · 취소 제외 · 끝난 운행 집계';

function computeStats(trips: Trip[], allTrips: Trip[], vehicles: Vehicle[], rate: number, q: StatsQuery): Stats {
  // 서버 stats.go처럼: 끝난 운행 중 누적 주행거리가 다 있는 것(구간 거리 운행은 거리만 있으면)
  const done = trips.filter((t) => tripStatus(t) === 'completed' && (isRouteTrip(t) ? t.distanceKm != null : t.startOdo != null && t.endOdo != null));
  const today = kstDate();
  const utilTo = q.from <= today && q.to > today ? today : q.to;
  const bdays = businessDays(q.from, utilTo);
  const card = () => ({ count: 0, liters: 0, amount: 0 });
  const fuelByCard = { corporate: card(), personal: card() };
  const summary: StatsSummary = {
    distanceKm: 0,
    trips: 0,
    fuelLiters: 0,
    fuelAmount: 0,
    checkCount: 0,
    mismatchCount: 0,
    unconfirmed: 0,
    waitingCount: 0,
    gapCount: 0,
    gapKm: 0,
  };
  const nonCancelledAll = allTrips.filter((t) => !isCancelled(t));
  const activeInPeriod = trips.filter((t) => !isCancelled(t));

  const byVehicle = new Map<string, Trip[]>();
  const activeByVehicle = new Map<string, Trip[]>();
  if (!q.kind || q.kind === 'corporate') {
    for (const v of vehicles) {
      if (v.kind === 'corporate' && !v.deletedAt && (!q.vehicleId || q.vehicleId === v.id)) {
        byVehicle.set(v.id, []);
        activeByVehicle.set(v.id, []);
      }
    }
  }
  for (const t of done) byVehicle.set(t.vehicleId, [...(byVehicle.get(t.vehicleId) ?? []), t]);
  for (const t of activeInPeriod) {
    activeByVehicle.set(t.vehicleId, [...(activeByVehicle.get(t.vehicleId) ?? []), t]);
    if (!byVehicle.has(t.vehicleId)) byVehicle.set(t.vehicleId, []);
  }

  for (const t of activeInPeriod) {
    if (tripStatus(t) === 'completed' && t.reviewStatus !== 'confirmed') {
      summary.unconfirmed += 1;
      if (t.level === 'mismatch') {
        summary.mismatchCount += 1;
        summary.waitingCount = (summary.waitingCount ?? 0) + 1;
      } else if (t.level === 'check') {
        summary.checkCount += 1;
        summary.waitingCount = (summary.waitingCount ?? 0) + 1;
      }
    }
    if (t.checks.some((c) => c.code === 'ODO_GAP')) {
      summary.gapCount += 1;
      const prev = previousTrip(t, nonCancelledAll);
      if (prev && prev.endOdo != null && t.startOdo != null && t.startOdo > prev.endOdo) {
        summary.gapKm += t.startOdo - prev.endOdo;
      }
    }
  }

  const vStats: VehicleStats[] = [];
  for (const [vehicleId, list] of byVehicle) {
    const v = vehicles.find((x) => x.id === vehicleId);
    const activeList = activeByVehicle.get(vehicleId) ?? [];
    if (!v && list.length === 0 && activeList.length === 0) continue;
    const refTrip = list[0] ?? activeList[0];
    const sorted = [...list].sort((a, b) => ms(a.startedAt) - ms(b.startedAt));
    const s: VehicleStats = {
      vehicleId,
      plateNo: v?.plateNo ?? refTrip.plateNo,
      model: v?.model ?? refTrip.model,
      kind: v?.kind ?? refTrip.kind,
      trips: list.length,
      distanceKm: 0,
      commuteKm: 0,
      businessRatio: 0,
      commuteRatio: 0,
      activeDays: new Set(list.flatMap((t) => weekdaysUsed(t, utilTo))).size,
      utilization: 0,
      fuelLiters: 0,
      fuelAmount: 0,
      fuelByCard: { corporate: 0, personal: 0 },
      fuelCost: 0,
      tollCost: 0,
      parkingCost: 0,
      totalCost: 0,
      gapCount: activeList.filter((t) => t.checks.some((c) => c.code === 'ODO_GAP')).length,
      checkCount: activeList.filter((t) => tripStatus(t) === 'completed' && t.reviewStatus !== 'confirmed' && t.level === 'check').length,
      mismatchCount: activeList.filter((t) => tripStatus(t) === 'completed' && t.reviewStatus !== 'confirmed' && t.level === 'mismatch').length,
    };
    let otherCost = 0;
    for (const t of sorted) {
      const dist = Math.max(0, t.distanceKm ?? 0);
      s.distanceKm += dist;
      if (t.usage === 'commute') s.commuteKm += dist;
      // 주유는 운행의 모든 건(FR-123). 카드별 나누기는 카드가 있는 건만
      for (const f of fuelList(t)) {
        s.fuelLiters += f.liters ?? 0;
        s.fuelAmount += f.amount ?? 0;
        if (f.card !== 'corporate' && f.card !== 'personal') continue;
        s.fuelByCard[f.card] += f.amount ?? 0;
        const c = fuelByCard[f.card];
        c.count += 1;
        c.liters += f.liters ?? 0;
        c.amount += f.amount ?? 0;
      }
      const cost = tripCost(t, rate);
      s.fuelCost += cost.fuel;
      s.tollCost += cost.toll;
      s.parkingCost += cost.parking;
      otherCost += cost.other;
    }
    s.totalCost = s.fuelCost + s.tollCost + s.parkingCost + otherCost;
    // 지금 앱은 사적 사용을 받지 않으므로 기록된 운행은 모두 업무(출퇴근 포함)
    s.businessRatio = s.distanceKm > 0 ? 1 : 0;
    s.commuteRatio = s.distanceKm > 0 ? s.commuteKm / s.distanceKm : 0;
    s.utilization = bdays > 0 ? Math.min(1, s.activeDays / bdays) : 0;
    summary.distanceKm += s.distanceKm;
    summary.trips += s.trips;
    summary.fuelLiters += s.fuelLiters;
    summary.fuelAmount += s.fuelAmount;
    vStats.push(s);
  }
  vStats.sort((a, b) => b.distanceKm - a.distanceKm || a.vehicleId.localeCompare(b.vehicleId));

  const emp = new Map<string, EmployeeStats>();
  const dept = new Map<string, DepartmentStats>();
  const vUses = new Map<string, Map<string, StatsUse>>();
  const eUses = new Map<string, Map<string, StatsUse>>();
  type TripFuel = { liters: number; corp: number; pers: number };
  const addUse = (bucket: Map<string, Map<string, StatsUse>>, key: string, id: string, name: string, sub: string, dist: number, day: string, fu: TripFuel) => {
    const m = bucket.get(key) ?? new Map<string, StatsUse>();
    bucket.set(key, m);
    const u = m.get(id) ?? { id, name, sub, trips: 0, distanceKm: 0, days: [], fuelLiters: 0, fuelByCard: { corporate: 0, personal: 0 } };
    u.trips += 1;
    u.distanceKm += dist;
    u.fuelLiters = (u.fuelLiters ?? 0) + fu.liters;
    u.fuelByCard!.corporate += fu.corp;
    u.fuelByCard!.personal += fu.pers;
    if (!u.days.includes(day)) u.days.push(day);
    m.set(id, u);
  };
  const usesOf = (m: Map<string, StatsUse> | undefined): StatsUse[] =>
    [...(m?.values() ?? [])].map((u) => ({ ...u, days: [...u.days].sort(), fuelLiters: Math.round((u.fuelLiters ?? 0) * 100) / 100 })).sort((a, b) => a.days[0].localeCompare(b.days[0]) || a.id.localeCompare(b.id));
  for (const t of done) {
    const dist = Math.max(0, t.distanceKm ?? 0);
    const cost = tripCost(t, rate).total;
    const e = emp.get(t.employeeId) ?? {
      employeeId: t.employeeId,
      name: t.employeeName,
      department: t.department,
      trips: 0,
      distanceKm: 0,
      totalCost: 0,
      fuelLiters: 0,
      fuelByCard: { corporate: 0, personal: 0 },
    };
    e.trips += 1;
    e.distanceKm += dist;
    e.totalCost += cost;
    const fu: TripFuel = { liters: 0, corp: 0, pers: 0 };
    for (const f of fuelList(t)) {
      fu.liters += f.liters ?? 0;
      if (f.card === 'corporate') fu.corp += f.amount ?? 0;
      if (f.card === 'personal') fu.pers += f.amount ?? 0;
    }
    e.fuelLiters = (e.fuelLiters ?? 0) + fu.liters;
    e.fuelByCard!.corporate += fu.corp;
    e.fuelByCard!.personal += fu.pers;
    emp.set(t.employeeId, e);
    const day = kstDate(new Date(t.startedAt));
    const v = vStats.find((x) => x.vehicleId === t.vehicleId);
    addUse(vUses, t.vehicleId, t.employeeId, e.name, e.department, dist, day, fu);
    addUse(eUses, t.employeeId, t.vehicleId, v?.model ?? t.model, v?.plateNo ?? t.plateNo, dist, day, fu);
    const d = dept.get(t.department) ?? { department: t.department, trips: 0, distanceKm: 0, totalCost: 0 };
    d.trips += 1;
    d.distanceKm += dist;
    d.totalCost += cost;
    dept.set(t.department, d);
  }
  const byUse = <T extends { trips: number; distanceKm: number }>(a: T, b: T) => b.trips - a.trips || b.distanceKm - a.distanceKm;
  for (const s of vStats) s.users = usesOf(vUses.get(s.vehicleId));
  for (const e of emp.values()) {
    e.cars = usesOf(eUses.get(e.employeeId));
    e.fuelLiters = Math.round((e.fuelLiters ?? 0) * 100) / 100;
  }

  return {
    basis: STATS_BASIS,
    period: { from: q.from, to: q.to, businessDays: bdays },
    summary,
    vehicles: vStats,
    employees: [...emp.values()].sort(byUse),
    departments: [...dept.values()].sort(byUse),
    fuelByCard,
  };
}

export async function getStats(query: StatsQuery): Promise<Stats> {
  const q = clampToToday(query);
  if (USE_FIXTURES) {
    const [allTrips, vehicles, settings] = await Promise.all([
      listTrips(),
      listVehicles({ includeDeleted: true }),
      getAdminSettings(),
    ]);
    const trips = allTrips.filter((t) => {
      const d = kstDate(new Date(t.startedAt));
      return d >= q.from && d <= q.to && (!q.kind || t.kind === q.kind) && (!q.vehicleId || t.vehicleId === q.vehicleId);
    });
    await wait(150);
    return computeStats(trips, allTrips, vehicles, settings.fuelRatePerKm, q);
  }
  const res = await call<Stats>(`/api/stats${qs({ from: q.from, to: q.to, vehicleId: q.vehicleId, kind: q.kind })}`);
  return { ...res, basis: res.basis ?? STATS_BASIS };
}

// ───────────────────────── 정비: 가짜 데이터 ─────────────────────────

// v2: 관리자 목업과 같은 차량 정보·정비 이력(worksiteSeed.ts). ?fixtures=reset 하면 fixtures.ts가 같이 지운다
const MKEY = 'break.ops.maintenance.v2';
interface MaintDb {
  records: MaintenanceRecord[];
  fleet: Record<string, FleetInfo>;
}

const SEED_FLEET: Record<string, FleetInfo> = {
  V01: { registeredAt: '2022-03-15', ownership: 'owned', inspectionDueAt: '2027-01-08', insuranceDueAt: '2027-03-01', harshUse: true, turbo: false },
  V02: { registeredAt: '2021-06-20', ownership: 'lease', inspectionDueAt: '2026-11-10', insuranceDueAt: '2027-06-20', harshUse: true, turbo: false },
  V03: { registeredAt: '2024-02-01', ownership: 'rent', inspectionDueAt: null, insuranceDueAt: '2026-12-26', harshUse: true, turbo: false },
  V04: { registeredAt: '2025-09-01', ownership: 'owned', inspectionDueAt: null, insuranceDueAt: '2027-09-01', harshUse: true, turbo: true },
};

const rec = (id: string, vehicleId: string, date: string, odo: number, item: string, cost: number, vendor: string, memo = ''): MaintenanceRecord => ({
  id,
  vehicleId,
  date,
  odo,
  item,
  cost,
  vendor,
  memo,
  createdBy: 'E06',
});

const SEED_RECORDS: MaintenanceRecord[] = [
  rec('M01', 'V01', '2026-09-20', 22800, '엔진오일·필터', 89000, '스피드메이트 성수점'),
  rec('M02', 'V01', '2026-03-10', 18000, '타이어 위치 교환', 30000, '타이어뱅크 성수점'),
  rec('M03', 'V01', '2026-01-05', 16000, '실내 공조 필터', 25000, '스피드메이트 성수점'),
  rec('M04', 'V02', '2026-05-02', 33000, '엔진오일·필터', 120000, '기아 오토큐 성동'),
  rec('M05', 'V02', '2026-06-01', 36000, '타이어 위치 교환', 30000, '기아 오토큐 성동'),
  rec('M06', 'V02', '2026-06-01', 36000, '실내 공조 필터', 28000, '기아 오토큐 성동'),
  rec('M07', 'V02', '2025-02-10', 30000, '에어클리너', 35000, '기아 오토큐 성동'),
  rec('M08', 'V02', '2026-11-20', 39200, '수리', 480000, '성수 공업사', '뒷범퍼 교체'),
  rec('M09', 'V03', '2026-10-01', 14000, '타이어 위치 교환', 30000, '현대 블루핸즈 성수'),
  rec('M10', 'V03', '2026-10-01', 14000, '실내 공조 필터', 25000, '현대 블루핸즈 성수'),
  rec('M11', 'V04', '2026-09-05', 5000, '엔진오일·필터', 95000, '현대 블루핸즈 성수'),
  rec('M12', 'V04', '2026-09-05', 5000, '타이어 위치 교환', 30000, '현대 블루핸즈 성수'),
  rec('M13', 'V04', '2026-09-05', 5000, '실내 공조 필터', 25000, '현대 블루핸즈 성수'),
];

/** 가짜 데이터 처음 상태: worksite(관리자 목업)의 차량 정보·정비 이력. 예전 값(SEED_*)은 legacy 점검용 */
function worksiteMaintDb(): MaintDb {
  if (fixtureSeedKind() === 'legacy') return { records: SEED_RECORDS, fleet: SEED_FLEET };
  const w = loadWorksite(Date.now());
  const fleet: Record<string, FleetInfo> = {};
  for (const v of w.vehicles) {
    if (v.kind !== 'corporate') continue;
    fleet[v.id] = {
      registeredAt: (v.registeredAt as string | null) ?? null,
      ownership: ((v.ownership as Ownership) || 'owned'),
      inspectionDueAt: (v.inspectionDueAt as string | null) ?? null,
      insuranceDueAt: (v.insuranceDueAt as string | null) ?? null,
      harshUse: (v.harshUse as boolean | undefined) ?? true,
      turbo: (v.turbo as boolean | undefined) ?? false,
    };
  }
  const records = w.maintenance.map((m) => ({ ...m, createdBy: m.createdBy ?? 'E06' }));
  return { records, fleet };
}

function mdb(): MaintDb {
  try {
    const raw = localStorage.getItem(MKEY);
    if (raw) return JSON.parse(raw) as MaintDb;
  } catch {
    /* 처음 상태로 */
  }
  const seed: MaintDb = worksiteMaintDb();
  mcommit(seed);
  return seed;
}
function mcommit(d: MaintDb) {
  try {
    localStorage.setItem(MKEY, JSON.stringify(d));
  } catch {
    /* 메모리에만 */
  }
}

const DEFAULT_FLEET: FleetInfo = { registeredAt: null, ownership: 'owned', inspectionDueAt: null, insuranceDueAt: null, harshUse: true, turbo: false };

/** 서버 모드에서는 차량 객체에 같은 이름의 필드가 붙어 온다고 보고 읽는다(없으면 기본값) */
export function fleetFromVehicle(v: Vehicle): FleetInfo {
  if (USE_FIXTURES) return { ...DEFAULT_FLEET, ...(mdb().fleet[v.id] ?? {}) };
  const x = v as Vehicle & Partial<FleetInfo> & { fleet?: Partial<FleetInfo> };
  const src = { ...x, ...(x.fleet ?? {}) };
  return {
    registeredAt: src.registeredAt ?? null,
    ownership: src.ownership || 'owned',
    inspectionDueAt: src.inspectionDueAt ?? null,
    insuranceDueAt: src.insuranceDueAt ?? null,
    harshUse: src.harshUse ?? true,
    turbo: src.turbo ?? false,
  };
}

const isEv = (model: string) => /아이오닉|EV|일렉트릭|전기/i.test(model);
const isVanOrTruck = (v: Vehicle) => v.category === '승합' || v.category === '화물' || /카니발|스타리아|포터|봉고/.test(v.model);

/** 정기검사 주기(개월): 비사업용 승용 최초 4년(2025 이후 신규 5년) 이후 2년, 승합·화물 소형 차령 4년 이하 2년 초과 1년 */
function nextInspection(v: Vehicle, f: FleetInfo, lastInspection: string | null, today: string): { due: string; computed: boolean } | null {
  if (f.inspectionDueAt) return { due: f.inspectionDueAt, computed: false };
  if (!f.registeredAt) return null;
  const reg = f.registeredAt;
  const interval = (at: string) => (isVanOrTruck(v) ? (daysBetween(reg, at) > 4 * 365 ? 12 : 24) : 24);
  if (lastInspection) return { due: addMonths(lastInspection, interval(lastInspection)), computed: true };
  let due = isVanOrTruck(v) ? addMonths(reg, 24) : addMonths(reg, reg >= '2025-01-01' ? 60 : 48);
  while (daysBetween(today, due) < -31) due = addMonths(due, interval(due));
  return { due, computed: true };
}

const CONSUMABLES: { item: string; km: number; months: number | null; harshKm?: number; harshMonths?: number | null; skipEv?: boolean }[] = [
  { item: '엔진오일·필터', km: 15000, months: 12, harshKm: 7500, harshMonths: 6, skipEv: true },
  { item: '타이어 위치 교환', km: 10000, months: 12 },
  { item: '브레이크액', km: 50000, months: null },
  { item: '실내 공조 필터', km: 15000, months: 12 },
  { item: '에어클리너', km: 40000, months: null, skipEv: true },
];

/** 그 차에 해당하는 소모품 항목(전기차는 엔진오일·에어클리너 없음) */
export function consumableItemsFor(model: string): string[] {
  return CONSUMABLES.filter((c) => !(c.skipEv && isEv(model))).map((c) => c.item);
}

/** 소모품 교환 주기(fleet-rules 3장). 가혹 조건이면 엔진오일 절반, 터보면 10,000km(가혹 5,000km). 정의가 없으면 null */
export function consumableInterval(item: string, f: Pick<FleetInfo, 'harshUse' | 'turbo'>): { km: number; months: number | null } | null {
  const c = CONSUMABLES.find((x) => x.item === item);
  if (!c) return null;
  let kmInt = f.harshUse && c.harshKm ? c.harshKm : c.km;
  if (c.item === '엔진오일·필터' && f.turbo) kmInt = f.harshUse ? 5000 : 10000;
  const months = f.harshUse && c.harshMonths !== undefined ? c.harshMonths : c.months;
  return { km: kmInt, months };
}

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const kmTxt = (n: number) => `${n.toLocaleString('ko-KR')}km`;

function computeAlerts(vehicles: Vehicle[], d: MaintDb, today: string): MaintenanceAlert[] {
  const out: MaintenanceAlert[] = [];
  for (const v of vehicles) {
    if (v.kind !== 'corporate' || v.deletedAt) continue;
    const f = { ...DEFAULT_FLEET, ...(d.fleet[v.id] ?? {}) };
    const mine = d.records.filter((r) => r.vehicleId === v.id).sort((a, b) => b.date.localeCompare(a.date));
    const base = { vehicleId: v.id, plateNo: v.plateNo, model: v.model };
    const odo = v.lastOdo ?? 0;

    // 정기검사 [법정 기준일 + 자체 예고]
    const ins = nextInspection(v, f, mine.find((r) => r.item === '정기검사')?.date ?? null, today);
    if (ins) {
      const left = daysBetween(today, ins.due);
      const lastDay = addDays(ins.due, 31);
      let a: Pick<MaintenanceAlert, 'level' | 'basis' | 'message' | 'fineEstimate'> | null = null;
      if (left < -31) {
        const over = -left - 31;
        const fine = Math.min(600_000, 40_000 + Math.floor(over / 3) * 20_000);
        a = { level: 'mismatch', basis: '법정', message: `검사 기간이 ${lastDay}에 끝났습니다. ${over}일 지났습니다. 바로 검사를 받으세요.`, fineEstimate: fine };
      } else if (left < 0) {
        a = { level: 'check', basis: '법정', message: `검사 만료일이 지났습니다. ${lastDay}까지 받아야 과태료가 없습니다.`, fineEstimate: null };
      } else if (left <= 30) {
        a = { level: 'check', basis: '법정', message: `검사 만료까지 ${left}일 남았습니다. 검사 예약을 잡으세요.`, fineEstimate: null };
      } else if (left <= 90) {
        a = { level: 'info', basis: '법정', message: `지금부터 검사를 받을 수 있습니다. 만료까지 ${left}일 남았습니다.`, fineEstimate: null };
      }
      if (a) out.push({ ...base, kind: 'inspection', group: 'legal', item: '정기검사', dueAt: ins.due, dueOdo: null, remainingDays: left, remainingKm: null, noRecord: ins.computed && !mine.some((r) => r.item === '정기검사'), ...a });
    }

    // 의무보험 [법정]
    if (f.insuranceDueAt) {
      const left = daysBetween(today, f.insuranceDueAt);
      let level: AlertLevel | null = null;
      let message = '';
      if (left <= 0) {
        level = 'mismatch';
        message = left === 0 ? '의무보험이 오늘 끝납니다. 바로 갱신하세요.' : `의무보험이 ${-left}일 전에 끝났습니다. 운행하지 말고 바로 갱신하세요.`;
      } else if (left <= 30) {
        level = 'check';
        message = `의무보험 만료까지 ${left}일 남았습니다. 갱신을 진행하세요.`;
      } else if (left <= 75) {
        level = 'info';
        message = `의무보험 만료까지 ${left}일 남았습니다. 갱신 견적을 받아 두세요.`;
      }
      if (level) out.push({ ...base, kind: 'insurance', group: 'legal', item: '보험 갱신', basis: '법정', dueAt: f.insuranceDueAt, dueOdo: null, remainingDays: left, remainingKm: null, level, message, fineEstimate: null, noRecord: false });
    }

    // 소모품 [권장, 제조사 취급설명서]
    for (const c of CONSUMABLES) {
      if (c.skipEv && isEv(v.model)) continue;
      const { km: kmInt, months } = consumableInterval(c.item, f)!;
      const last = mine.find((r) => r.item === c.item);
      // 기록에 누적거리가 비어 있으면 거리는 모른다: 기간으로만 본다(빈 값을 0km로 보지 않음)
      const baseOdo: number | null = last ? last.odo : 0;
      const baseDate = last?.date ?? f.registeredAt;
      const dueOdo = baseOdo != null ? baseOdo + kmInt : null;
      const remainingKm = dueOdo != null && v.lastOdo != null ? dueOdo - odo : null;
      const dueAt = months && baseDate ? addMonths(baseDate, months) : null;
      const remainingDays = dueAt ? daysBetween(today, dueAt) : null;
      const over = (remainingKm != null && remainingKm <= 0) || (remainingDays != null && remainingDays <= 0);
      const soon = (remainingKm != null && remainingKm <= 1000) || (remainingDays != null && remainingDays <= 30);
      if (!over && !soon) continue;
      // 정한 쪽 하나만 말한다: 지난 쪽, 둘 다 아니면 더 가까운 쪽
      const kmOver = remainingKm != null && remainingKm <= 0;
      const dayOver = remainingDays != null && remainingDays <= 0;
      const useDays =
        remainingDays != null &&
        (remainingKm == null || (dayOver && !kmOver ? true : kmOver && !dayOver ? false : remainingDays / ((months ?? 12) * 30) < remainingKm / kmInt));
      const status = useDays
        ? remainingDays! <= 0 ? `교환 시기가 ${-remainingDays!}일 지났습니다` : `교환까지 ${remainingDays}일 남았습니다`
        : remainingKm! <= 0 ? `교환 거리를 ${kmTxt(-remainingKm!)} 넘었습니다` : `교환까지 ${kmTxt(remainingKm!)} 남았습니다`;
      out.push({
        ...base,
        kind: 'consumable',
        group: last ? 'consumable' : 'unknown_base',
        item: c.item,
        basis: '권장',
        dueAt,
        dueOdo,
        remainingDays,
        remainingKm,
        level: over ? 'mismatch' : 'check',
        message: `${status}. ${over ? '정비를 맡기고 교환 완료를 기록하세요.' : '정비 일정을 잡으세요.'}`,
        fineEstimate: null,
        noRecord: !last,
      });
    }
  }
  const rank: Record<AlertLevel, number> = { mismatch: 0, check: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || (a.remainingDays ?? 9999) - (b.remainingDays ?? 9999));
}

// ───────────────────────── 정비 API ─────────────────────────

const ALERTS_EVENT = 'break:maintenance-changed';
/** 정비 기록·차량 정보가 바뀌면 상단 메뉴의 알림 수를 다시 센다 */
export function onMaintenanceChanged(fn: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
  window.addEventListener(ALERTS_EVENT, fn);
  return () => window.removeEventListener(ALERTS_EVENT, fn);
}
const notifyChanged = () => {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(ALERTS_EVENT));
  }
};

/** 가짜 데이터 모드(배차 현황 줄 머리 법정 알림용) */
export function fixtureLegalAlertsSync(vehicles: Vehicle[], today: string): MaintenanceAlert[] {
  return computeAlerts(vehicles, mdb(), today).filter((a) => alertGroupOf(a) === 'legal' && (a.level === 'mismatch' || a.level === 'check'));
}

export async function getMaintenanceAlerts(vehicleId?: string): Promise<MaintenanceAlert[]> {
  if (USE_FIXTURES) {
    const vehicles = await listVehicles();
    const all = computeAlerts(vehicles, mdb(), kstDate());
    return vehicleId ? all.filter((a) => a.vehicleId === vehicleId) : all;
  }
  const list = await call<MaintenanceAlert[]>(`/api/maintenance/alerts${qs({ vehicleId })}`);
  return list.map((a) => ({ ...a, group: alertGroupOf(a) }));
}

export async function listMaintenance(vehicleId: string): Promise<MaintenanceRecord[]> {
  if (USE_FIXTURES) {
    await wait(80);
    return mdb()
      .records.filter((r) => r.vehicleId === vehicleId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }
  return call(`/api/vehicles/${encodeURIComponent(vehicleId)}/maintenance`);
}

export async function addMaintenance(vehicleId: string, input: MaintenanceInput): Promise<MaintenanceRecord> {
  if (USE_FIXTURES) {
    await wait(120);
    const d = mdb();
    const r: MaintenanceRecord = {
      id: `M${Date.now().toString(36)}`,
      vehicleId,
      date: input.date,
      odo: input.odo,
      item: input.item,
      cost: input.cost,
      vendor: input.vendor,
      memo: input.memo,
      createdBy: input.employeeId,
    };
    // 정기검사·보험 기록이 들어오면 차량의 만료일을 그 기록의 다음 만료일로 옮긴다(서버와 같음)
    const f = { ...DEFAULT_FLEET, ...(d.fleet[vehicleId] ?? {}) };
    const next = input.nextDueAt || defaultNextDue(input.item, input.date, f);
    if (next) r.nextDueAt = next;
    d.records.push(r);
    if (input.item === '정기검사' && next) f.inspectionDueAt = next;
    if (input.item === '보험 갱신' && next) f.insuranceDueAt = next;
    d.fleet[vehicleId] = f;
    mcommit(d);
    notifyChanged();
    return r;
  }
  const r = await call<MaintenanceRecord>(`/api/vehicles/${encodeURIComponent(vehicleId)}/maintenance`, json('POST', input));
  notifyChanged();
  return r;
}

export async function deleteMaintenance(id: string): Promise<void> {
  if (USE_FIXTURES) {
    await wait(120);
    const d = mdb();
    d.records = d.records.filter((r) => r.id !== id);
    mcommit(d);
    notifyChanged();
    return;
  }
  await call<void>(`/api/maintenance/${encodeURIComponent(id)}`, { method: 'DELETE' });
  notifyChanged();
}

export async function updateFleet(vehicleId: string, info: FleetInfo): Promise<FleetInfo> {
  if (USE_FIXTURES) {
    await wait(120);
    const d = mdb();
    d.fleet[vehicleId] = { ...info };
    mcommit(d);
    notifyChanged();
    return { ...info };
  }
  const res = await call<Partial<FleetInfo> | undefined>(`/api/vehicles/${encodeURIComponent(vehicleId)}/fleet`, json('PATCH', info));
  notifyChanged();
  if (!res || typeof res !== 'object') return { ...info };
  return {
    registeredAt: res.registeredAt !== undefined ? res.registeredAt : info.registeredAt,
    ownership: res.ownership !== undefined ? res.ownership : info.ownership,
    inspectionDueAt: res.inspectionDueAt !== undefined ? res.inspectionDueAt : info.inspectionDueAt,
    insuranceDueAt: res.insuranceDueAt !== undefined ? res.insuranceDueAt : info.insuranceDueAt,
    harshUse: res.harshUse !== undefined ? res.harshUse : info.harshUse,
    turbo: res.turbo !== undefined ? res.turbo : info.turbo,
  };
}

// ───────────────────────── 개인경비 정산서 (내 기록) ─────────────────────────

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function filenameFrom(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      /* 아래로 */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain ? plain[1] : fallback;
}

/** 내 개인경비 정산서(form=personal, employeeId). 실패하면 ApiError(화면은 ERR-03) */
export async function downloadMyExpense(q: { employeeId: string; employeeName: string; from: string; to: string }): Promise<string> {
  const stamp = `${q.from.replace(/-/g, '')}_${q.to.replace(/-/g, '')}`;
  const base = `개인차량정산서_${q.employeeName}_${stamp}`;
  if (USE_FIXTURES) {
    const [trips, settings] = await Promise.all([listTrips({ employeeId: q.employeeId, kind: 'personal', from: q.from, to: q.to }), getAdminSettings()]);
    // 서버 정산서와 같은 운행만(companyReady: 누적 주행거리가 빈 일반 운행은 빼고 구간 거리 운행은 넣는다)
    const rows = trips.filter((t) => companyReady('personal', t)).sort((a, b) => ms(a.startedAt) - ms(b.startedAt));
    const head = ['사용일자', '차량', '부서', '성명', '출발', '도착', '주행거리(km)', `유류비(원, ${settings.fuelRatePerKm}원/km)`, '통행료(원)', '주차비(원)', '일비·휴일·기타(원)', '합계(원)', '판정', '확인'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((t) => {
      const c = tripCost(t, settings.fuelRatePerKm);
      return [kstDate(new Date(t.startedAt)), `${t.model} ${t.plateNo}`, t.department, t.employeeName, t.origin, t.destination, t.distanceKm, c.fuel, c.toll, c.parking, c.other, c.total, t.level, t.reviewStatus === 'confirmed' ? '확인 완료' : '미확인']
        .map(esc)
        .join(',');
    });
    const csv = '\ufeff' + [head.map(esc).join(','), ...lines].join('\r\n');
    const name = `${base}.csv`;
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), name);
    return name;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const res = await fetch(`/api/trips/export${qs({ form: 'personal', employeeId: q.employeeId, from: q.from, to: q.to })}`, { signal: ctrl.signal });
    if (!res.ok) throw new ApiError(res.status, res.status === 404 ? 'NOT_FOUND' : 'INTERNAL', `엑셀 실패 (${res.status})`);
    const blob = await res.blob();
    const name = filenameFrom(res.headers.get('Content-Disposition'), `${base}.xlsx`);
    saveBlob(blob, name);
    return name;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, 'NETWORK', (err as Error)?.message ?? '네트워크 오류');
  } finally {
    clearTimeout(timer);
  }
}

// ───────────────────────── 표기 ─────────────────────────

export const wonText = won;
export const pct = (r: number) => `${Math.round(r * 100)}%`;
export const OWNERSHIP_LABEL: Record<Ownership, string> = { owned: '소유', lease: '리스', rent: '장기렌트' };
