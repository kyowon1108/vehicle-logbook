// 서버 판정(server/internal/rules/rules.go)과 출발 사진 판단(server/internal/api/startcheck.go)을
// 그대로 옮긴 것(NFR-404: 서버와 가짜 데이터 모드의 판정이 같아야 함). 가짜 데이터 모드만 쓴다.
// 판정 이유와 조건 문구는 서버가 주는 데이터라 서버 문장을 그대로 둔다. 06-screens.md에 ID가 있는
// 문장은 messages.ts의 V2_xx를 쓴다. 서버 규칙을 바꾸면 이 파일도 함께 고친다.
// 외부 상태(localStorage, window)에 기대지 않는 순수 함수만 둔다(scripts/check-v2.mjs로 확인).
import type {
  AdminSettings,
  Employee,
  Fuel,
  OdoAi,
  OdoSource,
  OpenTrip,
  OrganizeStatus,
  Reservation,
  StartCheck,
  StartCondition,
  StartPhotoPolicy,
  Trip,
  TripCheck,
  Vehicle,
} from './types';
import { MSG } from '../messages';

const MINUTE = 60_000;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const KST_OFFSET = 9 * HOUR;

/** rules.go 상수 (17-final-scope.md §3 반영) */
export const RULES = {
  /** 앞 운행 도착값보다 작은 출발값·순서 역전의 허용 반올림 오차(1km 이하는 표시 없음, 1km 초과만 mismatch) */
  continuityToleranceKm: 1,
  /** 앞 운행 도착값과 차이 5km 이하 = 표시 없음, 5km 초과 = 기록 없는 구간(ODO_GAP) */
  gapMinKm: 5,
  gapReservationKm: 5,
  maxAvgSpeedKmh: 110,
  minSpeedCheckMs: 30 * 60_000,
  shortTripMaxKm: 300,
  personalLongTripKm: 300,
  aiEditInfoMaxKm: 2,
  aiEditMismatchKm: 1000,
  returnGraceMs: 30 * 60_000,
  defaultReturnHour: 18,
  exifMismatchMs: DAY,
  /** startcheck.go: 예약 시작 1시간 전부터 내 예약으로 본다 */
  reservationLeadMs: HOUR,
  maxStops: 10,
} as const;

/** 판정 순서(불일치 → 확인 필요 → 알림, 그다음 이 순서). 09-api 8장 & 17-final-scope §3 */
export const CHECK_ORDER = [
  'ODO_REVERSED', 'TIME_REVERSED', 'DUPLICATE_PHOTO', 'TIME_OVERLAP', 'DUPLICATE_TRIP',
  'ODO_GAP', 'ODO_BACKWARD', 'ODO_ORDER', 'AI_EDITED', 'LOW_CONFIDENCE', 'MANUAL_ODO',
  'START_PHOTO_MISSING', 'LONG_TRIP', 'ZERO_DISTANCE', 'EXIF_MISMATCH', 'EXIF_MISSING',
  'OPEN_TOO_LONG',
  'CLOSE_FAILED', 'CLOSED_BY_NEXT', 'CLOSING_TRIP_CANCELLED', 'CLOSED_BY_ADMIN', 'END_DISPUTED',
  'ODO_MISSING', 'ORGANIZE_OVERDUE',
  // 개인차량 구간 거리(POL-206) 및 법인차량 평소 거리(S1). 서버 rules.go Order와 동일
  'ROUTE_FAR',
  'USUAL_FAR',
] as const;
const ORDER_INDEX: Record<string, number> = Object.fromEntries(CHECK_ORDER.map((c, i) => [c, i]));
/** 읽을 때마다 다시 계산하는 코드(시계에 달림) */
export const READ_TIME_CODES = new Set(['OPEN_TOO_LONG', 'ORGANIZE_OVERDUE']);

export type FullSettings = Required<AdminSettings>;

export const SETTINGS_DEFAULTS: FullSettings = {
  fuelRatePerKm: 190,
  longTripKm: 700,
  startPhotoPolicy: 'always',
  conditionalHours: 12,
  longTripDailyKm: 700,
  organizeDays: 3,
};

/** domain.AdminSettings.WithDefaults: v2 전에 저장된 설정의 빈 칸을 채운다 */
export function settingsWithDefaults(s?: Partial<AdminSettings> | null): FullSettings {
  const d = SETTINGS_DEFAULTS;
  const out = { ...d, ...(s ?? {}) } as FullSettings;
  if (!(out.fuelRatePerKm > 0)) out.fuelRatePerKm = d.fuelRatePerKm;
  if (!(s?.longTripDailyKm && s.longTripDailyKm > 0)) out.longTripDailyKm = s?.longTripKm && s.longTripKm > 0 ? s.longTripKm : d.longTripDailyKm;
  out.longTripKm = out.longTripDailyKm;
  if (!['always', 'conditional', 'minimal'].includes(out.startPhotoPolicy)) out.startPhotoPolicy = d.startPhotoPolicy;
  if (!(out.conditionalHours > 0)) out.conditionalHours = d.conditionalHours;
  if (!(out.organizeDays > 0)) out.organizeDays = d.organizeDays;
  return out;
}

// ───────────────────────── 시각(KST 고정, 기기 시간대와 무관) ─────────────────────────

export const t2ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : Number.NaN);
const ok = (n: number) => !Number.isNaN(n);
const p2 = (n: number) => String(n).padStart(2, '0');
const KO_DOW = ['일', '월', '화', '수', '목', '금', '토'] as const;

function kstParts(msv: number) {
  const d = new Date(msv + KST_OFFSET);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), wd: d.getUTCDay() };
}

/** KST 날짜 YYYY-MM-DD */
export function kstDay(msv: number): string {
  const k = kstParts(msv);
  return `${k.y}-${p2(k.mo)}-${p2(k.d)}`;
}

/** YYYY-MM-DD의 KST 0시(ms). 형식이 틀리면 NaN */
export function dayStartMs(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return Number.NaN;
  return Date.parse(`${day}T00:00:00+09:00`);
}

/** DSP-121: "12.18(금) 13:00" (KST) */
export function mdHm(iso: string | number): string {
  const k = kstParts(typeof iso === 'number' ? iso : t2ms(iso));
  return `${k.mo}.${k.d}(${KO_DOW[k.wd]}) ${p2(k.h)}:${p2(k.mi)}`;
}

/** Go "15:04" (KST) */
export function hm(iso: string | number): string {
  const k = kstParts(typeof iso === 'number' ? iso : t2ms(iso));
  return `${p2(k.h)}:${p2(k.mi)}`;
}

/** DSP-124: YYYY-MM-DD → "12.18(금)" */
export function mdOfDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${m}.${d}(${KO_DOW[wd]})`;
}

/** rules.go km(): 1,234 (음수는 -1,234) */
export function kmText(n: number): string {
  const neg = n < 0;
  const s = String(Math.abs(Math.trunc(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return neg ? `-${s}` : s;
}

/** rules.go duration() */
function durationText(msv: number): string {
  const m = Math.floor(msv / 60_000);
  if (m < 1) return '1분 미만';
  if (m < 60) return `${m}분`;
  if (m % 60 === 0) return `${m / 60}시간`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}

// ───────────────────────── 운행 읽기 도우미(domain.go의 Trip 메서드) ─────────────────────────

const filled = (s: string | null | undefined): s is string => s != null && s !== '';

export const isCancelled = (t: Trip) => t.status === 'cancelled';
/** 도착 없고 취소 아님 */
export const isOpen = (t: Trip) => t.endedAt == null && t.status !== 'cancelled';

/** StartSource: 저장된 출처, 없으면 출발 사진이 있으면 photo, 아니면 manual */
export function startSource(t: Trip): OdoSource {
  if (filled(t.startOdoSource)) return t.startOdoSource as OdoSource;
  return filled(t.startPhotoHash) ? 'photo' : 'manual';
}

/** 개인차량 구간 거리 운행(FR-132): 누적 주행거리가 없고 거리만 있다. 연속성·lastOdo 판단에서 건너뛴다 */
export const isRouteTrip = (t: Trip) => startSource(t) === 'route';

/**
 * 회사 양식(법인차량 운행기록부·개인차량 정산서)에 들어가는 운행. 서버 export.go companyReady와 같다(POL-206·207):
 * 도착했고 출발·도착 누적 주행거리가 다 있어야 한다. 정산서에서는 구간 거리 운행도 거리만 있으면 들어간다.
 */
export function companyReady(form: 'logbook' | 'personal', t: Trip): boolean {
  if (t.endedAt == null || t.status === 'cancelled') return false;
  if (form === 'personal' && isRouteTrip(t)) return t.distanceKm != null;
  return t.startOdo != null && t.endOdo != null;
}

/** POL-206: 넣은 편도 거리가 도로 거리와 많이 다름 */
export const routeFarFromRoad = (oneWayKm: number, roadKm: number) => Math.abs(oneWayKm - roadKm) > roadKm * 0.2 + 2;

/** EndSource: 저장된 출처, 없으면 도착값이 있을 때 사진 유무로. 도착 전이면 "" */
export function endSource(t: Trip): OdoSource | '' {
  if (filled(t.endOdoSource) || t.endOdo == null) return t.endOdoSource ?? '';
  return filled(t.endPhotoHash) ? 'photo' : 'manual';
}

/** 출발할 때의 정책. 정책이 없는 기존 운행은 always */
export function policyOf(t: Trip): StartPhotoPolicy {
  return filled(t.startPhotoPolicy) ? (t.startPhotoPolicy as StartPhotoPolicy) : 'always';
}

/** POL-208: 정책이 "항상"이거나 user_opened 말고 걸린 조건이 있었음 */
export function photoWasRequired(t: Trip): boolean {
  if (policyOf(t) === 'always') return true;
  return (t.startPhotoConditions ?? []).some((c) => c !== 'user_opened');
}

/** waypoint를 , 와 → 로 나눈 목록(SplitStops) */
export function splitStops(s: string): string[] {
  return s
    .split(/[,→]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** 들른 곳 목록. 예전 운행은 waypoint를 나눈다 */
export function stopList(t: Trip): string[] {
  if (t.stops) return t.stops;
  return splitStops(t.waypoint ?? '');
}

/** 주유 목록. 예전 운행은 fuel 한 건 */
export function fuelList(t: Trip): Fuel[] {
  if (t.fuels) return t.fuels;
  return t.fuel ? [t.fuel] : [];
}

/** SumFuel: 목록의 한 건 보기(주유량·금액 합계, 첫 건의 카드·영수증). 비면 null */
export function sumFuel(fs: Fuel[]): Fuel | null {
  if (fs.length === 0) return null;
  if (fs.length === 1) return { ...fs[0] };
  let liters = 0;
  let amount = 0;
  let hasL = false;
  let hasA = false;
  for (const f of fs) {
    if (f.liters != null) {
      liters += f.liters;
      hasL = true;
    }
    if (f.amount != null) {
      amount += f.amount;
      hasA = true;
    }
  }
  const out: Fuel = { ...fs[0], liters: hasL ? Math.floor(liters * 100 + 0.5) / 100 : null, amount: hasA ? amount : null };
  delete out.aiLiters;
  delete out.aiAmount;
  return out;
}

/** SetStops: 빈 칸을 빼고 waypoint를 ", "로 맞춘다 */
export function withStops(t: Trip, stops: string[]): Trip {
  const clean = stops.map((s) => s.trim()).filter(Boolean);
  return { ...t, stops: clean, waypoint: clean.join(', ') };
}

/** SetFuels: fuel 한 건 칸을 목록에 맞춘다 */
export function withFuels(t: Trip, fuels: Fuel[]): Trip {
  return { ...t, fuels, fuel: sumFuel(fuels) };
}

/** 취소되지 않은 연결 예약 조회(t.reservationId 또는 r.tripId === t.id) */
export function activeReservationOf(t: Trip, reservations: Reservation[]): Reservation | null {
  const isLive = (r: Reservation) => r.status !== 'cancelled' && r.status !== 'cancelled_by_admin';
  const want = t.reservationId?.trim();
  if (want) {
    const found = reservations.find((r) => r.id === want && isLive(r));
    if (found) return found;
  }
  if (t.id) {
    const found = reservations.find((r) => r.tripId === t.id && isLive(r));
    if (found) return found;
  }
  return null;
}

/** 돌아오는 날: 저장된 값, 예전 운행은 연결된 활성 예약의 끝 날짜, 없으면 출발한 날 */
export function returnDay(t: Trip, reservations: Reservation[]): string {
  if (filled(t.returnDate)) return t.returnDate;
  const r = activeReservationOf(t, reservations);
  if (r && ok(t2ms(r.endAt))) return kstDay(t2ms(r.endAt));
  const s = t2ms(t.startedAt);
  return ok(s) ? kstDay(s) : '';
}

/** 돌아오는 날의 반납 예정 시각(18:00 KST, 17-final-scope §3.2·§7)이 지났는지 */
export function returnDayPassed(day: string, now: number): boolean {
  const d = dayStartMs(day);
  return ok(d) && now > d + RULES.defaultReturnHour * HOUR;
}

export interface ReturnSchedule {
  plannedEndAt: string;
  plannedEndMs: number;
  deadlineMs: number;
  reservation: Reservation | null;
  returnDay: string;
  overdue: boolean;
  lateMinutes: number;
}

/**
 * 반납 지연 통합 판정(서버 rules.CheckReturn과 동일):
 * - 활성 예약 있음 → 예약 종료 + 30분(returnGraceMs)부터 지연
 * - 활성 예약 없음 → 돌아오는 날 18:00 KST 이후부터 지연
 */
export function checkReturn(t: Trip, reservations: Reservation[], now: number): ReturnSchedule | null {
  const rv = activeReservationOf(t, reservations);
  if (rv) {
    const plannedEndMs = t2ms(rv.endAt);
    if (ok(plannedEndMs)) {
      const deadlineMs = plannedEndMs + RULES.returnGraceMs;
      const overdue = isOpen(t) && now >= deadlineMs;
      const lateMinutes = overdue ? Math.max(1, Math.floor((now - plannedEndMs) / 60_000)) : 0;
      return {
        plannedEndAt: rv.endAt,
        plannedEndMs,
        deadlineMs,
        reservation: rv,
        returnDay: kstDay(plannedEndMs),
        overdue,
        lateMinutes,
      };
    }
  }
  const day = returnDay(t, reservations);
  const d = dayStartMs(day);
  if (!ok(d)) return null;
  const plannedEndMs = d + RULES.defaultReturnHour * HOUR;
  const plannedEndAt = `${day}T${p2(RULES.defaultReturnHour)}:00:00+09:00`;
  const overdue = isOpen(t) && now > plannedEndMs;
  const lateMinutes = overdue ? Math.max(1, Math.floor((now - plannedEndMs) / 60_000)) : 0;
  return {
    plannedEndAt,
    plannedEndMs,
    deadlineMs: plannedEndMs,
    reservation: null,
    returnDay: day,
    overdue,
    lateMinutes,
  };
}

/** 운행 일수(POL-204): 출발부터 도착까지 24시간 단위로 올림, 최소 1 */
export function tripDays(t: Trip): number {
  const s = t2ms(t.startedAt);
  const e = t2ms(t.endedAt);
  if (!ok(s) || !ok(e) || e <= s) return 1;
  return Math.max(1, Math.ceil((e - s) / DAY));
}

/** 같은 차에서 이 운행 출발 시각 이전에 도착 시각이 가장 늦은 끝난 운행(NFR-404). 도착값은 빌 수 있다 */
/**
 * 출발지를 비웠을 때 채울 곳(서버 views.go usualOrigin과 같음): 이 차 운행에서 가장 많이 쓴 출발지,
 * 없으면 같은 종류(법인·개인) 차 전체에서 가장 많이 쓴 출발지. 같은 횟수면 최근에 쓴 곳.
 * 회사 차는 보통 본사로 돌아오므로 앞 운행 도착지는 틀린 짐작이다(판교 연구소 → 판교 연구소).
 */
export function usualOrigin(vehicleId: string, trips: Trip[], vehicles: { id: string; kind: string }[]): string {
  const pick = (match: (t: Trip) => boolean): string => {
    const count = new Map<string, number>();
    const last = new Map<string, number>();
    for (const t of trips) {
      const o = (t.origin ?? '').trim();
      if (!o || t.status === 'cancelled' || !match(t)) continue;
      count.set(o, (count.get(o) ?? 0) + 1);
      const st = t2ms(t.startedAt);
      if (!Number.isNaN(st) && st > (last.get(o) ?? -Infinity)) last.set(o, st);
    }
    let best = '';
    for (const [o, n] of count) {
      const bn = count.get(best) ?? 0;
      const lo = last.get(o) ?? -Infinity;
      const lb = last.get(best) ?? -Infinity;
      if (!best || n > bn || (n === bn && (lo > lb || (lo === lb && o < best)))) best = o;
    }
    return best;
  };
  const own = pick((t) => t.vehicleId === vehicleId);
  if (own) return own;
  const kindOf = new Map(vehicles.map((v) => [v.id, v.kind]));
  const kind = kindOf.get(vehicleId);
  return pick((t) => !kind || !kindOf.has(t.vehicleId) || kindOf.get(t.vehicleId) === kind);
}

export function previousTrip(t: Trip, others: Trip[]): Trip | null {
  const start = t2ms(t.startedAt);
  if (!ok(start)) return null;
  let best: Trip | null = null;
  let bestEnd = 0;
  let bestStart = 0;
  for (const o of others) {
    if (o.id === t.id || o.vehicleId !== t.vehicleId || isCancelled(o) || o.endedAt == null || isRouteTrip(o)) continue;
    const e = t2ms(o.endedAt);
    if (!ok(e) || e > start) continue;
    const os = t2ms(o.startedAt);
    if (best == null || e > bestEnd || (e === bestEnd && os > bestStart)) {
      best = o;
      bestEnd = e;
      bestStart = os;
    }
  }
  return best;
}

/** 직전 운행의 도착값이 비어 있을 때 그보다 앞선 도착값 있는 끝난 운행 조회(rules.PreviousWithValue) */
export function previousTripWithValue(t: Trip, others: Trip[]): Trip | null {
  const start = t2ms(t.startedAt);
  if (!ok(start)) return null;
  let best: Trip | null = null;
  let bestEnd = 0;
  let bestStart = 0;
  for (const o of others) {
    if (o.id === t.id || o.vehicleId !== t.vehicleId || isCancelled(o) || o.endedAt == null || o.endOdo == null || isRouteTrip(o)) continue;
    const e = t2ms(o.endedAt);
    if (!ok(e) || e > start) continue;
    const os = t2ms(o.startedAt);
    if (best == null || e > bestEnd || (e === bestEnd && os > bestStart)) {
      best = o;
      bestEnd = e;
      bestStart = os;
    }
  }
  return best;
}

/** OrganizeStatus(DR-307) */
export function organizeStatus(t: Trip): OrganizeStatus {
  if (isCancelled(t)) return '';
  if (isOpen(t)) return 'in_use';
  if (isRouteTrip(t)) return t.destination?.trim() ? 'done' : 'pending';
  if (t.startOdo == null || t.endOdo == null || !t.destination?.trim()) return 'pending';
  if (t.organizedAt == null && t.checks.some((c) => c.code === 'ODO_REVERSED')) return 'pending';
  return 'done';
}

/** 다음 출발값으로 닫혔고 아직 보완 안 함(FR-112) */
export function needsSupplement(t: Trip): boolean {
  return !isCancelled(t) && endSource(t) === 'next_start' && t.supplementedAt == null;
}

const CHECK_RANK: Record<TripCheck['level'], number> = { mismatch: 0, check: 1, info: 2 };

export function levelOf(checks: TripCheck[]): Trip['level'] {
  if (checks.some((c) => c.level === 'mismatch')) return 'mismatch';
  if (checks.some((c) => c.level === 'check')) return 'check';
  return 'ok';
}

export function sortChecks(checks: TripCheck[]): TripCheck[] {
  return checks
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const ra = CHECK_RANK[a.c.level];
      const rb = CHECK_RANK[b.c.level];
      if (ra !== rb) return ra - rb;
      return (ORDER_INDEX[a.c.code] ?? 99) - (ORDER_INDEX[b.c.code] ?? 99) || a.i - b.i;
    })
    .map((x) => x.c);
}

// ───────────────────────── 판정 ─────────────────────────

export interface RuleWorld {
  /** 저장된 모든 운행(취소 포함, 이 운행이 들어 있어도 된다) */
  trips: Trip[];
  reservations: Reservation[];
  settings?: Partial<AdminSettings> | null;
  now: number;
  vehicles?: Vehicle[];
  employees?: Employee[];
}

const active = (others: Trip[], selfId: string) => others.filter((o) => o.id !== selfId && !isCancelled(o));

function closeBlocker(t: Trip, act: Trip[]): Trip | null {
  if (!t.closeBlock || t.endOdo != null) return null;
  const b = act.find((o) => o.id === t.closeBlock!.tripId);
  if (!b) return null;
  if (t.closeBlock.code === 'start_smaller') {
    if (b.startOdo == null || t.startOdo == null || b.startOdo >= t.startOdo) return null;
  } else {
    const bs = t2ms(b.startedAt);
    const ts = t2ms(t.startedAt);
    if (ok(bs) && ok(ts) && bs > ts) return null;
  }
  return b;
}

function openTooLong(t: Trip, act: Trip[], res: Reservation[], now: number): TripCheck | null {
  if (!isOpen(t) || isRouteTrip(t)) return null;
  const start = t2ms(t.startedAt);
  if (!ok(start)) return null;
  if (closeBlocker(t, act)) return null; // CLOSE_FAILED가 말한다
  const check = (reason: string): TripCheck => ({ code: 'OPEN_TOO_LONG', level: 'check', reason });
  const sch = checkReturn(t, res, now);
  if (sch?.overdue) {
    if (sch.reservation) return check(MSG.V2J_05(mdHm(sch.plannedEndMs)));
    return check(MSG.V2_10(mdOfDay(sch.returnDay)));
  }
  let next: Trip | null = null;
  for (const o of act) {
    if (o.vehicleId !== t.vehicleId || o.id === t.id || isRouteTrip(o)) continue; // 구간 거리 운행은 차를 넘겨받은 기록이 아니다
    const at = t2ms(o.startedAt);
    if (ok(at) && at > start && (next == null || at < t2ms(next.startedAt))) next = o;
  }
  if (next && next.startReading !== 'pending') return check(MSG.V2J_06(mdHm(next.startedAt)));
  return null;
}

function organizeOverdue(t: Trip, s: FullSettings, now: number): TripCheck | null {
  if (isCancelled(t) || t.endedAt == null || t.destination?.trim() || isRouteTrip(t)) return null;
  const end = t2ms(t.endedAt);
  if (!ok(end)) return null;
  const days = Math.floor((now - end) / DAY);
  if (days < s.organizeDays) return null;
  return { code: 'ORGANIZE_OVERDUE', level: 'info', reason: MSG.V2_24(days) };
}

/** 목적지 비교용 정규화(띄어쓰기·괄호 무시) */
export function normDestination(dest: string | null | undefined): string {
  return (dest ?? '').replace(/[\s()（）[\]{}]+/g, '').toLowerCase();
}

/** 하루짜리·경유지 없는 끝난 법인 운행인가(거리 > 0) */
function isSingleDayDirectCorp(o: Trip): boolean {
  if (o.kind !== 'corporate' || isCancelled(o) || o.endedAt == null || isRouteTrip(o)) return false;
  if (o.startOdo == null || o.endOdo == null || o.endOdo <= o.startOdo) return false;
  if (stopList(o).length > 0) return false;
  const s = t2ms(o.startedAt);
  const e = t2ms(o.endedAt);
  if (!ok(s) || !ok(e) || e < s) return false;
  return kstDay(s) === kstDay(e) && tripDays(o) === 1;
}

/** 평소 거리 참고값을 붙일 대상 운행인가(법인·경유지 없음·당일 운행) */
function qualifiesForUsualView(t: Trip): boolean {
  if (t.kind !== 'corporate' || isCancelled(t) || isRouteTrip(t)) return false;
  if (stopList(t).length > 0) return false;
  const s = t2ms(t.startedAt);
  if (!ok(s)) return false;
  const startDay = kstDay(s);
  if (t.endedAt != null) {
    const e = t2ms(t.endedAt);
    return ok(e) && e >= s && kstDay(e) === startDay && tripDays(t) === 1;
  }
  return !filled(t.returnDate) || t.returnDate === startDay;
}

/**
 * 평소 거리(17-final-scope.md 3.3): 기준 시각(refMs, 운행 출발 시각) 이전 180일 안의 같은 목적지 끝난 법인 운행(들른 곳 없고 하루짜리)이
 * 3건 이상이면 거리 중앙값(반올림 전)을 돌려준다. 미래 운행은 표본에 섞지 않는다.
 */
export function usualDestinationMedian(destination: string | null | undefined, allTrips: Trip[], refMs: number, selfId = ''): number | null {
  const key = normDestination(destination);
  if (!key || !ok(refMs)) return null;
  const windowMs = 180 * DAY;
  const dists: number[] = [];
  for (const o of allTrips) {
    if (selfId && o.id === selfId) continue;
    if (!isSingleDayDirectCorp(o)) continue;
    const os = t2ms(o.startedAt);
    if (!ok(os)) continue;
    const gap = refMs - os;
    if (gap < 0 || gap > windowMs) continue;
    if (normDestination(o.destination) !== key) continue;
    dists.push((o.endOdo as number) - (o.startOdo as number));
  }
  if (dists.length < 3) return null;
  dists.sort((a, b) => a - b);
  const mid = Math.floor(dists.length / 2);
  return dists.length % 2 === 1 ? dists[mid] : (dists[mid - 1] + dists[mid]) / 2;
}

function usualFarCheck(t: Trip, others: Trip[], fallbackNow: number): TripCheck | null {
  if (!isSingleDayDirectCorp(t)) return null;
  const refMs = ok(t2ms(t.startedAt)) ? t2ms(t.startedAt) : fallbackNow;
  const median = usualDestinationMedian(t.destination, others, refMs, t.id);
  if (median == null) return null;
  const dist = (t.endOdo as number) - (t.startOdo as number);
  // 서버와 같음: 평소보다 긴 운행만, 평소 20km 이상인 목적지만(짧은 쪽·시내 잡무는 잡음)
  const diff = dist - median;
  if (median >= 20 && diff > median * 0.4 && diff > 15) {
    const destLabel = (t.destination ?? '').trim();
    return {
      code: 'USUAL_FAR',
      level: 'check',
      reason: `${destLabel} 운행은 보통 약 ${kmText(Math.round(median))}km인데 이번에는 ${kmText(dist)}km입니다.`,
    };
  }
  return null;
}

/** 이유 문장에서 내부 운행 ID를 빼고 차량·시각으로 말한다 */
function otherTripDesc(refStartMs: number, o: Trip): string {
  const os = t2ms(o.startedAt);
  const when = ok(refStartMs) && ok(os) && kstDay(refStartMs) === kstDay(os) ? `같은 날 ${hm(os)}` : mdHm(os);
  const car = (o.model || o.plateNo || '차량').trim();
  return `${when} ${car} 운행`;
}

const sideName = (side: 'start' | 'end') => (side === 'end' ? '도착' : '출발');

function readLabel(ai: OdoAi | null): string {
  if (!ai) return '인식 결과 없음';
  switch (ai.displayRead) {
    case 'RANGE': return '주행 가능 거리만 보임';
    case 'TRIP': return '구간 거리만 보임';
    case 'OTHER': return '다른 숫자만 보임';
    default: return '누적거리 안 보임';
  }
}

function otherDisplay(read: string): string {
  return read === 'TRIP' ? '구간 거리를' : read === 'RANGE' ? '주행 가능 거리를' : read === 'OTHER' ? '다른 숫자를' : '';
}

/** 출발값이 읽혔거나 직접 넣은 값(이어받은 값·구간 거리는 비교할 것이 없다) */
function continuityApplies(t: Trip): boolean {
  const src = startSource(t);
  return t.startOdo != null && src !== 'carried' && src !== 'route';
}

function overlapsCompleted(a: Trip, b: Trip): boolean {
  if (a.endedAt == null || b.endedAt == null) return false;
  const as = t2ms(a.startedAt), ae = t2ms(a.endedAt), bs = t2ms(b.startedAt), be = t2ms(b.endedAt);
  return [as, ae, bs, be].every(ok) && as < be && ae > bs;
}

function orderShownOnNext(t: Trip, next: Trip, same: Trip[]): boolean {
  if (overlapsCompleted(t, next)) return true;
  if (!continuityApplies(next) || t.endOdo == null || (next.startOdo as number) >= t.endOdo) return false;
  const rest = [...same.filter((o) => o.id !== next.id), t];
  return previousTrip(next, rest)?.id === t.id;
}

function nextTripOf(same: Trip[], start: number): Trip | null {
  let best: Trip | null = null;
  let bestAt = 0;
  for (const o of same) {
    if (isRouteTrip(o) || o.startOdo == null) continue;
    const at = t2ms(o.startedAt);
    if (!ok(at) || at <= start) continue;
    if (best == null || at < bestAt) {
      best = o;
      bestAt = at;
    }
  }
  return best;
}

function hadTrip(same: Trip[], emp: string, rs: number, re: number): boolean {
  return same.some((o) => {
    if (o.employeeId !== emp || o.endedAt == null) return false;
    const os = t2ms(o.startedAt), oe = t2ms(o.endedAt);
    return ok(os) && ok(oe) && os < re && oe > rs;
  });
}

function gapHolders(res: Reservation[], t: Trip, prev: Trip, same: Trip[], from: number, to: number): string {
  const names: string[] = [];
  for (const r of res) {
    if (r.vehicleId !== t.vehicleId || r.status === 'cancelled' || r.status === 'cancelled_by_admin') continue;
    if (r.tripId != null || t.reservationId === r.id || prev.reservationId === r.id) continue;
    const rs = t2ms(r.startAt), re = t2ms(r.endAt);
    if (!ok(rs) || !ok(re) || !(rs < to && re > from)) continue;
    if (r.employeeId === t.employeeId && re > to) continue;
    if (hadTrip(same, r.employeeId, rs, re)) continue;
    const label = `${r.employeeName}(${hm(rs)}~${hm(re)})`;
    if (!names.includes(label)) names.push(label);
  }
  return names.length ? `그 시간 예약자: ${names.join(', ')}.` : '그 시간 예약 없음.';
}

/** rules.Evaluate: 이 운행의 판정 코드(정렬됨) */
export function evaluate(trip: Trip, w: RuleWorld): TripCheck[] {
  const t: Trip = { ...trip, startPhotoHash: trip.startPhotoHash || null, endPhotoHash: trip.endPhotoHash || null };
  const all = w.trips;
  const others = active(all, t.id);
  const s = settingsWithDefaults(w.settings);
  const out: TripCheck[] = [];
  const add = (code: string, level: TripCheck['level'], reason: string) => out.push({ code, level, reason });

  const start = t2ms(t.startedAt);
  const startOK = ok(start);
  const end = t2ms(t.endedAt);
  const endOK = t.endedAt != null && ok(end);
  const src = startSource(t);
  const endSrc = endSource(t);

  // 한 운행 안의 모순
  if (t.endOdo != null && t.startOdo != null && t.endOdo < t.startOdo) {
    add('ODO_REVERSED', 'mismatch', `도착 ${kmText(t.endOdo)}km가 출발 ${kmText(t.startOdo)}km보다 작습니다. 숫자를 다시 확인해 주세요.`);
  }
  if (startOK && endOK && end <= start) add('TIME_REVERSED', 'mismatch', '도착 일시가 출발 일시와 같거나 빠릅니다. 일시를 확인해 주세요.');

  // 사진 중복 (17-final-scope §3.2: 같은 운행은 저장 거부/mismatch, 다른 운행과 같은 사진은 check)
  let dup = false;
  if (t.startPhotoHash && t.endPhotoHash && t.startPhotoHash === t.endPhotoHash) {
    add('DUPLICATE_PHOTO', 'mismatch', '출발과 같은 사진입니다. 도착 계기판을 새로 찍어 주세요.');
    dup = true;
  }
  if (!dup) {
    for (const [name, hash] of [['start', t.startPhotoHash], ['end', t.endPhotoHash]] as const) {
      if (!hash) continue;
      const other = others.find((o) => o.id !== t.id && (o.startPhotoHash === hash || o.endPhotoHash === hash));
      if (other) {
        add('DUPLICATE_PHOTO', 'check', `${sideName(name)} 사진이 ${otherTripDesc(start, other)}의 사진과 같습니다.`);
        break;
      }
    }
  }

  // 같은 차량 다른 운행
  // 서버 sameVehicle: 구간 거리 운행은 같은 차 비교(연속성·순서·겹침·중복)에서 뺀다(POL-206)
  const same = others.filter((o) => o.id !== t.id && o.vehicleId === t.vehicleId && !isRouteTrip(o));
  // 구간 거리 운행은 누적 주행거리가 없어 시간만 본다: 같은 사람(다른 차 포함)의 끝난 누적 주행거리 운행과 겹치면
  // 구간 거리 운행에만 TIME_OVERLAP(POL-206, 09-api 16.3). 구간 거리 운행끼리는 비교하지 않는다(하루 두 번 허용)
  const route = isRouteTrip(t);
  if (startOK && endOK && route) {
    for (const o of others) {
      if (o.employeeId !== t.employeeId || o.endedAt == null || isRouteTrip(o)) continue;
      const os = t2ms(o.startedAt);
      const oe = t2ms(o.endedAt);
      if (ok(os) && ok(oe) && start < oe && end > os) add('TIME_OVERLAP', 'mismatch', `${otherTripDesc(start, o)}과 시간이 겹칩니다. 일시를 확인해 주세요.`);
    }
  } else if (startOK && endOK) {
    for (const o of same) {
      if (o.endedAt == null) continue;
      const os = t2ms(o.startedAt);
      const oe = t2ms(o.endedAt);
      if (!ok(os) || !ok(oe)) continue;
      if (t.endOdo != null && o.endOdo != null && os === start && oe === end && o.startOdo === t.startOdo && o.endOdo === t.endOdo) {
        add('DUPLICATE_TRIP', 'check', `${otherTripDesc(start, o)}과 차량, 시간, 운행 정보가 같습니다.`);
        continue;
      }
      if (start < oe && end > os) add('TIME_OVERLAP', 'mismatch', `${otherTripDesc(start, o)}과 시간이 겹칩니다. 일시를 확인해 주세요.`);
    }
  }
  // 넣은 편도 거리가 도로 거리와 많이 다름(POL-206). 도로 거리를 못 구했으면(routeKm 없음) 붙이지 않는다
  if (route && t.route && t.routeKm != null && t.routeKm > 0) {
    const road = Math.round(t.routeKm);
    const n = t.route.oneWayKm;
    if (routeFarFromRoad(n, t.routeKm)) add('ROUTE_FAR', 'check', `넣은 편도 ${kmText(n)}km가 도로 거리 ${kmText(road)}km와 ${kmText(Math.abs(n - road))}km 차이 납니다.`);
  }

  // 누적거리 연속성(직전 운행 = 도착 시각이 가장 늦은 끝난 운행. 17-final-scope §3.2: 5km 초과 ODO_GAP, 1km 초과 역전만 ODO_BACKWARD mismatch, 1km 이하 표시 없음)
  if (startOK && continuityApplies(t)) {
    const prev = previousTrip(t, same);
    if (prev && prev.endOdo != null) {
      const d = (t.startOdo as number) - prev.endOdo;
      if (d > RULES.gapMinKm) {
        let reason = `직전 도착 ${kmText(prev.endOdo)}km와 출발 ${kmText(t.startOdo as number)}km 사이 ${kmText(d)}km의 기록이 없습니다.`;
        if (d > RULES.gapReservationKm && prev.endedAt != null) reason += ` ${gapHolders(w.reservations, t, prev, same, t2ms(prev.endedAt), start)}`;
        add('ODO_GAP', 'check', reason);
      } else if (-d > RULES.continuityToleranceKm) {
        add('ODO_BACKWARD', 'mismatch', `출발 누적 주행거리 ${kmText(t.startOdo as number)}km가 직전 도착 ${kmText(prev.endOdo)}km보다 작습니다.`);
      }
    } else if (prev != null) {
      const back = previousTripWithValue(t, same);
      if (back && back.endOdo != null && back.endOdo - (t.startOdo as number) > RULES.continuityToleranceKm) {
        add('ODO_BACKWARD', 'mismatch', `출발 누적 주행거리 ${kmText(t.startOdo as number)}km가 앞 운행(${mdHm(back.endedAt!)} 도착) ${kmText(back.endOdo)}km보다 작습니다.`);
      }
    }
  }

  // 다음 운행과의 순서(출발 시각 기준). 1km 초과 역전만 mismatch, 한 곳의 어긋남은 뒤 줄에만
  if (startOK && t.startOdo != null) {
    const next = nextTripOf(same, start);
    if (next && next.startOdo != null) {
      let mine = t.startOdo;
      let side = '출발';
      if (t.endOdo != null && t.endOdo > mine) {
        mine = t.endOdo;
        side = '도착';
      }
      if (mine - next.startOdo > RULES.continuityToleranceKm && !orderShownOnNext(t, next, same)) {
        add('ODO_ORDER', 'mismatch', `이 운행의 ${side} ${kmText(mine)}km가 다음 운행(${mdHm(next.startedAt)} 출발) 출발 ${kmText(next.startOdo)}km보다 큽니다. 일시와 누적거리를 확인해 주세요.`);
      }
    }
  }

  // AI 인식 (17-final-scope §3.2: 차이 2km 이하 = info, 3~999km = check, 1,000km 이상 = mismatch)
  const sides = route
    ? []
    : [
        { name: 'start' as const, ai: t.odoAi?.start ?? null, confirmed: t.startOdo, hasPhoto: !!t.startPhotoHash, takenAt: t.startPhotoTakenAt, at: start, atOK: startOK },
        { name: 'end' as const, ai: t.odoAi?.end ?? null, confirmed: t.endOdo, hasPhoto: !!t.endPhotoHash, takenAt: t.endPhotoTakenAt, at: end, atOK: endOK },
      ];
  for (const sd of sides) {
    if (sd.ai?.value != null && sd.confirmed != null && sd.ai.value !== sd.confirmed) {
      const diff = Math.abs(sd.ai.value - sd.confirmed);
      const level: TripCheck['level'] =
        diff >= RULES.aiEditMismatchKm ? 'mismatch' : diff <= RULES.aiEditInfoMaxKm ? 'info' : 'check';
      add('AI_EDITED', level, `${sideName(sd.name)} 사진에서 읽은 값 ${kmText(sd.ai.value)}km와 입력값 ${kmText(sd.confirmed)}km가 다릅니다.`);
    }
  }
  for (const sd of sides) {
    if (sd.ai?.value == null || sd.confirmed == null) continue;
    const what = otherDisplay(sd.ai.displayRead);
    if (what) add('LOW_CONFIDENCE', 'check', `${sideName(sd.name)} 사진에서 누적 주행거리가 아닌 ${what} 읽었을 수 있습니다. 사진과 비교해 주세요.`);
    else if (sd.ai.confidence === 'low') add('LOW_CONFIDENCE', 'check', `${sideName(sd.name)} 인식이 불확실한 값입니다. 사진과 비교해 주세요.`);
  }
  for (const sd of sides) {
    if (sd.confirmed == null) continue;
    if (sd.name === 'end' && (endSrc === 'next_start' || endSrc === 'admin')) continue;
    if (sd.hasPhoto && sd.ai?.value == null) {
      add('MANUAL_ODO', 'check', `${sideName(sd.name)} 사진에서 누적거리를 읽지 못해(${readLabel(sd.ai)}) 직접 입력한 값입니다.`);
    } else if (sd.name === 'end' && !sd.hasPhoto) {
      const r = (t.endPhotoMissingReason ?? '').trim();
      add('MANUAL_ODO', 'check', `도착 사진 없이 직접 입력한 값입니다.${r ? ` 사유: ${r}` : ''}`);
    }
  }
  if (!t.startPhotoHash && src !== 'carried' && src !== 'route' && photoWasRequired(t)) {
    const r = (t.manualReason ?? '').trim();
    add('START_PHOTO_MISSING', 'check', `사진 없이 직접 입력한 값입니다.${r ? ` 사유: ${r}` : ''}`);
  }

  // 거리 상식 범위(POL-204)
  if (!route && t.endOdo != null && t.startOdo != null) {
    const dist = t.endOdo - t.startOdo;
    let limit: number = RULES.personalLongTripKm;
    let reason = `한 번 운행으로 ${kmText(dist)}km는 깁니다. 숫자를 확인해 주세요.`;
    if (t.kind !== 'personal') {
      const days = tripDays(t);
      limit = s.longTripDailyKm * days;
      reason = MSG.V2_09(days, dist, limit);
    }
    const span = end - start;
    if (dist > limit) add('LONG_TRIP', 'check', reason);
    else if (dist > 0 && startOK && endOK && span >= 0 && span < MINUTE) {
      // 0분 운행에 거리가 있다: 도착이나 출발 일시를 늦게 적었다(서버 rules.go와 같음)
      add('LONG_TRIP', 'check', `0분 동안 ${kmText(dist)}km를 운행한 기록입니다. 출발·도착 일시를 확인해 주세요.`);
    } else if (dist > RULES.shortTripMaxKm && startOK && endOK && span > 0 && span < RULES.minSpeedCheckMs) {
      // 도착이 출발보다 빠르면(TIME_REVERSED) "1분 미만 동안"을 붙이지 않는다(code-review 5, 서버 rules.go와 같게)
      add('LONG_TRIP', 'check', `${durationText(span)} 동안 ${kmText(dist)}km를 운행한 기록입니다. 일시와 누적거리를 확인해 주세요.`);
    } else if (dist > 0 && startOK && endOK && span >= RULES.minSpeedCheckMs) {
      const speed = dist / (span / HOUR);
      if (speed > RULES.maxAvgSpeedKmh) add('LONG_TRIP', 'check', `${durationText(span)} 동안 ${kmText(dist)}km(평균 시속 ${Math.round(speed)}km)는 빠릅니다. 숫자를 확인해 주세요.`);
    }
    if (dist === 0) add('ZERO_DISTANCE', 'check', '출발과 도착 값이 같아 주행거리가 0km입니다. 운행하지 않았다면 운행을 취소해 주세요.');
  }

  // 개인차량 촬영 시각(17-final-scope §3.2: 개인차량 촬영 시각 관련 모두 check)
  if (t.kind === 'personal') {
    for (const sd of sides) {
      if (sd.hasPhoto && sd.takenAt == null) add('EXIF_MISSING', 'check', `${sideName(sd.name)} 사진의 촬영 시각 정보가 없습니다. 운행 일시를 확인해 주세요.`);
      if (!sd.hasPhoto || sd.takenAt == null || !sd.atOK) continue;
      const taken = t2ms(sd.takenAt);
      if (ok(taken) && Math.abs(taken - sd.at) >= RULES.exifMismatchMs) {
        add('EXIF_MISMATCH', 'check', `${sideName(sd.name)} 사진의 촬영 시각 ${mdHm(taken)}과 운행 일시 ${mdHm(sd.at)}이 하루 이상 다릅니다. 사진을 확인해 주세요.`);
      }
    }
  }

  const ufc = usualFarCheck(t, others, w.now);
  if (ufc) out.push(ufc);

  // 빈 구간 메우기(POL-202, FR-112, FR-113)
  const blocker = closeBlocker(t, others);
  if (blocker && t.closeBlock) {
    const cb = t.closeBlock;
    if (cb.code === 'start_smaller') add('CLOSE_FAILED', 'check', MSG.V2_07(mdHm(cb.startedAt), cb.startOdo, t.startOdo));
    else add('CLOSE_FAILED', 'check', MSG.V2_39(mdHm(cb.startedAt), mdHm(t.startedAt)));
  }
  if (t.endOdo != null && endSrc === 'next_start') {
    add('CLOSED_BY_NEXT', 'check', MSG.V2_06(t.endOdo));
    if (t.closedBy?.tripId) {
      const o = all.find((x) => x.id === t.closedBy!.tripId && isCancelled(x));
      if (o) add('CLOSING_TRIP_CANCELLED', 'check', MSG.V2_37(mdHm(o.startedAt), t.endOdo));
    }
  }
  if (t.endOdo != null && endSrc === 'admin') add('CLOSED_BY_ADMIN', 'check', MSG.V2J_01(t.endOdo, t.closedBy?.reason ?? ''));
  if (t.objection?.reason?.trim()) add('END_DISPUTED', 'check', MSG.V2_38(t.objection.employeeName, t.endOdo, t.objection.reason.trim()));

  // 값이 없는 출발·도착(POL-211)
  if (!isCancelled(t) && !route) {
    const missStart = t.startOdo == null && t.startReading !== 'pending';
    const missEnd = t.endedAt != null && t.endOdo == null && t.endReading !== 'pending';
    if (missStart && missEnd) add('ODO_MISSING', 'check', '출발·도착 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요.');
    else if (missStart) add('ODO_MISSING', 'check', MSG.V2J_02);
    else if (missEnd) add('ODO_MISSING', 'check', MSG.V2J_03);
  }

  const otl = openTooLong(t, others, w.reservations, w.now);
  if (otl) out.push(otl);
  const ovd = organizeOverdue(t, s, w.now);
  if (ovd) out.push(ovd);
  return sortChecks(out);
}

/** rules.Apply: distanceKm, userEdited, checks, level, organizeStatus를 채운 새 운행 */
export function applyRules(trip: Trip, w: RuleWorld): Trip {
  // 구간 거리 운행은 누적 주행거리 대신 편도 × (왕복 ? 2 : 1)
  const routeKmOf = (r: Trip['route']) => (r ? r.oneWayKm * (r.roundTrip ? 2 : 1) : null);
  const distanceKm = trip.endOdo != null && trip.startOdo != null ? trip.endOdo - trip.startOdo : isRouteTrip(trip) ? routeKmOf(trip.route) ?? trip.distanceKm : null;
  const edited = (ai: OdoAi | null | undefined, v: number | null) => ai?.value != null && v != null && ai.value !== v;
  const userEdited = edited(trip.odoAi?.start, trip.startOdo) || edited(trip.odoAi?.end, trip.endOdo);
  const checks = evaluate({ ...trip, distanceKm }, w);
  const next: Trip = { ...trip, distanceKm, userEdited, checks, level: levelOf(checks) };
  next.organizeStatus = organizeStatus(next);
  return next;
}

/** rules.RefreshOpen + 서버 tripView: 읽을 때 시계에 달린 코드를 다시 붙이고 보기 칸을 채운다 */
export function viewTrip(trip: Trip, w: RuleWorld): Trip {
  const s = settingsWithDefaults(w.settings);
  const kept = trip.checks.filter((c) => !READ_TIME_CODES.has(c.code));
  const act = active(w.trips, trip.id);
  const otl = openTooLong(trip, act, w.reservations, w.now);
  if (otl) kept.push(otl);
  const ovd = organizeOverdue(trip, s, w.now);
  if (ovd) kept.push(ovd);
  const checks = sortChecks(kept);
  const destText = (trip.destination ?? '').trim();
  const refMs = ok(t2ms(trip.startedAt)) ? t2ms(trip.startedAt) : w.now;
  const med = destText && qualifiesForUsualView(trip) ? usualDestinationMedian(destText, w.trips, refMs, trip.id) : null;
  let suggestedDestination = trip.suggestedDestination;
  if (!destText && trip.reservationId) {
    const r = activeReservationOf(trip, w.reservations) ?? w.reservations.find((x) => x.id === trip.reservationId);
    if (r?.destination?.trim()) suggestedDestination = r.destination.trim();
  }
  const t: Trip = {
    ...trip,
    status: trip.status ?? (trip.endedAt ? 'completed' : 'in_use'),
    checks,
    level: levelOf(checks),
    startOdoSource: startSource(trip),
    endOdoSource: endSource(trip),
    stops: stopList(trip),
    fuels: fuelList(trip),
    returnDate: returnDay(trip, w.reservations),
    startPhotoPolicy: policyOf(trip),
    startPhotoConditions: trip.startPhotoConditions ?? [],
    returnDateHistory: trip.returnDateHistory ?? [],
    edits: trip.edits ?? [],
    startReading: trip.startReading ?? '',
    endReading: trip.endReading ?? '',
    closedBy: trip.closedBy ?? null,
    closeBlock: trip.closeBlock ?? null,
    objection: trip.objection ?? null,
    supplementedAt: trip.supplementedAt ?? null,
    organizedAt: trip.organizedAt ?? null,
    startOdoCarried: trip.startOdoCarried ?? null,
    conditionalHours: trip.conditionalHours ?? 0,
    usualDistanceKm: med != null ? Math.round(med) : (qualifiesForUsualView(trip) ? (trip.usualDistanceKm ?? null) : null),
    ...(suggestedDestination ? { suggestedDestination } : {}),
  };
  t.organizeStatus = organizeStatus(t);
  t.needsSupplement = needsSupplement(t);
  return t;
}

// ───────────────────────── 출발 사진 판단(startcheck.go) ─────────────────────────

/** 이 차에서 at 이전에 도착 시각이 가장 늦은 끝난 운행 */
export function lastArrived(vehicleId: string, at: number, trips: Trip[]): Trip | null {
  let best: Trip | null = null;
  let bestAt = 0;
  for (const t of trips) {
    if (t.vehicleId !== vehicleId || isCancelled(t) || t.endedAt == null || isRouteTrip(t)) continue;
    const e = t2ms(t.endedAt);
    if (e > at) continue;
    if (best == null || e > bestAt || (e === bestAt && t2ms(t.startedAt) > t2ms(best.startedAt))) {
      best = t;
      bestAt = e;
    }
  }
  return best;
}

/** 이 차의 열린 운행 중 가장 늦게 출발한 것(exceptEmployee의 운행은 뺀다) */
export function openTripOf(vehicleId: string, trips: Trip[], exceptEmployee = ''): Trip | null {
  let best: Trip | null = null;
  for (const t of trips) {
    if (t.vehicleId !== vehicleId || !isOpen(t) || (exceptEmployee && t.employeeId === exceptEmployee)) continue;
    if (best == null || t2ms(t.startedAt) > t2ms(best.startedAt)) best = t;
  }
  return best;
}

export function openTripInfo(t: Trip, w: RuleWorld): OpenTrip {
  const name = w.employees?.find((e) => e.id === t.employeeId)?.name ?? t.employeeName;
  const day = returnDay(t, w.reservations);
  return {
    tripId: t.id,
    employeeId: t.employeeId,
    employeeName: name,
    startedAt: t.startedAt,
    startOdo: t.startOdo,
    returnDate: day,
    returnDatePassed: returnDayPassed(day, w.now),
    open: isOpen(t),
  };
}

/** 이 사람의 이 차 예약 중 at을 덮는 것(시작 1시간 전부터 끝까지) */
export function ownReservation(vehicleId: string, empId: string, at: number, res: Reservation[]): Reservation | null {
  if (!empId) return null;
  return (
    res.find((r) => r.vehicleId === vehicleId && r.employeeId === empId && r.status === 'active' && at >= t2ms(r.startAt) - RULES.reservationLeadMs && at < t2ms(r.endAt)) ?? null
  );
}

function unrecordedReservation(vehicleId: string, empId: string, from: number, at: number, w: RuleWorld): Reservation | null {
  for (const r of w.reservations) {
    if (r.vehicleId !== vehicleId || r.employeeId === empId || r.tripId != null || r.status === 'cancelled' || r.status === 'cancelled_by_admin') continue;
    const rs = t2ms(r.startAt), re = t2ms(r.endAt);
    if (!ok(rs) || !ok(re) || !(rs < at) || !(re > from)) continue;
    const recorded = w.trips.some((t) => {
      if (t.vehicleId !== vehicleId || t.employeeId !== r.employeeId || isCancelled(t)) return false;
      const ts = t2ms(t.startedAt);
      const te = t.endedAt != null ? t2ms(t.endedAt) : at;
      return ts < re && te > rs;
    });
    if (!recorded) return r;
  }
  return null;
}

/** V2-02 */
export function prevOpenMessage(p: OpenTrip): string {
  return MSG.V2_02(p.employeeName, mdHm(p.startedAt));
}

/** POL-201: empId가 at에 이 차로 출발할 때의 판단(GET /api/vehicles/{id}/start-check) */
export function startCheck(v: Vehicle, empId: string, at: number, w: RuleWorld): StartCheck {
  const s = settingsWithDefaults(w.settings);
  const c: StartCheck = {
    vehicleId: v.id,
    kind: v.kind,
    policy: s.startPhotoPolicy,
    conditionalHours: 0,
    photoRequired: false,
    conditions: [],
    carriedOdo: null,
    carriedFromTripId: null,
    lastEndedAt: null,
    prevTrip: null,
    returnDate: '',
    reservationId: null,
  };
  const add = (code: StartCondition['code'], message: string) => c.conditions.push({ code, message });

  const last = lastArrived(v.id, at, w.trips);
  if (last) {
    c.carriedFromTripId = last.id;
    c.lastEndedAt = last.endedAt;
    if (last.endOdo != null) c.carriedOdo = last.endOdo;
  } else if (v.lastOdo != null) {
    c.carriedOdo = v.lastOdo;
  }
  const open = openTripOf(v.id, w.trips, empId);
  if (open) c.prevTrip = openTripInfo(open, w);
  else if (last && last.endOdo == null) c.prevTrip = openTripInfo(last, w);
  const own = ownReservation(v.id, empId, at, w.reservations);
  if (own) {
    c.reservationId = own.id;
    c.returnDate = kstDay(t2ms(own.endAt));
  } else {
    c.returnDate = kstDay(at);
  }

  if (v.kind !== 'corporate') {
    c.policy = 'always';
    add('always', MSG.V2_04);
    c.photoRequired = true;
    return c;
  }
  if (c.policy === 'conditional') c.conditionalHours = s.conditionalHours;
  if (c.policy === 'always') add('always', MSG.V2_04);
  if (!last && c.carriedOdo == null) add('no_history', MSG.V2_03);
  if (c.prevTrip?.open) add('prev_open', prevOpenMessage(c.prevTrip));
  else if (c.prevTrip) add('prev_end_missing', MSG.V2J_04(c.prevTrip.employeeName, mdHm(c.prevTrip.startedAt)));
  if (c.policy === 'conditional' && last && last.endedAt) {
    const lastEnd = t2ms(last.endedAt);
    if (at - lastEnd >= s.conditionalHours * HOUR) add('hours_passed', MSG.V2_27(s.conditionalHours));
    const r = unrecordedReservation(v.id, empId, lastEnd, at, w);
    if (r) {
      const rs = t2ms(r.startAt), re = t2ms(r.endAt);
      const endLabel = kstDay(re) !== kstDay(rs) ? mdHm(re) : hm(re);
      const name = w.employees?.find((e) => e.id === r.employeeId)?.name ?? r.employeeName;
      add('unrecorded_reservation', MSG.V2_28(mdHm(rs), endLabel, name));
    }
  }
  c.photoRequired = c.conditions.length > 0;
  return c;
}
