// 운전자 흐름의 기기 쪽 상태. 출발 저장(POST /api/trips/start)이 끝나면 tripId를 보관하고,
// 도착 저장 때 POST /api/trips/{tripId}/end로 보낸다. 탭을 닫아도 이어지게 localStorage에 둔다
// (ui-conventions 13장 8). 서버에 운행이 있으므로 기기 값이 사라져도 홈이 되살린다.
import type { Employee, OdoAi, Trip, Usage, Vehicle } from './types';

export interface TripDraft {
  employee?: Employee;
  vehicle?: Vehicle;
  /** 예약에서 출발하면 그 예약 */
  reservationId?: string | null;
  /** 출발 저장 뒤에만 있음. 이게 있으면 "운행 중" */
  tripId?: string;
  startOdo?: number;
  startPhotoId?: string | null;
  startOdoAi?: OdoAi | null;
  manualReason?: string;
  startedAt?: string;
  origin?: string;
  originLat?: number | null;
  originLng?: number | null;
  projectCode?: string;
  projectName?: string;
  usage?: Usage;
}

const KEY = 'break.tripDraft';
const LAST_EMPLOYEE = 'break.lastEmployee';
const LAST_VEHICLE = 'break.lastVehicleId';

export function loadDraft(): TripDraft {
  try {
    // 예전(sessionStorage) 값이 있으면 옮긴다.
    const legacy = sessionStorage.getItem(KEY);
    if (legacy && !localStorage.getItem(KEY)) localStorage.setItem(KEY, legacy);
    sessionStorage.removeItem(KEY);
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as TripDraft;
  } catch {
    return {};
  }
}

export type ActiveDraft = TripDraft & { tripId: string; vehicle: Vehicle; employee: Employee; startOdo: number };

/** 운행 중(출발 저장됨)인가 */
export function isInProgress(d: TripDraft = loadDraft()): d is ActiveDraft {
  return Boolean(d.tripId && d.vehicle && d.employee && d.startOdo != null);
}

export function saveDraft(patch: TripDraft): TripDraft {
  const next = { ...loadDraft(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

/** 출발 전 선택을 새로 시작한다. 운행 중이면 아무것도 바꾸지 않는다(다른 차가 섞이지 않게). */
export function beginDraft(patch: TripDraft): TripDraft {
  const cur = loadDraft();
  if (isInProgress(cur)) return cur;
  localStorage.setItem(KEY, JSON.stringify(patch));
  return patch;
}

export function clearDraft() {
  localStorage.removeItem(KEY);
  sessionStorage.removeItem(KEY);
}

/** 서버의 도착 안 한 운행으로 draft를 다시 만든다(새로고침·새 탭·기기 값 유실). */
export function draftFromTrip(trip: Trip, vehicle: Vehicle | undefined, employee: Employee): ActiveDraft {
  return {
    employee,
    vehicle: vehicle ?? {
      id: trip.vehicleId,
      plateNo: trip.plateNo,
      model: trip.model,
      kind: trip.kind,
      category: '승용',
      status: 'in_use',
      ownerEmployeeId: null,
      lastOdo: trip.startOdo,
      lastDestination: trip.origin,
      deletedAt: null,
    },
    reservationId: trip.reservationId,
    tripId: trip.id,
    // v2에서 사진만으로 출발해 아직 값이 없는 운행(startOdo null)은 기존 도착 화면이 0으로 본다. v2 화면은 운행을 직접 쓴다
    startOdo: trip.startOdo ?? 0,
    startPhotoId: null,
    startOdoAi: trip.odoAi.start,
    manualReason: trip.manualReason,
    startedAt: trip.startedAt,
    origin: trip.origin,
    originLat: trip.originLat,
    originLng: trip.originLng,
    projectCode: trip.projectCode,
    projectName: trip.projectName ?? '',
    usage: trip.usage,
  };
}

export function lastEmployee(): Employee | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_EMPLOYEE) ?? 'null') as Employee | null;
  } catch {
    return null;
  }
}

const RECENT_EMPLOYEES = 'break.recentEmployees';

export function rememberEmployee(e: Employee) {
  localStorage.setItem(LAST_EMPLOYEE, JSON.stringify(e));
  try {
    const list = [e, ...recentEmployees().filter((x) => x.id !== e.id)].slice(0, 3);
    localStorage.setItem(RECENT_EMPLOYEES, JSON.stringify(list));
  } catch {
    /* 기억 못 해도 이번 선택엔 쓴다 */
  }
}

/** 최근 고른 사용자 최대 3명(최근 순). 사용자 고르기의 "최근 사용" 칩 */
export function recentEmployees(): Employee[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_EMPLOYEES) ?? 'null') as Employee[] | null;
    if (Array.isArray(list) && list.length) return list.slice(0, 3);
  } catch {
    /* 아래로 */
  }
  const last = lastEmployee();
  return last ? [last] : [];
}

export function lastVehicleId(): string | null {
  return localStorage.getItem(LAST_VEHICLE);
}

export function rememberVehicle(id: string) {
  localStorage.setItem(LAST_VEHICLE, id);
}

// 개인차 경비 계정 앞머리 (제)/(판)/(경). 기본 (판)(erp-api.md 2장)
const PREFIX_KEY = 'break.expensePrefix';
export function expensePrefix(): string {
  try {
    return localStorage.getItem(PREFIX_KEY) || '(판)';
  } catch {
    return '(판)';
  }
}
export function rememberExpensePrefix(p: string) {
  try {
    localStorage.setItem(PREFIX_KEY, p);
  } catch {
    /* 저장 못 해도 이번 운행엔 쓴다 */
  }
}
