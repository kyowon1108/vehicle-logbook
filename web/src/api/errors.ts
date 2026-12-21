// 서버 오류 본문 { code, message, field?, … }을 담는 오류. client.ts가 다시 내보낸다.
// v2(docs/plan/09-api.md)에서 prevTrip, conditions, trip 칸이 더해졌다.
import type { OpenTrip, ReservationConflict, StartCondition, Trip } from './types';

export interface ApiErrorExtra {
  field?: string | null;
  conflict?: ReservationConflict | null;
  count?: number | null;
  photoId?: string | null;
  /** 409 PREV_TRIP_OPEN, START_ODO_REQUIRED: 앞 열린 운행 */
  prevTrip?: OpenTrip | null;
  /** 409 START_PHOTO_REQUIRED, START_ODO_REQUIRED: 걸린 조건 */
  conditions?: StartCondition[] | null;
  /** 409 TRIP_CHANGED: 최신 운행(V2-48) */
  trip?: Trip | null;
}

/** 2xx가 아닐 때 서버 본문 { code, message, field?, conflict?, count? } (api-contract 0장) */
export class ApiError extends Error {
  status: number;
  code: string;
  field: string | null;
  conflict: ReservationConflict | null;
  count: number | null;
  /** 사진 분석이 실패해도 서버가 사진은 저장하고 돌려주는 id. 사진을 잃지 않게 운행에 그대로 보낸다 */
  photoId: string | null;
  prevTrip: OpenTrip | null;
  conditions: StartCondition[];
  trip: Trip | null;
  constructor(status: number, code: string, message: string, extra: ApiErrorExtra = {}) {
    super(message || code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.field = extra.field ?? null;
    this.conflict = extra.conflict ?? null;
    this.count = extra.count ?? null;
    this.photoId = extra.photoId ?? null;
    this.prevTrip = extra.prevTrip ?? null;
    this.conditions = extra.conditions ?? [];
    this.trip = extra.trip ?? null;
  }
}

/** 409 RESERVATION_CONFLICT. 화면은 conflict로 RSV-01 + 빈 시간 제안을 보여 준다. */
export class ReservationConflictError extends ApiError {
  declare conflict: ReservationConflict;
  constructor(conflict: ReservationConflict, message = '예약 시간이 겹칩니다.') {
    super(409, 'RESERVATION_CONFLICT', message, { conflict });
    this.name = 'ReservationConflictError';
  }
}

/** err가 이 코드의 ApiError인가. 예: isApiError(err, 'PREV_TRIP_OPEN') */
export function isApiError(err: unknown, ...codes: string[]): err is ApiError {
  return err instanceof ApiError && (codes.length === 0 || codes.includes(err.code));
}

/** 요청을 화면이 끊었다(AbortController). 사용자에게 오류로 보이지 않는다 */
export function isAborted(err: unknown): boolean {
  return isApiError(err, 'ABORTED') || (err as Error | null)?.name === 'AbortError';
}
