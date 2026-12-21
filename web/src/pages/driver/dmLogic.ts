// 직원 모바일 화면(dm)의 판단·글자 만들기. 화면 없이 점검할 수 있게 React를 쓰지 않는다(pages/driver/dm.check.ts).
import type { Fuel, Reservation, Trip, Vehicle } from '../../api/types';
import { km } from '../../format';
import { MSG } from '../../messages';

/** 서버 규칙(RULES.maxStops, V2-30)과 같은 값: 경유지는 열 곳까지 */
export const MAX_STOPS = 10;

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const KST = 9 * 3600_000;
const p2 = (n: number) => String(n).padStart(2, '0');

function kst(v: string | number) {
  const t = typeof v === 'number' ? v : Date.parse(v);
  const d = new Date(t + KST);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
}

/** "12.20(일)" */
export function mdDay(v: string | number): string {
  const k = kst(v);
  return `${p2(k.mo)}.${p2(k.d)}(${DOW[k.wd]})`;
}
/** "12.20(일) 08:00" */
export function mdHmText(v: string | number): string {
  const k = kst(v);
  return `${mdDay(v)} ${p2(k.h)}:${p2(k.mi)}`;
}
/** "08:00" */
export function hmText(v: string | number): string {
  const k = kst(v);
  return `${p2(k.h)}:${p2(k.mi)}`;
}
/** YYYY-MM-DD(KST) */
export function dayOf(v: string | number): string {
  const k = kst(v);
  return `${k.y}-${p2(k.mo)}-${p2(k.d)}`;
}
/** 같은 날이면 "12.23(수) 09:00~12:00", 아니면 "12.20(일) 08:00 ~ 12.22(화) 18:00" */
export function rangeText(start: string, end: string | null | undefined): string {
  if (!end) return mdHmText(start);
  if (dayOf(start) === dayOf(end)) return `${mdHmText(start)}~${hmText(end)}`;
  return `${mdHmText(start)} ~ ${mdHmText(end)}`;
}
/** YYYY-MM-DD → "12.22(화)" */
export function mdOfDayText(day: string): string {
  return mdDay(Date.parse(`${day}T12:00:00+09:00`));
}

/** 받침에 따라 "로"/"으로"(ㄹ 받침은 "로"). 한글이 아니면 끝 숫자 읽기로, 그 밖은 "로" */
export function josaRo(word: string): string {
  const w = word.trim();
  const last = w.charCodeAt(w.length - 1);
  if (last >= 0xac00 && last <= 0xd7a3) {
    const jong = (last - 0xac00) % 28;
    return jong === 0 || jong === 8 ? '로' : '으로';
  }
  const ch = w[w.length - 1] ?? '';
  // 영(ㅇ)·삼(ㅁ)·육(ㄱ)만 받침이 ㄹ이 아니다
  if ('036'.includes(ch)) return '으로';
  return '로';
}

/** 방문 목적: purpose, 옛 데이터는 memo */
export const purposeOf = (t: Pick<Trip, 'purpose' | 'memo'>): string => (t.purpose ?? '').trim() || (t.memo ?? '').trim();

/** 예약의 방문 목적(예약에 purpose 칸이 생기기 전 서버는 비어 있다) */
export const reservationPurpose = (r: Reservation | null | undefined): string => ((r as (Reservation & { purpose?: string }) | null | undefined)?.purpose ?? '').trim();

/** "용인 본사 → 청주 협력사 → 오창 공장"(빈 칸은 뺀다) */
export function routeText(origin: string, stops: readonly string[], dest: string): string {
  return [origin, ...stops, dest].map((s) => (s ?? '').trim()).filter(Boolean).join(' → ');
}

/** 42.6 → "42.6L" */
export function litersText(n: number | null | undefined): string {
  if (n == null) return '-';
  return `${Number.isInteger(n) ? n : Math.round(n * 10) / 10}L`;
}
/** 합계 주유량(소수 한 자리) · 금액 */
export function fuelTotals(fuels: readonly Pick<Fuel, 'liters' | 'amount'>[]): { liters: string; amount: number } {
  const l = fuels.reduce((s, f) => s + (f.liters ?? 0), 0);
  const a = fuels.reduce((s, f) => s + (f.amount ?? 0), 0);
  return { liters: String(Math.round(l * 10) / 10), amount: a };
}

/**
 * 계기판 사진 단계([출발]·도착 1단계 [다음])를 넘어가도 되나.
 * 읽는 중이면 아직: 넘긴 뒤 값이 와서(예: 출발보다 작음) 마지막 버튼만 이유 없이 꺼지던 문제를 막는다.
 * 읽기가 끝나거나 실패하면(직접 입력 칸이 열림) 값이 있을 때 넘어간다.
 */
export function odoStepReady(s: { hasPhoto: boolean; busy: boolean; photoId: string | null; inputOpen: boolean; odo: number | null; blocked?: boolean }): boolean {
  if (!s.hasPhoto || s.busy || s.photoId == null) return false;
  if (s.inputOpen && s.odo == null) return false;
  return !s.blocked;
}

/** 개인차 외근·출장 구분(개인차량 경비 정산서 D열 목록과 같은 글자) */
export const TRIP_TYPES = ['외근', '국내출장', '해외출장', '본사'] as const;
export type TripType = (typeof TRIP_TYPES)[number];
export function tripTypeOf(v: string | null | undefined): TripType {
  return (TRIP_TYPES as readonly string[]).includes(v ?? '') ? (v as TripType) : '외근';
}

/** 서버 EXIF_MISMATCH 기준(rules.ExifMismatch): 촬영 시각과 운행 일시가 이만큼 다르면 다른 날 사진 */
export const EXIF_MISMATCH_MS = 24 * 3600_000;

/**
 * 개인차 계기판 사진 촬영 시각 한 줄(증빙). 서버 판정과 같게:
 * EXIF가 없으면 "미확인"(EXIF_MISSING), 운행 일시와 24시간 이상 다르면 경고(EXIF_MISMATCH). 아직 올리는 중이면 null.
 */
export function photoTakenNote(
  takenAt: string | null | undefined,
  atMs: number,
): { text: string; value: string; tone?: 'warn'; missing: boolean; far: boolean } | null {
  if (takenAt === undefined) return null;
  const t = takenAt ? Date.parse(takenAt) : NaN;
  if (Number.isNaN(t)) return { text: MSG.DM.photoTakenUnknown, value: MSG.DM.unknownTime, tone: 'warn', missing: true, far: false };
  if (Number.isFinite(atMs) && Math.abs(t - atMs) >= EXIF_MISMATCH_MS) return { text: MSG.DM.photoTakenFar(mdHmText(t)), value: mdHmText(t), tone: 'warn', missing: false, far: true };
  return { text: MSG.DM.photoTaken(mdHmText(t)), value: mdHmText(t), missing: false, far: false };
}

/** 출발값과 앞 운행 도착값의 차이: 많으면 more(확인 시트), 작으면 less(띠), 같으면 null */
export function startGap(odo: number | null | undefined, prevEnd: number | null | undefined): { kind: 'more' | 'less'; diff: number } | null {
  if (odo == null || prevEnd == null || odo === prevEnd) return null;
  return odo > prevEnd ? { kind: 'more', diff: odo - prevEnd } : { kind: 'less', diff: prevEnd - odo };
}

const H = 3600_000;

/**
 * 홈 [운행 시작]이 바로 갈 예약 차. 지금 앞뒤 1시간 안의 예약이 먼저, 없으면 오늘 시작하는(또는 이미 시작한) 활성 예약.
 * 차가 하나로 정해지지 않거나, 정비 중이거나, 다른 사람이 타고 있으면 null(차 선택으로).
 */
/** 정기검사 기한이 지난 법인차(서버 차량 응답의 legalAlert). 차 고르기에서 탈 수 없는 차로 */
export function inspectionExpired(v: Pick<Vehicle, 'legalAlert'>): boolean {
  return v.legalAlert?.kind === 'inspection' && v.legalAlert.expired === true;
}

/**
 * 지금 탈 수 있는 내 예약(홈 [운행 시작]과 차 선택이 같이 쓰는 한 규칙).
 * 아직 운행을 시작하지 않은 예약 중 끝 + 1시간이 지나지 않았고, 시작 1시간 전이 지났거나 오늘(또는 전에) 시작하는 것. 빠른 순.
 */
export function usableReservations(list: readonly Reservation[], now: number): Reservation[] {
  const today = dayOf(now);
  return list
    .filter((r) => (r.status === 'active' || r.status === 'in_use') && !r.tripId && Date.parse(r.endAt) + H > now)
    .filter((r) => Date.parse(r.startAt) - H <= now || dayOf(r.startAt) <= today)
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
}

export function reservedTarget(
  reservations: readonly Reservation[],
  vehicles: readonly Vehicle[],
  now: number,
): { vehicle: Vehicle; reservation: Reservation } | null {
  const active = usableReservations(reservations, now);
  if (active.length === 0) return null;
  const inWindow = active.filter((r) => Date.parse(r.startAt) - H <= now);
  const candidates = inWindow.length > 0 ? inWindow : active;
  if (new Set(candidates.map((r) => r.vehicleId)).size !== 1) return null;
  const reservation = [...candidates].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))[0];
  const vehicle = vehicles.find((v) => v.id === reservation.vehicleId && v.kind === 'corporate' && !v.deletedAt);
  if (!vehicle || vehicle.status === 'maintenance' || vehicle.openTrip || inspectionExpired(vehicle)) return null;
  return { vehicle, reservation };
}

/**
 * 미입력 기록 한 건인가(홈 "미입력 기록 n"과 내 기록 "미입력 n건"이 같이 쓰는 한 규칙).
 * 서버 정리 대기(organize pending: 도착지·누적 주행거리가 빔)와 같다. 보완할 운행(needsSupplement)은 따로 센다.
 */
export function isMissingRecord(t: Pick<Trip, 'status' | 'kind' | 'endedAt' | 'destination' | 'startOdo' | 'endOdo' | 'route' | 'organizeStatus' | 'needsSupplement'>): boolean {
  if (t.status === 'cancelled' || t.needsSupplement) return false;
  if (t.organizeStatus) return t.organizeStatus === 'pending' || (t.organizeStatus === 'in_use' && t.startOdo == null);
  if (!t.endedAt) return t.startOdo == null;
  return !(t.destination ?? '').trim() || (!t.route && (t.startOdo == null || t.endOdo == null));
}

/** 미입력 기록에서 직원이 할 일 한 줄 */
export function missingTodoText(t: Pick<Trip, 'endedAt' | 'destination' | 'startOdo' | 'endOdo' | 'route'>): string {
  if (t.endedAt && !(t.destination ?? '').trim()) return '도착지 입력';
  if (!t.route && (t.startOdo == null || (t.endedAt && t.endOdo == null))) return '누적 주행거리 입력';
  return '계기판 숫자 확인';
}

/** 담당자 요청 종류 → 직원이 할 일(관리자 판정 낱말을 쓰지 않는다). arrival_missing은 배차 현황의 [반납 요청]으로도 온다 */
export function requestTodoText(kind: string): string {
  switch (kind) {
    case 'arrival_missing':
      return '반납 요청';
    case 'destination_empty':
      return '도착지 입력';
    case 'organize_overdue':
      return '미입력 기록 채우기';
    case 'supplement':
      return '도착 기록 채우기';
    case 'reservation_check':
      return '예약 출발 확인';
    case 'gap_fill':
      return '운행 기록 추가';
    default:
      return '계기판 숫자 확인';
  }
}

/** 홈 '다음 예약': 시작 전인 활성 예약 중 가장 빠른 것(지금 카드에 나온 예약은 뺀다) */
export function nextReservation(reservations: readonly Reservation[], now: number, exceptId?: string | null): Reservation | null {
  return (
    reservations
      .filter((r) => r.status === 'active' && !r.tripId && r.id !== exceptId && Date.parse(r.endAt) > now)
      .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))[0] ?? null
  );
}

/** 예약한 차를 다른 사람이 아직 타고 있으면 그 사람 이름(돌아오는 날이 지났거나 예약 시작일 이후로 잡혀 있을 때) */
export function notReturnedBy(r: Reservation, v: Vehicle | undefined, me: string): string | null {
  const o = v?.openTrip;
  if (!o || o.employeeId === me) return null;
  if (o.returnDatePassed || !o.returnDate || o.returnDate >= dayOf(r.startAt)) return o.employeeName;
  return null;
}

/** 여러 날 운행(돌아오는 날이 출발한 날보다 뒤)이면 "출장" */
export function isAway(t: Pick<Trip, 'startedAt' | 'returnDate'>): boolean {
  return !!t.returnDate && t.returnDate > dayOf(t.startedAt);
}

export type MissingKey = 'startOdo' | 'endOdo' | 'origin' | 'destination' | 'purpose' | 'project';

/** 미입력 기록 한 건에서 비어 있는 칸(화면에 입력칸으로 보일 순서) */
export function missingKeys(t: Trip): MissingKey[] {
  const out: MissingKey[] = [];
  const route = !!t.route;
  if (!route && t.startOdo == null && t.startReading !== 'pending') out.push('startOdo');
  if (!route && t.endedAt && t.endOdo == null && t.endReading !== 'pending') out.push('endOdo');
  if (!(t.origin ?? '').trim()) out.push('origin');
  if (t.endedAt && !(t.destination ?? '').trim()) out.push('destination');
  if (!purposeOf(t)) out.push('purpose');
  if (!(t.projectCode ?? '').trim() && !(t.projectName ?? '').trim()) out.push('project');
  return out;
}

/** 영수증 한 장씩 확인: 다음에 볼 순번(끝이면 null → 모음 화면) */
export function nextReceiptIndex(count: number, at: number): number | null {
  return at + 1 < count ? at + 1 : null;
}

/** "15,846" 같은 숫자 글자 → 숫자. 빈 칸이면 null */
export function digitsNumber(s: string): number | null {
  const d = s.replace(/[^\d]/g, '');
  return d === '' ? null : Number(d);
}
/** 주유량 글자 → 숫자(소수 한 자리까지) */
export function litersNumber(s: string): number | null {
  const t = s.replace(/[^\d.]/g, '');
  if (t === '' || t === '.') return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}
export const kmText = (n: number) => km(n);
