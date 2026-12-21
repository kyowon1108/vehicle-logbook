// 개인차량 구간 기록(SCR-D07)과 내 기록(SCR-D08)의 구간 거리 도우미.
//
// 구간 목록은 서버에 사람별로 있다(GET/POST/DELETE /api/employees/{id}/routes, route-contract).
// 다녀온 날마다 POST /api/trips + route 로 구간 거리 운행 한 건을 만든다(createRouteTrip).
// 구간 거리 운행에는 누적 주행거리가 없다(startOdo·endOdo = null, 출처 "route", distanceKm = 편도 × (왕복 ? 2 : 1)).
// 예전에 이 기기에 두던 구간 목록(localStorage "break.v2.personalRoutes.*")은 읽지 않는다.
import { newRequestId } from '../../api/client';
import type { PersonalRoute, Trip } from '../../api/types';
import { MSG } from '../../messages';

export const routeLabel = (r: Pick<PersonalRoute, 'from' | 'to'>) => `${r.from} → ${r.to}`;

/** 구간 거리 운행인가(내 기록에서 누적 주행거리 칸·사진 대신 V2S-14 한 줄) */
export const isRouteDistance = (t: Pick<Trip, 'route' | 'startOdoSource'>) => !!t.route || t.startOdoSource === 'route';

/** 내 기록 목록·상세의 한 줄 조각(DotList): ["구간 거리", "편도 93km 왕복"]. route 칸이 없으면 빈 배열 */
export const routeDistanceLine = (t: Pick<Trip, 'route'>): string[] => (t.route ? MSG.V2S_14(t.route.oneWayKm, t.route.roundTrip).split(' · ') : []);

/**
 * 고른 구간 아래 도로 거리 한 줄(FR-134). 서버가 준 값만 쓴다.
 * farFromRoad일 때만 V2-11(확인 요청, 저장은 됨). 도로 거리를 못 구했다는 안내(V2-12)는 할 일이 없어 그리지 않는다(U-24).
 * 실서버는 좌표를 보낼 때만 도로 거리를 찾는데 이 화면은 좌표를 보내지 않으므로, 실서버에서는 이 줄이 나오지 않는다(09-api 16절).
 */
export function roadLine(r: PersonalRoute): { cls: 'field-warn'; text: string } | null {
  if (r.roadChecked && r.roadKm != null && r.farFromRoad) return { cls: 'field-warn', text: MSG.V2_11(Math.round(r.roadKm), r.oneWayKm) };
  return null;
}

/** 날마다 요청 ID 하나. 실패한 날을 다시 보낼 때는 같은 ID(서버가 첫 응답을 돌려줌) */
export class DayRequestIds {
  private ids = new Map<string, string>();
  get(day: string): string {
    let id = this.ids.get(day);
    if (!id) {
      id = newRequestId();
      this.ids.set(day, id);
    }
    return id;
  }
  /** 보낼 내용이 바뀌면 모두 새로 */
  reset() {
    this.ids.clear();
  }
  done(day: string) {
    this.ids.delete(day);
  }
}
