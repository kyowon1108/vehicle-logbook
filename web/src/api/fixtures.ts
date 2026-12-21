// 가짜 데이터 모드(USE_FIXTURES)의 저장소. 실제 사람·차량이 아니다.
// 기준 데이터는 저장소 루트 fixtures/*.json(서버와 같은 것)을 fixtureData.ts로 옮긴 사본이다.
// 서버가 채우는 필드(plateNo, model, category, status, lastDestination …)는 여기서 같은 규칙으로 채운다.
// 바뀐 내용은 localStorage에 남겨 새로고침·다른 탭(관리자 창)에서도 보이게 한다.
// 처음 상태로 되돌리기: 주소 뒤에 ?fixtures=reset
import type {
  AdminSettings,
  Employee,
  ExpenseCategory,
  Fuel,
  LedgerGapAck,
  OdoAi,
  OdoExtract,
  PhotoSide,
  ProjectOption,
  ReadStatus,
  RecordRequest,
  Reservation,
  Trip,
  Vehicle,
} from './types';
import { employeesJson, projectsJson, reservationsJson, tripsJson, vehiclesJson } from './fixtureData';
import { km, toKstIso } from '../format';
import { tripStatus } from './tripStatus';
import { loadWorksite } from './worksiteSeed';
import { applyRules, isCancelled, isOpen, kstDay, openTripInfo, openTripOf, previousTrip, SETTINGS_DEFAULTS, sumFuel, t2ms, usualOrigin, viewTrip, type RuleWorld } from './rules';

export { tripStatus };

// v10: 관리자·직원 목업과 같은 가상 데이터(worksiteSeed.ts). 예전 저장분은 버리고 새로 만든다.
const KEY = 'break.fixtures.v10';

export interface FixturePhoto {
  id: string;
  url: string | null;
  hash: string;
  takenAt: string | null;
  odoAi: OdoAi;
  // ── v2: 기다리지 않는 판독(NFR-407). 예전 사진은 칸이 없고 다 읽은 것으로 본다
  vehicleId?: string;
  side?: PhotoSide | 'receipt';
  readStatus?: ReadStatus;
  /** pending이 끝나는 시각(ms). null이면 저절로 끝나지 않는다(가짜 데이터의 "읽는 중" 고정) */
  readyAt?: number | null;
  /** 끝났을 때 붙일 결과(올릴 때 ?mock= 값으로 정한다) */
  final?: { status: 'done' | 'failed' | 'skipped'; odoAi: OdoAi | null; retakeReason: string; error: { code: string; message: string } | null } | null;
  retakeReason?: string;
  readError?: { code: string; message: string } | null;
  /** 올린 시각(ms). 판독 시간(latency) 계산용 */
  createdAt?: number;
}

export interface FixtureDb {
  employees: Employee[];
  vehicles: Vehicle[];
  trips: Trip[];
  reservations: Reservation[];
  projects: ProjectOption[];
  adminSettings: AdminSettings;
  photos: FixturePhoto[];
  /** requestId → 결과 id. 두 번 눌러도 한 번만 저장(ui-conventions 14장) */
  requests: Record<string, string>;
  /** v2: 정리 저장처럼 결과 id 하나로 되돌릴 수 없는 요청의 첫 응답(같은 요청 ID면 그대로 돌려줌) */
  replies?: Record<string, unknown>;
  /** 담당자가 남긴 기록 요청(사람별 묶음) */
  recordRequests?: RecordRequest[];
  recordRequestSeq?: number;
  /** 기록 없는 구간 넘기기 (key = `${vehicleId}:${afterTripId}:${beforeTripId}`) */
  ledgerGapAcks?: Record<string, LedgerGapAck>;
}

/**
 * 웹 가짜 데이터에만 더하는 지난달(2026-11) 확인 완료 운행.
 * - 평소 거리("평택 사업장 평소 약 46km", 17-final-scope.md 3.3) 표본 3건 이상을 채우고, 월 이동기(< 지난달 >)에서도 기록이 보이게 한다.
 * - T01(V01, 출발 25,000km) 바로 앞 누적거리로 이어져 12월 건수·직전 도착값에 영향을 주지 않는다.
 */
const DEMO_EXTRA_TRIPS: Partial<Trip>[] = [
  {
    id: 'T21',
    vehicleId: 'V01',
    kind: 'corporate',
    employeeId: 'E01',
    employeeName: '한서진',
    department: '영업1팀',
    projectCode: 'P02',
    origin: '용인 본사',
    destination: '평택 사업장',
    startedAt: '2026-11-12T09:00:00+09:00',
    endedAt: '2026-11-12T11:00:00+09:00',
    startOdo: 24862,
    endOdo: 24908,
    distanceKm: 46,
    startOdoSource: 'carried',
    endOdoSource: 'photo',
    startPhotoHash: 'seed-T21-start',
    endPhotoHash: 'seed-T21-end',
    odoAi: { start: null, end: { value: 24908, confidence: 'high', displayRead: 'ODO', rawText: 'ODO 24908 km' } },
    reviewStatus: 'confirmed',
    confirmedBy: 'E06',
    confirmedAt: '2026-11-13T09:30:00+09:00',
    organizedAt: '2026-11-12T11:00:00+09:00',
  },
  {
    id: 'T22',
    vehicleId: 'V01',
    kind: 'corporate',
    employeeId: 'E02',
    employeeName: '김지호',
    department: '영업2팀',
    projectCode: 'P02',
    origin: '용인 본사',
    destination: '평택 사업장',
    startedAt: '2026-11-19T13:30:00+09:00',
    endedAt: '2026-11-19T15:20:00+09:00',
    startOdo: 24908,
    endOdo: 24954,
    distanceKm: 46,
    startOdoSource: 'carried',
    endOdoSource: 'photo',
    startPhotoHash: 'seed-T22-start',
    endPhotoHash: 'seed-T22-end',
    odoAi: { start: null, end: { value: 24954, confidence: 'high', displayRead: 'ODO', rawText: 'ODO 24954 km' } },
    reviewStatus: 'confirmed',
    confirmedBy: 'E06',
    confirmedAt: '2026-11-20T09:10:00+09:00',
    organizedAt: '2026-11-19T15:20:00+09:00',
  },
  {
    id: 'T23',
    vehicleId: 'V01',
    kind: 'corporate',
    employeeId: 'E03',
    employeeName: '이수아',
    department: '기술지원팀',
    projectCode: 'P02',
    origin: '용인 본사',
    destination: '평택 사업장',
    startedAt: '2026-11-26T10:00:00+09:00',
    endedAt: '2026-11-26T11:50:00+09:00',
    startOdo: 24954,
    endOdo: 25000,
    distanceKm: 46,
    startOdoSource: 'carried',
    endOdoSource: 'photo',
    startPhotoHash: 'seed-T23-start',
    endPhotoHash: 'seed-T23-end',
    odoAi: { start: null, end: { value: 25000, confidence: 'high', displayRead: 'ODO', rawText: 'ODO 25000 km' } },
    reviewStatus: 'confirmed',
    confirmedBy: 'E06',
    confirmedAt: '2026-11-27T09:00:00+09:00',
    organizedAt: '2026-11-26T11:50:00+09:00',
  },
];

/**
 * 조직도 흉내(가짜 이름만). 실제 ERP 조직도·직원 이름은 저장소에 넣지 않는다(erp-api.md 머리말).
 * 부서별 묶음·검색을 가짜 데이터에서도 볼 수 있게 기준 픽스처 6명에 몇 명을 더했다.
 */
const DEPT_PATH: Record<string, string> = {
  영업1팀: '영업본부 › 영업1팀',
  영업2팀: '영업본부 › 영업2팀',
  기술지원팀: '기술본부 › 기술지원팀',
  품질팀: '기술본부 › 품질팀',
  연구개발팀: '연구소 › 연구개발팀',
  'P&C팀': '경영지원본부 › P&C팀',
};
const EXTRA_EMPLOYEES: Employee[] = [
  { id: 'E07', name: '오지훈', department: '영업1팀' },
  { id: 'E08', name: '윤채원', department: '영업2팀' },
  { id: 'E09', name: '강민서', department: '기술지원팀' },
  { id: 'E10', name: '임도현', department: '품질팀' },
  { id: 'E11', name: '서예린', department: '연구개발팀' },
  { id: 'E12', name: '조현우', department: 'P&C팀' },
];

/** 가짜 프로젝트. 기준 픽스처 P01~P04에 기간을 붙이고, 검색이 보이도록 몇 건 더했다(가짜 번호·이름) */
const PROJECT_EXTRA: Record<string, Partial<ProjectOption>> = {
  P01: { startDate: '2026-09-01', endDate: '2027-03-31', complete: false },
  P02: { startDate: '2026-11-01', endDate: '2027-01-31', complete: false },
  P03: { startDate: '2026-06-01', endDate: '2026-11-30', complete: true },
  P04: { startDate: '2026-01-01', endDate: '2026-12-31', complete: false },
};
const EXTRA_PROJECTS: ProjectOption[] = [
  { code: 'PJ2611-031', name: '오창 2라인 검사 장비 증설', startDate: '2026-11-10', endDate: '2027-02-28', complete: false },
  { code: 'PJ2610-017', name: '평택 사업장 설비 점검', startDate: '2026-10-01', endDate: '2026-12-31', complete: false },
  { code: 'PJ2608-002', name: '판교 연구소 시험 지원', startDate: '2026-08-01', endDate: '2026-10-31', complete: true },
  { code: 'PJ2612-005', name: '수원 센터 고객 교육', startDate: '2026-12-01', endDate: '2027-01-15', complete: false },
  { code: 'PJ2605-011', name: '오창 검사라인 1차 구축', startDate: '2026-05-01', endDate: '2026-08-31', complete: true },
];

/** 비용 계정(개인차 경비). 형식만 ERP와 같게 만든 가짜 값 */
export const EXPENSE_CATEGORIES: ExpenseCategory[] = ['(제)', '(판)', '(경)'].map((prefix) => ({
  account: `${prefix}여비교통비`,
  subAccounts: ['유류비', '주차비', '기타'],
}));

function emptyTrip(): Trip {
  return {
    id: '', vehicleId: '', kind: 'corporate', plateNo: '', model: '',
    employeeId: '', employeeName: '', department: '', projectCode: '',
    origin: '', destination: '', originLat: null, originLng: null, destinationLat: null, destinationLng: null,
    startedAt: '', endedAt: null, startPhotoUrl: null, endPhotoUrl: null,
    startPhotoHash: null, endPhotoHash: null, startPhotoTakenAt: null, endPhotoTakenAt: null,
    startOdo: null, endOdo: null, distanceKm: null, odoAi: { start: null, end: null },
    userEdited: false, manualReason: '', usage: 'general', fuel: null,
    waypoint: '', docNo: '', accountTitle: '', tripType: '', clientName: '',
    tollCost: 0, parkingCost: 0, dailyAllowance: 0, holidayPay: 0, etcCost: 0,
    checks: [], level: 'ok', reviewStatus: 'unconfirmed', confirmedBy: null, confirmedAt: null,
    reservationId: null, routeKm: null,
  };
}

/**
 * 가짜 데이터의 처음 상태.
 * - 'worksite'(기본): 관리자·직원 목업(mockups/work-site*)과 같은 상황. fixtures/worksite.json을 오늘에 맞춰 민다.
 * - 'legacy': 예전 기준 픽스처(fixtures/*.json) + v2 흐름 상황(seedV2). flow.check.ts의 흐름 점검이 이 상태를 쓴다.
 */
let seedKind: 'worksite' | 'legacy' = 'worksite';
export function useSeed(kind: 'worksite' | 'legacy') {
  seedKind = kind;
}
export function fixtureSeedKind(): 'worksite' | 'legacy' {
  return seedKind;
}

function seed(): FixtureDb {
  return seedKind === 'legacy' ? seedLegacy() : seedWorksite(Date.now());
}

function seedWorksite(now: number): FixtureDb {
  const w = loadWorksite(now);
  const base: Employee[] = w.employees.map(({ id, name, department }) => ({ id, name, department }));
  const ids = new Set(base.map((e) => e.id));
  // 관리자(P&C팀)는 목업처럼 박민재·윤가람 두 명만 둔다
  const extra = EXTRA_EMPLOYEES.filter((e) => !ids.has(e.id) && e.department !== 'P&C팀');
  const employees = [...base, ...extra].map((e) => ({ ...e, departmentPath: DEPT_PATH[e.department] ?? e.department }));
  const vehicles = w.vehicles.map((v) => ({ ...v })) as Vehicle[];
  const trips: Trip[] = w.trips.map((t) => {
    const b = { ...emptyTrip(), ...t } as Trip;
    b.odoAi = { start: withDemoBox(b.odoAi?.start ?? null, b.startPhotoUrl), end: withDemoBox(b.odoAi?.end ?? null, b.endPhotoUrl) };
    return b;
  });
  const db: FixtureDb = {
    employees,
    vehicles,
    trips,
    reservations: w.reservations,
    projects: [...w.projects.map((p) => ({ ...p, ...PROJECT_EXTRA[p.code] })), ...EXTRA_PROJECTS],
    adminSettings: { ...SETTINGS_DEFAULTS },
    photos: [],
    requests: {},
    recordRequests: w.recordRequests,
    recordRequestSeq: w.recordRequests.length,
    ledgerGapAcks: {},
  };
  // 판정은 서버 규칙(rules.ts)으로. 앞뒤 운행에 따라 바뀌니 두 번 돈다(서버 seed_worksite.go와 같음)
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < db.trips.length; i += 1) {
      const world: RuleWorld = { trips: db.trips, reservations: db.reservations, settings: db.adminSettings, now, vehicles: db.vehicles, employees: db.employees };
      db.trips[i] = applyRules(db.trips[i], world);
    }
  }
  refreshVehicles(db);
  return db;
}

function seedLegacy(): FixtureDb {
  const employees = [...(employeesJson as Employee[]), ...EXTRA_EMPLOYEES].map((e) => ({ ...e, departmentPath: DEPT_PATH[e.department] ?? e.department }));
  const vehicles: Vehicle[] = (vehiclesJson as Partial<Vehicle>[]).map((v) => ({
    category: '승용',
    status: 'available',
    lastDestination: null,
    ownerEmployeeId: null,
    deletedAt: null,
    lastOdo: null,
    ...v,
  })) as Vehicle[];
  const rawTrips = [...(tripsJson as unknown as Partial<Trip>[]), ...DEMO_EXTRA_TRIPS];
  const reservations: Reservation[] = (reservationsJson as Partial<Reservation>[]).map((r) => {
    const v = vehicles.find((x) => x.id === r.vehicleId);
    const e = employees.find((x) => x.id === r.employeeId);
    return {
      plateNo: v?.plateNo ?? '',
      model: v?.model ?? '',
      department: e?.department ?? '',
      usage: 'general',
      projectCode: '',
      cancelReason: null,
      tripId: null,
      updatedAt: r.startAt ?? '',
      ...r,
    } as Reservation;
  });
  const trips: Trip[] = rawTrips.map((t) => {
    const v = vehicles.find((x) => x.id === t.vehicleId);
    const rsv = reservations.find((r) => r.tripId === t.id);
    const base = { ...emptyTrip(), plateNo: v?.plateNo ?? '', model: v?.model ?? '', reservationId: rsv?.id ?? null, ...t } as Trip;
    base.odoAi = {
      start: withDemoBox(base.odoAi?.start ?? null, base.startPhotoUrl),
      end: withDemoBox(base.odoAi?.end ?? null, base.endPhotoUrl),
    };
    return { ...base, status: base.status ?? (base.endedAt ? 'completed' : 'in_use') };
  });
  const db: FixtureDb = {
    employees,
    vehicles,
    trips,
    reservations,
    projects: [...projectsJson.map((p) => ({ ...p, ...PROJECT_EXTRA[p.code] })), ...EXTRA_PROJECTS],
    adminSettings: { ...SETTINGS_DEFAULTS },
    photos: [],
    requests: {},
  };
  // 기준 픽스처에 없는 추가 운행만 규칙으로 판정한다(나머지는 픽스처의 checks를 그대로 둔다).
  for (const extra of DEMO_EXTRA_TRIPS) {
    const idx = db.trips.findIndex((t) => t.id === extra.id);
    if (idx !== -1) db.trips[idx] = judge(db.trips[idx], db);
  }
  seedV2(db, Date.now());
  refreshVehicles(db);
  return db;
}

// ───────────────────────── v2 가짜 상태(docs/plan/09-api.md 맨 아래 "화면 개발용 가짜 응답") ─────────────────────────

/** v2 화면에서 "나"로 쓰는 가짜 사용자(서버 데모 데이터 scenarios.go와 같음). 정리할 기록·보완할 기록이 이 사람 것이다 */
export const V2_DEMO_EMPLOYEE_ID = 'E01';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** 기준 픽스처와 같은 꼴의 가짜 계기판 그림(480×240, 가운데 54px 숫자). 글자는 ASCII만 */
function demoOdoSvg(text: string, label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240"><rect width="480" height="240" rx="16" fill="#142033"/><g font-family="sans-serif" text-anchor="middle"><text x="240" y="54" font-size="17" fill="#9cc6ea">ODO</text><text x="240" y="142" font-size="54" fill="#fff">${text}</text><text x="240" y="202" font-size="16" fill="#b1c1d1">${label}</text></g></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

const readAi = (value: number): OdoAi => ({ value, confidence: 'high', displayRead: 'ODO', rawText: `ODO ${value} km` });

/** 서버 데모 차(server/internal/api/scenarios.go)와 같은 차 + 가짜 데이터에만 있는 차 */
const V2_VEHICLES: Vehicle[] = [
  { id: 'V07', plateNo: '07허1207', model: '아반떼', kind: 'corporate', category: '승용', status: 'available', ownerEmployeeId: null, lastOdo: 31200, lastDestination: null, deletedAt: null },
  { id: 'V08', plateNo: '08허1208', model: '쏘나타', kind: 'corporate', category: '승용', status: 'available', ownerEmployeeId: null, lastOdo: 52310, lastDestination: null, deletedAt: null },
  { id: 'V09', plateNo: '09허1209', model: '카니발', kind: 'corporate', category: '승합', status: 'available', ownerEmployeeId: null, lastOdo: 18040, lastDestination: null, deletedAt: null },
  { id: 'V10', plateNo: '10허1210', model: '스타리아', kind: 'corporate', category: '승합', status: 'available', ownerEmployeeId: null, lastOdo: 67500, lastDestination: null, deletedAt: null },
  // 가짜 데이터에만
  { id: 'V11', plateNo: '11허1211', model: '그랜저', kind: 'corporate', category: '승용', status: 'available', ownerEmployeeId: null, lastOdo: 30420, lastDestination: null, deletedAt: null },
  { id: 'V12', plateNo: '12허1212', model: '투싼', kind: 'corporate', category: 'SUV', status: 'available', ownerEmployeeId: null, lastOdo: 12480, lastDestination: null, deletedAt: null },
  { id: 'V13', plateNo: '13허1213', model: '레이', kind: 'corporate', category: '경차', status: 'available', ownerEmployeeId: null, lastOdo: 5020, lastDestination: null, deletedAt: null },
  { id: 'V14', plateNo: '14허1214', model: 'K8', kind: 'corporate', category: '승용', status: 'available', ownerEmployeeId: null, lastOdo: null, lastDestination: null, deletedAt: null },
];

/**
 * v2 흐름을 눌러 볼 수 있는 상태. 시각은 처음 만들 때의 지금 기준이다(시간이 지나면 조건이 바뀔 수 있으니
 * ?fixtures=reset 으로 다시 만든다). V07~V10은 서버 데모 데이터(scenarios.go)와 같은 상태다.
 *
 * 차 고르기(나 = E01 기준)
 * - V11 그랜저: 2시간 전 도착 → 사진 없이 출발(이어받기)
 * - V14 K8: 운행 기록·등록 주행거리 없음 → no_history
 * - V09 카니발: 다른 사람이 출장 중(돌아오는 날 내일) → prev_open + 확인 창 V2-29
 * - V10 스타리아, V03 아이오닉 5: 돌아오는 날이 지난 열린 운행 → prev_open + 경고 띠 V2-02
 * - V12 투싼: 앞 운행(내 것)의 도착 사진을 읽는 중 / V13 레이: 도착 판독 실패 → prev_end_missing
 * - V07 아반떼, V08 쏘나타, V04 쏘나타: 직전 도착 뒤 12시간 / V01 K5: 12시간 + 기록 없는 다른 사람 예약
 * 나(E01)의 기록
 * - 정리할 기록: T31(V07 도착지 빔), T37(정리 기한 지남), T38(예약 목적지 미리 채움), T40(읽는 중), T41(판독 실패)
 * - 보완할 기록: T32(V08, 다음 사용자 출발값으로 닫힘)
 * - 며칠짜리 운행: T36(들른 곳 3, 주유 2, 돌아오는 날 바꾼 기록)
 */
function seedV2(db: FixtureDb, now: number) {
  const dayAt = (offset: number, hhmm: string) => `${kstDay(now + offset * DAY)}T${hhmm}:00+09:00`;
  const dayOf = (iso: string) => kstDay(t2ms(iso));

  db.vehicles.push(...V2_VEHICLES.map((v) => ({ ...v })));
  const emp = (id: string) => db.employees.find((e) => e.id === id)!;
  const veh = (id: string) => db.vehicles.find((v) => v.id === id)!;
  const photoUrl = (text: string, id: string, side: string) => demoOdoSvg(text, `DEMO / ${id} / ${side}`);

  type Side = { odo?: number | null; photo?: 'read' | 'pending' | 'failed' | null; reading?: Trip['startReading'] };
  const make = (
    id: string,
    vehicleId: string,
    employeeId: string,
    startedAt: string,
    endedAt: string | null,
    start: Side & { source: Trip['startOdoSource']; conditions?: Trip['startPhotoConditions'] },
    end: Side & { source?: Trip['endOdoSource'] },
    extra: Partial<Trip> = {},
  ): Trip => {
    const v = veh(vehicleId);
    const e = emp(employeeId);
    const t: Trip = {
      ...emptyTrip(),
      id,
      status: endedAt ? 'completed' : 'in_use',
      vehicleId,
      kind: v.kind,
      plateNo: v.plateNo,
      model: v.model,
      employeeId,
      employeeName: e.name,
      department: e.department,
      origin: '본사',
      startedAt,
      endedAt,
      startOdo: start.odo ?? null,
      endOdo: end.odo ?? null,
      startPhotoUrl: start.photo ? photoUrl(start.photo === 'read' && start.odo != null ? `${km(start.odo)} km` : '-- km', id, 'START') : null,
      endPhotoUrl: end.photo ? photoUrl(end.photo === 'read' && end.odo != null ? `${km(end.odo)} km` : '-- km', id, 'END') : null,
      startPhotoHash: start.photo ? `seed-${id}-start` : null,
      endPhotoHash: end.photo ? `seed-${id}-end` : null,
      odoAi: {
        start: start.photo === 'read' && start.odo != null ? readAi(start.odo) : null,
        end: end.photo === 'read' && end.odo != null ? readAi(end.odo) : null,
      },
      startOdoSource: start.source,
      endOdoSource: endedAt ? end.source ?? (end.photo ? 'photo' : 'manual') : '',
      startReading: start.photo ? start.reading ?? 'done' : '',
      endReading: end.photo ? end.reading ?? 'done' : '',
      startPhotoPolicy: 'conditional',
      startPhotoConditions: start.conditions ?? [],
      conditionalHours: 12,
      stops: [],
      fuels: [],
      returnDate: dayOf(startedAt),
      returnDateHistory: [],
      edits: [],
      closedBy: null,
      closeBlock: null,
      objection: null,
      supplementedAt: null,
      organizedAt: null,
      ...extra,
    };
    t.odoAi = { start: withDemoBox(t.odoAi.start, t.startPhotoUrl), end: withDemoBox(t.odoAi.end, t.endPhotoUrl) };
    if (t.endedAt && t.startOdo != null && t.endOdo != null && t.destination.trim()) t.organizedAt = t.endedAt;
    return t;
  };

  const fuel = (liters: number, amount: number): Fuel => ({ liters, amount, card: 'corporate', receiptUrl: null, receiptPhotoId: null });
  const multiStops = ['평택 사업장', '오창 공장', '수원 센터'];
  const multiFuels = [fuel(42.3, 70500), fuel(38, 63200)];
  const t33Start = dayAt(-2, '09:00');
  const todayYmd = kstDay(now);
  const todayStart = Date.parse(`${todayYmd}T00:00:00+09:00`);
  const todayEnd = todayStart + DAY;

  // 오늘 반납 운행 시각 도우미: 새벽에 점검을 돌려도 항상 오늘(00:00 이후)에 도착했고 지금(now)보다 과거이게 맞춘다.
  const todayReturnedWindow = (naturalStartHhmm: string, naturalEndHhmm: string, fallbackAgoMin: number, durationMin: number) => {
    const natEnd = Date.parse(`${todayYmd}T${naturalEndHhmm}:00+09:00`);
    const natStart = Date.parse(`${todayYmd}T${naturalStartHhmm}:00+09:00`);
    if (now >= natEnd + 5 * 60_000) {
      return { start: toKstIso(new Date(natStart)), end: toKstIso(new Date(natEnd)) };
    }
    const elapsedToday = Math.max(2 * 60_000, now - todayStart);
    const endMs = Math.min(now - 30_000, Math.max(todayStart + 60_000, now - Math.min(fallbackAgoMin * 60_000, Math.floor(elapsedToday * 0.4))));
    const startMs = endMs - durationMin * 60_000;
    return { start: toKstIso(new Date(startMs)), end: toKstIso(new Date(endMs)) };
  };

  // 오늘 예정 예약 시각 도우미: 어느 시각에 열어도 오늘 안의 미래 예약(scheduled)으로 보이게 맞춘다.
  const todayScheduledWindow = (naturalStartHhmm: string, naturalEndHhmm: string, fallbackAheadMin: number, durationMin: number) => {
    const natStart = Date.parse(`${todayYmd}T${naturalStartHhmm}:00+09:00`);
    const natEnd = Date.parse(`${todayYmd}T${naturalEndHhmm}:00+09:00`);
    if (natStart > now + 5 * 60_000) {
      return { start: toKstIso(new Date(natStart)), end: toKstIso(new Date(natEnd)) };
    }
    const latestStart = todayEnd - 15 * 60_000;
    const startMs = Math.min(latestStart, now + fallbackAheadMin * 60_000);
    const endMs = Math.min(todayEnd - 60_000, startMs + durationMin * 60_000);
    return { start: toKstIso(new Date(startMs)), end: toKstIso(new Date(Math.max(startMs + 5 * 60_000, endMs))) };
  };

  const retV11 = todayReturnedWindow('07:40', '08:50', 120, 60);
  const retV08 = todayReturnedWindow('08:10', '09:25', 50, 65);
  const retV02Untidy = todayReturnedWindow('08:30', '09:50', 25, 55);

  // V04의 기존 운행(T09, T10)을 확인 완료로 맞춰 V04를 이번 달 마감된 차(closed)로 둔다.
  for (const id of ['T09', 'T10']) {
    const found = db.trips.find((x) => x.id === id);
    if (found) {
      found.checks = [];
      found.level = 'ok';
      found.reviewStatus = 'confirmed';
      found.confirmedBy = 'E06';
      found.confirmedAt = '2026-12-18T17:30:00+09:00';
    }
  }

  const trips: Trip[] = [
    // ── 서버 데모와 같은 상태(17-final-scope.md 시연 상황) ──
    // V07: 앞 운행(T32)을 다음 출발 사진(T33)이 닫아 보완 필요 → 어제 도착지 빈 운행(T31)
    make('T32', 'V07', 'E01', dayAt(-3, '08:30'), t33Start, { odo: 31090, source: 'carried' }, { odo: 31168, source: 'next_start' }, {
      closedBy: { employeeId: 'E03', employeeName: emp('E03').name, at: t33Start, tripId: 'T33' },
    }),
    make('T33', 'V07', 'E03', t33Start, dayAt(-2, '10:30'), { odo: 31168, photo: 'read', source: 'photo', conditions: ['prev_open'] }, { odo: 31200, source: 'manual' }, { destination: '협력사 공장' }),
    make('T31', 'V07', 'E01', dayAt(-1, '09:10'), dayAt(-1, '11:40'), { odo: 31200, source: 'carried' }, { odo: 31262, source: 'manual' }),

    // V08: 모든 운행 확인 완료 + 기록 없는 구간 없음 → 확인 끝 차 + 오늘 반납 #1
    make('T43', 'V08', 'E02', dayAt(-2, '10:00'), dayAt(-2, '11:30'), { odo: 52310, photo: 'read', source: 'photo' }, { odo: 52365, photo: 'read' }, {
      destination: '판교 연구소',
      reviewStatus: 'confirmed',
      confirmedBy: 'E06',
      confirmedAt: dayAt(-2, '14:00'),
    }),
    make('T44', 'V08', 'E02', retV08.start, retV08.end, { odo: 52365, photo: 'read', source: 'photo' }, { odo: 52421, photo: 'read' }, {
      destination: '협력사 공장',
      reviewStatus: 'confirmed',
      confirmedBy: 'E06',
      confirmedAt: retV08.end,
    }),

    // V02: 오늘 반납 #2 (도착지 없음 → returned_untidy)
    make('T45', 'V02', 'E03', retV02Untidy.start, retV02Untidy.end, { odo: 40108, photo: 'read', source: 'photo' }, { odo: 40136, photo: 'read' }),

    // V09: 여러 날 출장 중(운행 중 1대)
    make('T34', 'V09', 'E03', dayAt(-1, '07:30'), null, { odo: 18040, source: 'carried' }, {}, {
      returnDate: dayOf(dayAt(1, '00:00')), stops: ['대전 지사'], waypoint: '대전 지사', fuels: [fuel(42.5, 72250)], fuel: sumFuel([fuel(42.5, 72250)]),
    }),
    // V10: 예약 없이 출발해 돌아오는 날이 지남(지연 2대 중 예약 없는 것 1)
    make('T35', 'V10', 'E04', dayAt(-2, '13:00'), null, { odo: 67500, source: 'carried' }, {}),

    // V11 그랜저: 며칠짜리(T36) → 정리 기한 지남(T37) → 예약 목적지 미리 채움(T38) → 오늘 반납 #3(T39, 31,250km)
    make('T36', 'V11', 'E01', dayAt(-8, '08:00'), dayAt(-6, '18:30'), { odo: 30420, source: 'carried' }, { odo: 31040, photo: 'read' }, {
      destination: '본사', stops: multiStops, waypoint: multiStops.join(', '), fuels: multiFuels, fuel: sumFuel(multiFuels),
      returnDate: dayOf(dayAt(-6, '00:00')),
      returnDateHistory: [{ from: dayOf(dayAt(-7, '00:00')), to: dayOf(dayAt(-6, '00:00')), at: dayAt(-7, '17:20'), employeeId: 'E01' }],
      reviewStatus: 'confirmed', confirmedBy: 'E06', confirmedAt: dayAt(-5, '10:00'), projectCode: 'P01',
    }),
    make('T37', 'V11', 'E01', dayAt(-4, '09:00'), dayAt(-4, '11:00'), { odo: 31040, photo: 'read', source: 'photo', conditions: ['hours_passed'] }, { odo: 31100, photo: 'read' }),
    make('T38', 'V11', 'E01', dayAt(-1, '13:00'), dayAt(-1, '15:30'), { odo: 31100, photo: 'read', source: 'photo', conditions: ['hours_passed'] }, { odo: 31210, photo: 'read' }, { reservationId: 'R11' }),
    make('T39', 'V11', 'E05', retV11.start, retV11.end, { odo: 31210, photo: 'read', source: 'photo', conditions: ['user_opened'] }, { odo: 31250, photo: 'read' }, { destination: '본사' }),

    // V12 투싼: 확인 완료 2건 → 마감된 차 #2(closed)
    make('T42', 'V12', 'E05', dayAt(-5, '09:00'), dayAt(-5, '10:40'), { odo: 12400, photo: 'read', source: 'photo' }, { odo: 12442, photo: 'read' }, {
      destination: '수원 센터',
      reviewStatus: 'confirmed',
      confirmedBy: 'E06',
      confirmedAt: dayAt(-5, '15:00'),
    }),
    make('T46', 'V12', 'E02', dayAt(-3, '13:30'), dayAt(-3, '15:10'), { odo: 12442, photo: 'read', source: 'photo' }, { odo: 12480, photo: 'read' }, {
      destination: '판교 연구소',
      reviewStatus: 'confirmed',
      confirmedBy: 'E06',
      confirmedAt: dayAt(-3, '17:00'),
    }),

    // V13 레이: 도착 사진 판독 중(T40) · 판독 실패(T41)
    make('T40', 'V13', 'E01', dayAt(-3, '14:00'), dayAt(-3, '15:00'), { odo: 5000, photo: 'read', source: 'photo', conditions: ['user_opened'] }, { odo: null, photo: 'pending', reading: 'pending' }, { destination: '평택 사업장' }),
    make('T41', 'V13', 'E01', dayAt(-2, '10:00'), dayAt(-2, '12:00'), { odo: 5020, photo: 'read', source: 'photo', conditions: ['user_opened'] }, { odo: null, photo: 'failed', reading: 'failed' }, { destination: '오창 공장' }),
  ];
  db.trips.unshift(...trips);

  // 오늘 예정 4건(R10 보정 + R12~R14 추가) + 어제 완료 예약(R11)
  const slot1 = todayScheduledWindow('10:30', '12:30', 30, 90);
  const slot2 = todayScheduledWindow('13:30', '16:00', 45, 90);
  const slot3 = todayScheduledWindow('14:00', '17:00', 60, 90);
  const slot4 = todayScheduledWindow('15:30', '18:00', 75, 90);

  const r10 = db.reservations.find((r) => r.id === 'R10');
  if (r10) {
    r10.startAt = slot1.start;
    r10.endAt = slot1.end;
  }
  db.reservations.push(
    {
      id: 'R11', vehicleId: 'V11', plateNo: '11허1211', model: '그랜저', employeeId: 'E01', employeeName: emp('E01').name, department: emp('E01').department,
      startAt: dayAt(-1, '13:00'), endAt: dayAt(-1, '16:00'), destination: '판교 연구소', usage: 'general', projectCode: '',
      status: 'returned', tripId: 'T38', cancelReason: null, updatedAt: dayAt(-1, '15:30'),
    },
    {
      id: 'R12', vehicleId: 'V01', plateNo: '12가3456', model: 'K5', employeeId: 'E02', employeeName: emp('E02').name, department: emp('E02').department,
      startAt: slot2.start, endAt: slot2.end, destination: '수원 센터', usage: 'general', projectCode: 'P02',
      status: 'active', tripId: null, cancelReason: null, updatedAt: dayAt(-1, '16:00'),
    },
    {
      id: 'R13', vehicleId: 'V03', plateNo: '56다7890', model: '아이오닉 5', employeeId: 'E01', employeeName: emp('E01').name, department: emp('E01').department,
      startAt: slot3.start, endAt: slot3.end, destination: '오창 공장', usage: 'general', projectCode: 'P01',
      status: 'active', tripId: null, cancelReason: null, updatedAt: dayAt(-1, '16:10'),
    },
    {
      id: 'R14', vehicleId: 'V07', plateNo: '07허1207', model: '아반떼', employeeId: 'E05', employeeName: emp('E05').name, department: emp('E05').department,
      startAt: slot4.start, endAt: slot4.end, destination: '판교 연구소', usage: 'general', projectCode: 'P03',
      status: 'active', tripId: null, cancelReason: null, updatedAt: dayAt(-1, '16:20'),
    },
  );

  db.ledgerGapAcks = {};

  // 판독 상태를 물을 수 있게 사진도 둔다(T40 도착: 읽는 중 고정, T41 도착: 실패)
  const empty: OdoAi = { value: null, confidence: 'low', displayRead: 'NONE', rawText: '' };
  db.photos.push(
    { id: 'PH-seed-T40-end', url: trips.find((t) => t.id === 'T40')!.endPhotoUrl, hash: 'seed-T40-end', takenAt: null, vehicleId: 'V13', side: 'end',
      odoAi: empty, readStatus: 'pending', readyAt: null, final: null, retakeReason: '', readError: null, createdAt: now - 5 * HOUR },
    { id: 'PH-seed-T41-end', url: trips.find((t) => t.id === 'T41')!.endPhotoUrl, hash: 'seed-T41-end', takenAt: null, vehicleId: 'V13', side: 'end',
      odoAi: empty, readStatus: 'failed', readyAt: null, final: null, retakeReason: AI_TIMEOUT_TEXT,
      readError: { code: 'AI_TIMEOUT', message: AI_TIMEOUT_TEXT }, createdAt: t2ms(dayAt(-2, '12:00')) },
  );

  // 판정은 서버 규칙(rules.ts)으로
  const world = (): RuleWorld => ({ trips: db.trips, reservations: db.reservations, settings: db.adminSettings, now, vehicles: db.vehicles, employees: db.employees });
  for (const t of trips) {
    const idx = db.trips.findIndex((x) => x.id === t.id);
    db.trips[idx] = applyRules(db.trips[idx], world());
  }
}

/** 서버 판독 실패 문구(photos.go) */
export const AI_FAILED_TEXT = '사진에서 숫자를 읽지 못했습니다. 숫자를 직접 입력해 주세요.';
export const AI_TIMEOUT_TEXT = '인식 시간이 초과되었습니다. 숫자를 직접 입력해 주세요.';

/**
 * 기준 픽스처의 계기판 사진(480×240 SVG, 가운데에 "25,000 km" 54px)에서 숫자가 있는 자리.
 * 서버 기준 데이터에는 box가 없어서 가짜 데이터 모드에서만 채운다(AI가 읽은 곳 표시 확인용).
 */
function withDemoBox(ai: OdoAi | null, url: string | null | undefined): OdoAi | null {
  if (!ai || ai.value == null || ai.box || !url?.startsWith('data:image/svg+xml')) return ai;
  const digits = km(ai.value);
  const commas = (digits.match(/,/g) ?? []).length;
  const digitW = (digits.length - commas) * 30 + commas * 15;
  const textW = digitW + 15 + 72; // 공백 + "km"
  const x0 = 240 - textW / 2;
  const box = [(x0 - 10) / 480, 98 / 240, (x0 + digitW + 8) / 480, 150 / 240].map((n) => Math.round(n * 1000) / 1000);
  return { ...ai, box: box as [number, number, number, number] };
}

let cache: FixtureDb | null = null;

/** 매번 localStorage에서 읽는다(다른 탭에서 바꾼 내용도 보이게). */
export function db(): FixtureDb {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('fixtures') === 'reset') {
    localStorage.removeItem(KEY);
    localStorage.removeItem('break.ops.maintenance.v2'); // 정비 기록·차량 정보(ops.ts)도 처음 상태로
    cache = null;
    const url = new URL(window.location.href);
    url.searchParams.delete('fixtures');
    window.history.replaceState(null, '', url.toString());
  }
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      cache = JSON.parse(raw) as FixtureDb;
      return cache;
    }
  } catch {
    // 손상된 값이면 처음 상태로
  }
  if (!cache) cache = seed();
  commit(cache);
  return cache;
}

export function commit(next: FixtureDb) {
  cache = next;
  refreshVehicles(next);
  // 사진은 최근 30장만 남긴다(운행에는 주소가 복사돼 있음).
  if (next.photos.length > 30) next.photos = next.photos.slice(-30);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // 용량 초과: 사진 주소를 버리고 다시 시도
    next.photos = [];
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* 메모리에만 둔다 */
    }
  }
}

/** 서버 vehicleView(09-api 3.2): status, lastOdo(가장 늦게 도착한 운행의 도착값), lastDestination, openTrip */
function refreshVehicles(d: FixtureDb) {
  const w = ruleWorld(d);
  for (const v of d.vehicles) {
    const mine = d.trips.filter((t) => t.vehicleId === v.id && !isCancelled(t));
    if (v.status !== 'maintenance') v.status = mine.some(isOpen) ? 'in_use' : 'available';
    let last: Trip | null = null;
    for (const t of mine) {
      if (isOpen(t) || t.endOdo == null || t.endedAt == null) continue;
      if (!last || t2ms(t.endedAt) > t2ms(last.endedAt)) last = t;
    }
    if (last) {
      v.lastOdo = last.endOdo;
      v.lastDestination = last.destination;
    }
    v.usualOrigin = usualOrigin(v.id, d.trips, d.vehicles) || null;
    const open = openTripOf(v.id, d.trips);
    v.openTrip = open ? openTripInfo(open, w) : null;
  }
}

/** 판정 규칙(rules.ts)에 넘길 세상. now는 지금 */
export function ruleWorld(d: FixtureDb, now = Date.now()): RuleWorld {
  return { trips: d.trips, reservations: d.reservations, settings: d.adminSettings, now, vehicles: d.vehicles, employees: d.employees };
}

/**
 * 서버 판정(rules.Apply) 흉내. 규칙은 rules.ts(서버 rules.go를 옮긴 것). 실서버 응답이 정답이다.
 * d.trips에 이 운행의 예전 판이 들어 있어도 된다(같은 id는 비교에서 빠진다).
 */
export function judge(trip: Trip, d: FixtureDb): Trip {
  return applyRules(trip, ruleWorld(d));
}

/** 13-display-rules.md 4.10: 판정 코드 → 표 칸 이유 낱말 */
export function reasonWordForCheck(
  code: string,
  reason: string,
  t: Trip,
  prev: Trip | null,
  now: number,
): string {
  switch (code) {
    case 'ODO_REVERSED':
    case 'ODO_BACKWARD':
    case 'ODO_ORDER':
      return '누적거리 역전';
    case 'ODO_GAP': {
      if (prev && prev.endOdo != null && t.startOdo != null && t.startOdo > prev.endOdo) {
        return `기록 없는 구간 ${km(t.startOdo - prev.endOdo)}km`;
      }
      const m = reason.match(/사이\s*([\d,]+)km/);
      return m ? `기록 없는 구간 ${m[1]}km` : '기록 없는 구간';
    }
    case 'TIME_OVERLAP':
    case 'TIME_REVERSED':
      return '시간 겹침';
    case 'DUPLICATE_PHOTO':
    case 'DUPLICATE_TRIP':
      return '중복 기록';
    case 'MANUAL_ODO':
    case 'START_PHOTO_MISSING':
      return '직접 입력';
    case 'AI_EDITED':
      return '값 수정';
    case 'LOW_CONFIDENCE':
      return '인식 불확실';
    case 'OPEN_TOO_LONG':
    case 'ODO_MISSING':
    case 'CLOSE_FAILED':
      return '도착 기록 없음';
    case 'ORGANIZE_OVERDUE': {
      const m = reason.match(/도착 후\s*(\d+)일/);
      if (m) return `정리 안 됨 ${m[1]}일`;
      const endMs = t2ms(t.endedAt);
      const days = Number.isNaN(endMs) ? 3 : Math.max(1, Math.floor((now - endMs) / DAY));
      return `정리 안 됨 ${days}일`;
    }
    case 'USUAL_FAR': {
      // 숫자 두 개로(17-final-scope 3.3): "평소 180km, 이번 414km"
      const dist = t.distanceKm ?? (t.endOdo != null && t.startOdo != null ? t.endOdo - t.startOdo : null);
      const m = reason.match(/약\s*([\d,]+)km/);
      const usual = t.usualDistanceKm != null ? km(t.usualDistanceKm) : m?.[1];
      if (!usual) return '평소 거리 초과';
      return dist != null ? `평소 ${usual}km, 이번 ${km(dist)}km` : `평소 ${usual}km`;
    }
    case 'LONG_TRIP': {
      const dist = t.distanceKm ?? (t.endOdo != null && t.startOdo != null ? t.endOdo - t.startOdo : null);
      const span = t.endedAt ? t2ms(t.endedAt) - t2ms(t.startedAt) : Number.NaN;
      if (dist != null && dist > 0 && span >= 0 && span < 60_000) return `0분에 ${km(dist)}km`;
      return dist != null ? `장거리 ${km(dist)}km` : '장거리';
    }
    case 'ZERO_DISTANCE':
      return '주행거리 0km';
    case 'CLOSED_BY_NEXT':
    case 'CLOSING_TRIP_CANCELLED':
    case 'END_DISPUTED':
      return '다음 값으로 마무리';
    case 'CLOSED_BY_ADMIN':
      return '대리 입력';
    case 'EXIF_MISMATCH':
    case 'EXIF_MISSING':
      return '촬영 시각 확인';
    case 'ROUTE_FAR':
      return '도로 거리 차이';
    default:
      return '';
  }
}

export function enrichTripView(t: Trip, nonCancelled: Trip[], now: number, withPrevEnd = false): Trip {
  const prev = previousTrip(t, nonCancelled);
  // 17-final-scope §3.1: info 등급은 정상으로 보며 확인 대기·관리자 사유 숫자에서 제외한다
  const reportable = t.checks.filter((c) => c.level !== 'info');
  const words: string[] = [];
  for (const c of reportable) {
    const w = reasonWordForCheck(c.code, c.reason, t, prev, now);
    if (w && !words.includes(w)) words.push(w);
  }
  const out: Trip = {
    ...t,
    reasonWord: words[0] ?? '',
    reasonMore: Math.max(0, reportable.length - 1),
  };
  if (withPrevEnd) {
    out.prevEnd =
      prev && prev.endOdo != null && prev.endedAt
        ? { odo: prev.endOdo, endedAt: prev.endedAt, employeeName: prev.employeeName }
        : null;
  }
  return out;
}

/** 읽을 때 붙는 값(OPEN_TOO_LONG·ORGANIZE_OVERDUE, 출처·정리 상태·보완 필요, reasonWord)을 채운 운행 목록. */
export function liveTrips(withPrevEnd = false): Trip[] {
  const d = db();
  if (settleReadings(d)) commit(d);
  const now = Date.now();
  const w = ruleWorld(d, now);
  const viewed = d.trips.map((t) => viewTrip(t, w));
  const nonCancelled = viewed.filter((t) => !isCancelled(t));
  return viewed.map((t) => enrichTripView(t, nonCancelled, now, withPrevEnd));
}

/** 판독 결과를 운행에 반영하는 쪽(fxv2.ts)이 등록한다. 바뀐 것이 있으면 true */
let settleHook: ((d: FixtureDb) => boolean) | null = null;
export function setSettleHook(fn: (d: FixtureDb) => boolean) {
  settleHook = fn;
}
export function settleReadings(d: FixtureDb): boolean {
  return settleHook ? settleHook(d) : false;
}

/** 주소의 ?mock= 값(없으면 ""). 갈래 목록은 docs/plan/09-api.md 맨 아래 "화면 개발용 가짜 응답" */
export function mockMode(): string {
  if (typeof window === 'undefined' || !window.location) return '';
  return new URLSearchParams(window.location.search).get('mock') ?? '';
}

/** 가짜 판독에 걸리는 시간(ms). slow 12초, late 20초, hang 60초(서버 판독 제한, 그때 실패) */
export function mockReadDelayMs(mode = mockMode()): number {
  if (mode === 'slow') return 12_000;
  if (mode === 'late') return 20_000;
  if (mode === 'hang') return 60_000;
  return 900;
}

/** 가짜 추출 결과. 주소에 ?mock=low | none | trip | range | fail 을 붙여 갈래를 확인한다. */
export function mockOdoAi(side: PhotoSide, base: number | null): { odoAi: OdoAi; retakeReason: string } {
  const mode = mockMode() || 'high';
  // 도착은 출발값 + 그럴듯한 거리(대본 "이번 +N km" 장면)
  const value = side === 'end' ? (base ?? 25000) + 87 : base ?? 25000;
  if (mode === 'fail') throw new Error('mock fail');
  if (mode === 'none') {
    return { odoAi: { value: null, rawText: '', displayRead: 'NONE', confidence: 'low' }, retakeReason: '숫자가 보이지 않습니다' };
  }
  if (mode === 'trip') {
    return { odoAi: { value: null, rawText: 'TRIP A 47.2 km', displayRead: 'TRIP', confidence: 'medium' }, retakeReason: '구간 거리 화면입니다' };
  }
  if (mode === 'range') {
    return { odoAi: { value: null, rawText: '주행가능 412 km', displayRead: 'RANGE', confidence: 'medium' }, retakeReason: '주행 가능 거리 화면입니다' };
  }
  const confidence = mode === 'low' ? 'low' : 'high';
  // 가짜 읽은 자리: 디지털 계기판 오른쪽 아래(프롬프트 규칙 6). 서버 mock과 같은 값
  return { odoAi: { value, rawText: `ODO ${value} km`, displayRead: 'ODO', confidence, box: [0.58, 0.72, 0.9, 0.82] }, retakeReason: '' };
}

export function newId(prefix: string) {
  return `${prefix}${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
}

export function photoExtract(p: FixturePhoto, duplicateTripId: string | null, retakeReason: string): OdoExtract {
  return { photoId: p.id, photoHash: p.hash, duplicateTripId, takenAt: p.takenAt, odoAi: p.odoAi, retakeReason };
}

export { emptyTrip };
