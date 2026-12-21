// 새 예약의 쓸 수 있는 차 / 쓸 수 없는 차(이유)와 같은 시간 내 예약.
// 실서버: GET /api/reservations/options (server/internal/api/reservation_options.go)
// 가짜 데이터: 같은 규칙을 여기서 계산한다(정비 중 → 검사 만료 → 운행 중 → 다른 예약).
import { USE_FIXTURES, getJson, listReservations, listVehicles, qs } from '../../api/client';
import { fleetFromVehicle } from '../../api/ops';
import type { Reservation, Vehicle } from '../../api/types';

export type OptionReason = '' | 'in_use' | 'reserved' | 'maintenance' | 'inspection_expired';

export interface ReservationOption {
  vehicle: Vehicle;
  available: boolean;
  reason: OptionReason;
  /** 운행 중·다른 예약일 때 그 사람 */
  employeeName: string;
  reservation: Reservation | null;
}

export interface ReservationOptions {
  from: string;
  to: string;
  options: ReservationOption[];
  /** 같은 사람의 같은 시간 예약(다른 차 포함). 있으면 화면이 그 자리에서 알린다 */
  employeeConflict: Reservation | null;
}

const ms = (iso: string) => new Date(iso).getTime();
const overlaps = (aS: number, aE: number, bS: number, bE: number) => aS < bE && bS < aE;
const blocking = (r: Reservation) => r.status === 'active' || r.status === 'in_use';
const INSPECTION_GRACE_DAYS = 31;

/** 검사 기한 + 31일이 예약 날짜 전에 끝났나(서버 inspectionExpired와 같음) */
export function inspectionExpired(dueAt: string | null | undefined, startIso: string): boolean {
  if (!dueAt) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueAt.trim());
  if (!m) return false;
  const last = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + INSPECTION_GRACE_DAYS);
  const kst = new Date(ms(startIso) + 9 * 3600_000);
  const day = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate());
  return day > last;
}

/**
 * 열린 운행이 차를 잡고 있는 끝: 예정 반납(예약이 있으면 그 끝, 없으면 돌아오는 날 18:00).
 * 예정 반납이 지났는데 아직 열려 있으면(반납 지연) 언제 돌아올지 몰라 끝없이 잡은 것으로 본다(서버 reservations/options와 같음).
 */
function openTripUntil(v: Vehicle, list: Reservation[], now: number): number {
  const t = v.openTrip;
  if (!t) return 0;
  const linked = list.find((r) => r.tripId === t.tripId);
  let planned = linked ? ms(linked.endAt) : t.returnDate ? ms(`${t.returnDate}T18:00:00+09:00`) : ms(t.startedAt);
  if (Number.isNaN(planned)) planned = ms(t.startedAt);
  if (planned <= now) return Number.POSITIVE_INFINITY;
  return planned;
}

function sortOptions(list: ReservationOption[]) {
  return list.sort((a, b) => (a.available === b.available ? a.vehicle.id.localeCompare(b.vehicle.id) : a.available ? -1 : 1));
}

export async function reservationOptions(from: string, to: string, employeeId: string, excludeReservationId?: string): Promise<ReservationOptions> {
  if (!USE_FIXTURES) {
    return getJson<ReservationOptions>(`/api/reservations/options${qs({ from, to, employeeId, excludeReservationId })}`);
  }
  const [vehicles, list] = await Promise.all([listVehicles(), listReservations()]);
  const now = Date.now();
  const s = ms(from);
  const e = ms(to);
  const live = list.filter((r) => blocking(r) && r.id !== excludeReservationId);
  const options: ReservationOption[] = vehicles
    .filter((v) => v.kind === 'corporate' && !v.deletedAt)
    .map((v) => {
      const base: ReservationOption = { vehicle: v, available: true, reason: '', employeeName: '', reservation: null };
      if (v.status === 'maintenance') return { ...base, available: false, reason: 'maintenance' };
      if (inspectionExpired(fleetFromVehicle(v).inspectionDueAt, from)) return { ...base, available: false, reason: 'inspection_expired' };
      const open = v.openTrip?.open !== false ? v.openTrip : null;
      if (open && !(excludeReservationId && live.some((r) => r.tripId === open.tripId && r.id === excludeReservationId))) {
        if (overlaps(s, e, ms(open.startedAt), openTripUntil(v, list, now))) return { ...base, available: false, reason: 'in_use', employeeName: open.employeeName };
      }
      const hit = live
        .filter((r) => r.vehicleId === v.id)
        .sort((a, b) => ms(a.startAt) - ms(b.startAt))
        .find((r) => overlaps(s, e, ms(r.startAt), ms(r.endAt)));
      if (hit) return { ...base, available: false, reason: hit.status === 'in_use' ? 'in_use' : 'reserved', employeeName: hit.employeeName, reservation: hit };
      return base;
    });
  const mine =
    live
      .filter((r) => r.employeeId === employeeId)
      .sort((a, b) => ms(a.startAt) - ms(b.startAt))
      .find((r) => overlaps(s, e, ms(r.startAt), ms(r.endAt))) ?? null;
  return { from, to, options: sortOptions(options), employeeConflict: mine };
}
