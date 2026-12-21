import type { Trip, TripStatus } from './types';

/** 서버가 status를 안 보내도 같은 뜻으로 읽는다: 도착 있으면 completed, 없으면 in_use */
export function tripStatus(t: Pick<Trip, 'endedAt'> & { status?: TripStatus }): TripStatus {
  return t.status ?? (t.endedAt ? 'completed' : 'in_use');
}
