// 서버 API 호출. docs/archive/hackathon/planning/api-contract.md 3장을 따른다.
// 모든 함수는 가짜 데이터 구현(USE_FIXTURES)을 함께 가진다. 개발 서버는 서버 없이도 돈다.
import * as fx from './fixtures';
import { readExifTakenAt, sha256Hex } from './exif';
import { tripStatus } from './tripStatus';
export { tripStatus };
import { thumbDataUrl } from './resizePhoto';
import { ApiError, ReservationConflictError } from './errors';
import * as fxv2 from './flowFixtures';
import { settingsWithDefaults } from './rules';
import type {
  AdminSettings,
  AvailabilityResult,
  Employee,
  ErpStatus,
  ExpenseCategory,
  ExportQuery,
  OdoExtract,
  OpenTrip,
  StartCondition,
  PersonalVehicleInput,
  PhotoSide,
  PhotoUpload,
  ReceiptUpload,
  UploadSide,
  ProjectOption,
  Reservation,
  ReservationConflict,
  ReservationInput,
  ReservationListQuery,
  Trip,
  TripEndInput,
  TripListQuery,
  TripPatchInput,
  TripStartInput,
  Vehicle,
  VehicleInput,
} from './types';
import { MSG } from '../messages';
import { kstDate, ms, toKstIso } from '../format';

// 개발 서버에서는 가짜 데이터를 쓴다. 실제 API로 붙이려면 VITE_USE_FIXTURES=false.
export const USE_FIXTURES = import.meta.env.VITE_USE_FIXTURES
  ? import.meta.env.VITE_USE_FIXTURES === 'true'
  : import.meta.env.DEV;

const wait = (n: number) => new Promise((resolve) => setTimeout(resolve, n));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ───────────────────────── 오류 ─────────────────────────

// ApiError는 errors.ts에 있다(가짜 데이터 엔진 fxv2.ts도 쓰므로). 예전 import 경로를 그대로 둔다.
export { ApiError, ReservationConflictError, isApiError, isAborted } from './errors';

export type ErrorContext = 'save' | 'load' | 'excel' | 'photo';

/** code → ui-conventions 6장 문구 ID (api-contract 0장 표). INTERNAL 등은 context로 고른다. */
export const ERROR_MESSAGE_ID: Record<string, string> = {
  BAD_REQUEST: 'FLD-01',
  ODO_NOT_INCREASING: 'VAL-01',
  TIME_NOT_INCREASING: 'VAL-02',
  TIME_REVERSED: 'VAL-02',
  TIME_IN_FUTURE: 'TIME_IN_FUTURE',
  SAME_PHOTO: 'VAL-03',
  RESERVATION_END_BEFORE_START: 'FLD-04',
  RESERVATION_IN_PAST: 'FLD-05',
  NOT_OWNER: 'NOT_OWNER',
  NOT_FOUND: 'ERR-02',
  RESERVATION_CONFLICT: 'RSV-01',
  PLATE_EXISTS: 'FLD-06',
  PLATE_INVALID: 'PLATE_INVALID',
  VEHICLE_HAS_RESERVATIONS: 'VEHICLE_HAS_RESERVATIONS',
  VEHICLE_IN_USE: 'VEHICLE_IN_USE_SELF',
  PHOTO_TOO_LARGE: 'CAP-15',
  PHOTO_TYPE: 'CAP-15',
  AI_FAILED: 'CAP-15',
  AI_TIMEOUT: 'CAP-15',
  TRIP_NOT_COMPLETED: 'TRIP_NOT_COMPLETED',
  PERSONAL_NOT_OWNER: 'PERSONAL_NOT_OWNER',
};

const CONTEXT_ID: Record<ErrorContext, string> = { save: 'ERR-01', load: 'ERR-02', excel: 'ERR-03', photo: 'CAP-15' };

const FIELD_LABEL: Record<string, string> = {
  manualReason: '사진이 없는 이유를',
  origin: '출발지를',
  destination: '도착지를',
  startOdo: '출발 누적 주행거리를',
  endOdo: '도착 누적 주행거리를',
  vehicleId: '차량을',
  employeeId: '사용자를',
  startAt: '출발 일시를',
  endAt: '반납 일시를',
  reason: '취소 사유를',
  plateNo: '차량번호를',
  model: '차종을',
  photo: '사진을',
  // 서버 badField 이름 전부를 한글로(B-13). 영문 식별자를 화면에 띄우지 않는다
  startedAt: '출발 일시를',
  endedAt: '도착 일시를',
  status: '상태를',
  ids: '처리할 운행을',
  category: '차량 종류를',
  cost: '비용을',
  date: '날짜를',
  endPhotoId: '도착 사진을',
  startPhotoId: '출발 사진을',
  form: '입력 내용을',
  from: '시작 날짜를',
  to: '끝 날짜를',
  'fuel.amount': '주유 금액을',
  'fuel.card': '카드 구분을',
  'fuel.receiptPhotoId': '영수증 사진을',
  fuelRatePerKm: 'km당 유류비를',
  item: '항목을',
  kind: '차량 구분을',
  lastOdo: '누적 주행거리를',
  lat: '위치를',
  lng: '위치를',
  limit: '개수를',
  longTripKm: '장거리 기준을',
  odo: '누적 주행거리를',
  ownerEmployeeId: '차 주인을',
  ownership: '소유 구분을',
  photos: '사진을',
  q: '검색어를',
  reservationId: '예약을',
  side: '사진 구분을',
  usage: '운행 목적을',
  // v2(docs/plan/09-api.md). fuels[0].amount 같은 이름은 번호를 빼고 찾는다
  returnDate: '돌아오는 날을',
  stops: '들른 곳을',
  items: '정리할 기록을',
  objection: '실제와 다른 점을',
  'fuels.amount': '주유 금액을',
  'fuels.card': '카드 구분을',
  'fuels.receiptPhotoId': '영수증 사진을',
  startPhotoPolicy: '출발 사진 정책을',
  conditionalHours: '조건부 시간을',
  longTripDailyKm: '하루 장거리 기준을',
  organizeDays: '정리 기한을',
  wait: '입력 내용을',
  at: '출발 일시를',
  // 개인차량 구간 거리(09-api 16절). route.from 같은 이름도 그대로 찾는다
  oneWayKm: '편도 거리를',
  'route.from': '출발지를',
  'route.to': '도착지를',
  'route.oneWayKm': '편도 거리를',
  'route.routeId': '구간을',
  fromLat: '출발 위치를',
  fromLng: '출발 위치를',
  toLat: '도착 위치를',
  toLng: '도착 위치를',
  // 경비 칸(다녀온 기록·구간 거리 운행)
  tollCost: '통행료를',
  parkingCost: '주차비를',
  dailyAllowance: '일비를',
  holidayPay: '휴일 근무 수당을',
  etcCost: '기타 비용을',
  endPhotoMissingReason: '사진이 없는 이유를',
  // 관리자(엑셀 받기·차량별 기록 없는 구간 넘기기)
  confirmedOnly: '확인한 운행만 받기를',
  expected: '정답 값을',
  expectedDisplay: '정답 구분을',
  eval: '평가 포함 여부를',
  month: '대상 월을',
  afterTripId: '앞 운행을',
  beforeTripId: '다음 운행을',
};

/** 서버 field 이름의 화면 글자. fuels[0].amount → fuels.amount */
export function fieldLabel(field: string | null | undefined): string {
  if (!field) return '입력 내용을';
  return FIELD_LABEL[field] ?? FIELD_LABEL[field.replace(/\[\d+\]/g, '')] ?? '입력 내용을';
}

const hm = (iso: string | null | undefined) => {
  if (!iso) return '';
  const m = Date.parse(iso);
  if (Number.isNaN(m)) return '';
  const kst = new Date(m + 9 * 3600_000);
  return `${String(kst.getUTCHours()).padStart(2, '0')}:${String(kst.getUTCMinutes()).padStart(2, '0')}`;
};

/**
 * v2 서버의 상태 오류 코드(09-api)를 화면 문구로. 일반 실패 문구(ERR-01)로 떨어지지 않게 한다.
 * END_AFTER_NEXT_START는 다음 출발 시각을 모를 때의 문구(아는 화면은 v2ErrorMessage가 V2-61로 바꾼다).
 */
export function stateCodeMessage(code: string | null | undefined): string | null {
  switch (code) {
    case 'ROUTE_NO_ODO': return MSG.V2_62;
    case 'ROUTE_PERSONAL_ONLY': return MSG.V2_63;
    case 'TRIP_NOT_ENDED': return MSG.V2_64;
    case 'END_LOCKED': return MSG.V2_65;
    case 'NOT_CLOSED_BY_NEXT': return MSG.V2_66;
    case 'TRIP_NOT_OPEN': return MSG.V2_67;
    case 'END_AFTER_NEXT_START': return MSG.V2_68;
    default: return null;
  }
}

/** 빠진 칸이라고 말하는 서버 문구("…입력해 주세요", "… 필요", "…가 비어 있습니다") */
const MISSING_RE = /([을를] 입력해 주세요|필요(합니다)?|비어 있습니다)\.?$/;

/**
 * 400 BAD_REQUEST(칸 오류)를 화면 문장으로. 빠진 칸이면 FLD-01("…를 입력해 주세요").
 * 빠진 게 아니면: 서버 문구가 영문 식별자 없는 한 문장(…다/…요)이면 그대로, 아니면 FLD-08("…를 다시 확인해 주세요").
 */
export function badRequestText(field: string | null | undefined, message: string | null | undefined, fallback: string = MSG.ERR_01): string {
  const m = (message ?? '').trim();
  const sentence = m !== '' && !/[A-Za-z]/.test(m.replace(/\d\s*km/g, '')) && /[다요]\.?$/.test(m) && !MISSING_RE.test(m);
  if (sentence) return m.endsWith('.') ? m : `${m}.`;
  if (!field) return fallback;
  if (!m || MISSING_RE.test(m)) return MSG.FLD_01(fieldLabel(field));
  return MSG.FLD_08(fieldLabel(field));
}

export function messageIdFor(err: unknown, ctx: ErrorContext): string {
  if (err instanceof ApiError && ERROR_MESSAGE_ID[err.code]) {
    if (err.code === 'NOT_FOUND' && ctx === 'save') return 'ERR-01';
    return ERROR_MESSAGE_ID[err.code];
  }
  return CONTEXT_ID[ctx];
}

/** 오류를 화면 문장으로. 서버 message는 그대로 띄우지 않는다(칸 오류가 화면용 한 문장일 때만 badRequestText가 쓴다). */
export function errorMessage(err: unknown, ctx: ErrorContext, extra: { startOdo?: number; endOdo?: number } = {}): string {
  const id = messageIdFor(err, ctx);
  const e = err instanceof ApiError ? err : null;
  // 정비 중·운행 불가 차량 예약(서버 409). 서버 문구가 이유를 말한다
  if (e?.code === 'VEHICLE_UNAVAILABLE') return e.message;
  const coded = stateCodeMessage(e?.code);
  if (coded) return coded;
  switch (id) {
    case 'FLD-01':
      return badRequestText(e?.field, e?.message, ctx === 'photo' ? MSG.CAP_15 : MSG.ERR_01);
    case 'VAL-01':
      return extra.endOdo != null && extra.startOdo != null ? MSG.VAL_01(extra.endOdo, extra.startOdo) : '도착 누적 주행거리가 출발보다 커야 합니다. 숫자를 다시 확인해 주세요.';
    case 'VAL-02': return MSG.VAL_02;
    case 'VAL-03': return MSG.VAL_03;
    case 'FLD-04': return MSG.FLD_04;
    case 'FLD-05': return MSG.FLD_05;
    case 'FLD-06': return MSG.FLD_06;
    case 'PLATE_INVALID': return MSG.PLATE_INVALID;
    case 'TIME_IN_FUTURE': return MSG.TIME_IN_FUTURE;
    case 'NOT_OWNER': return MSG.NOT_OWNER();
    case 'VEHICLE_HAS_RESERVATIONS': return MSG.VEHICLE_HAS_RESERVATIONS(e?.count ?? 0);
    case 'VEHICLE_IN_USE_SELF': return MSG.VEHICLE_IN_USE_SELF;
    case 'RSV-01': {
      const r = e?.conflict?.reservation;
      return r ? MSG.RSV_01(hm(r.startAt), hm(r.endAt), r.employeeName) : MSG.ERR_01;
    }
    case 'CAP-15': return MSG.CAP_15;
    case 'TRIP_NOT_COMPLETED': return MSG.TRIP_NOT_ENDED;
    case 'PERSONAL_NOT_OWNER': return MSG.PERSONAL_NOT_OWNER;
    case 'ERR-02': return MSG.ERR_02;
    case 'ERR-03': return MSG.ERR_03;
    default: return MSG.ERR_01;
  }
}

// ───────────────────────── 요청 ─────────────────────────

const DEFAULT_TIMEOUT = 30_000;

export async function readError(res: Response): Promise<ApiError> {
  type ErrBody = {
    code?: string;
    message?: string;
    field?: string;
    conflict?: ReservationConflict;
    count?: number;
    photoId?: string;
    photo?: { id?: string; photoId?: string };
    prevTrip: OpenTrip | null;
    conditions?: StartCondition[] | null;
    trip?: Trip | null;
  };
  const body: ErrBody | null = await res.json().then((v: unknown) => (v && typeof v === 'object' ? (v as ErrBody) : null), () => null);
  const code = body?.code ?? (res.status === 404 ? 'NOT_FOUND' : res.status >= 500 ? 'INTERNAL' : `HTTP_${res.status}`);
  if (code === 'RESERVATION_CONFLICT' && body?.conflict?.reservation) {
    return new ReservationConflictError(body.conflict, body.message);
  }
  return new ApiError(res.status, code, body?.message ?? `요청에 실패했습니다 (${res.status})`, {
    field: body?.field,
    conflict: body?.conflict,
    count: body?.count,
    photoId: body?.photoId ?? body?.photo?.photoId ?? body?.photo?.id ?? null,
    prevTrip: body?.prevTrip ?? null,
    conditions: body?.conditions ?? null,
    trip: body?.trip ?? null,
  });
}

/**
 * fetch + 제한 시간. signal을 주면 화면이 끊을 수 있다(그때는 ApiError ABORTED).
 * 제한 시간으로 끊기면 TIMEOUT.
 */
export async function send(url: string, init: RequestInit = {}, timeoutMs = DEFAULT_TIMEOUT, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw await readError(res);
    return res;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as Error)?.name === 'AbortError') {
      if (timedOut) throw new ApiError(0, 'TIMEOUT', '요청 시간이 지났습니다');
      throw new ApiError(0, 'ABORTED', '요청을 끊었습니다');
    }
    throw new ApiError(0, 'NETWORK', (err as Error)?.message ?? '네트워크 오류');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function getJson<T>(url: string, init?: RequestInit, timeoutMs?: number, signal?: AbortSignal): Promise<T> {
  const res = await send(url, init, timeoutMs, signal);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function jsonInit(method: string, body: unknown, requestId?: string): RequestInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (requestId) headers['X-Request-Id'] = requestId;
  return { method, headers, body: JSON.stringify(requestId ? { ...(body as object), requestId } : body) };
}

export function qs(params: object): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** 두 번 눌러도 한 번만 저장되게 요청마다 붙이는 id (ui-conventions 14장 "두 번 저장") */
export function newRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** 관리자 확인자. 로그인 화면에서 고른 사원 ID(없으면 빈 문자열) */
export function adminEmployeeId(): string {
  return localStorage.getItem('break.adminEmployeeId') ?? '';
}

/** 로그인 화면에서 관리자로 들어온 사람. 없으면 관리자 화면은 /login으로 보낸다 */
export function currentAdmin(): { id: string; name: string; department: string } | null {
  const id = localStorage.getItem('break.adminEmployeeId');
  if (!id) return null;
  return {
    id,
    name: localStorage.getItem('break.adminEmployeeName') ?? '',
    department: localStorage.getItem('break.adminEmployeeDept') ?? '',
  };
}

export function rememberAdmin(emp: { id: string; name: string; department: string }) {
  localStorage.setItem('break.adminEmployeeId', emp.id);
  localStorage.setItem('break.adminEmployeeName', emp.name);
  localStorage.setItem('break.adminEmployeeDept', emp.department);
}

export function clearAdmin() {
  localStorage.removeItem('break.adminEmployeeId');
  localStorage.removeItem('break.adminEmployeeName');
  localStorage.removeItem('break.adminEmployeeDept');
}

/** 관리자로 들어갈 수 있는 부서(운행 기록 담당). 맞는 사람이 없으면 전체 직원을 보여 준다 */
const ADMIN_DEPARTMENTS = ['P&C', '경영지원', '총무', '인사'];
export function adminCandidates<T extends { department: string; departmentPath?: string | string[] }>(list: T[]): T[] {
  const hit = list.filter((e) => {
    const text = `${e.department} ${Array.isArray(e.departmentPath) ? e.departmentPath.join(' ') : e.departmentPath ?? ''}`;
    return ADMIN_DEPARTMENTS.some((k) => text.includes(k));
  });
  return hit.length > 0 ? hit : list;
}

const notFound = () => new ApiError(404, 'NOT_FOUND', 'not found');
const inKstRange = (iso: string, from?: string, to?: string) => {
  const d = kstDate(new Date(iso));
  return (!from || d >= from) && (!to || d <= to);
};

// ───────────────────────── 사원·프로젝트·차량 ─────────────────────────

export async function searchEmployees(q: string): Promise<Employee[]> {
  if (USE_FIXTURES) {
    const key = q.trim();
    return fx.db().employees.filter((e) => !key || e.name.includes(key) || e.department.includes(key));
  }
  const body = await getJson<unknown>(`/api/employees${qs({ q })}`);
  const list = (Array.isArray(body) ? body : ((body as { items?: unknown[] } | null)?.items ?? [])) as Employee[];
  const key = q.trim();
  return key ? list.filter((e) => e.name.includes(key) || e.department.includes(key)) : list;
}

/** 예전 화면(예약 상세)의 이름 찾기용. ERP 연결 뒤 서버는 목록을 안 줄 수 있어 실패하면 빈 목록 */
export async function listProjects(): Promise<ProjectOption[]> {
  if (USE_FIXTURES) return clone(fx.db().projects);
  try {
    return toProjects(await getJson<unknown>('/api/projects'));
  } catch {
    return [];
  }
}

const ymd = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  const t = String(v);
  return /^\d{8}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}` : t.slice(0, 10);
};

/** 서버가 우리 모양({code,name,...})이든 ERP 모양({PJTNo,PJTName,...})이든 받아서 맞춘다(erp-api.md 1장) */
function toProjects(body: unknown): ProjectOption[] {
  const arr = Array.isArray(body) ? body : ((body as { items?: unknown[] } | null)?.items ?? []);
  return (arr as Record<string, unknown>[]).map((p) => ({
    code: String(p.code ?? p.PJTNo ?? ''),
    name: String(p.name ?? p.PJTName ?? ''),
    startDate: ymd(p.startDate ?? p.planFrom ?? p.PlanFrDate),
    endDate: ymd(p.endDate ?? p.planTo ?? p.PlanToDate),
    complete: typeof p.complete === 'boolean' ? p.complete : String(p.ISComplete ?? p.isComplete ?? '0') === '1',
  }));
}

/** 진행 중 먼저, 완료는 아래로(erp-api.md 2장) */
const byOpenFirst = (a: ProjectOption, b: ProjectOption) => Number(!!a.complete) - Number(!!b.complete);

/** 프로젝트 검색. 2자 미만이면 부르지 않는다. 최대 10건 */
export async function searchProjects(q: string): Promise<ProjectOption[]> {
  const key = q.trim();
  if (key.length < 2) return [];
  if (USE_FIXTURES) {
    await wait(150);
    const k = key.toLowerCase();
    return clone(fx.db().projects.filter((p) => p.code.toLowerCase().includes(k) || p.name.toLowerCase().includes(k)))
      .sort(byOpenFirst)
      .slice(0, 10);
  }
  return toProjects(await getJson<unknown>(`/api/projects${qs({ q: key, limit: 10 })}`)).sort(byOpenFirst).slice(0, 10);
}

/** 비용 계정(개인차 경비). GET /api/expense-categories */
export async function listExpenseCategories(): Promise<ExpenseCategory[]> {
  if (USE_FIXTURES) return clone(fx.EXPENSE_CATEGORIES);
  const body = await getJson<unknown>('/api/expense-categories');
  const arr = Array.isArray(body) ? body : ((body as { items?: unknown[] } | null)?.items ?? []);
  return (arr as Record<string, unknown>[]).map((c) => ({
    account: String(c.account ?? ''),
    subAccounts: ((c.subAccounts ?? c.sub_accounts ?? []) as unknown[]).map(String),
  }));
}

const asSource = (v: unknown): ErpStatus['source'] | null => (v === 'erp' || v === 'cache' || v === 'fixture' ? v : null);

/**
 * ERP 연결 상태(erp-api.md 3장). GET /api/health 의
 * erp: { enabled, state: connected|error|disabled, lastSyncAt, vehicles, employees } 를 읽는다.
 * 그게 없으면 GET /api/employees 응답 헤더 X-Data-Source(erp|cache|fixture).
 */
export async function getErpStatus(): Promise<ErpStatus> {
  if (USE_FIXTURES) return { source: 'fixture', syncedAt: null };
  try {
    const h = await getJson<Record<string, unknown>>('/api/health');
    const erp = (h.erp ?? null) as Record<string, unknown> | null;
    if (erp) {
      const syncedAt = typeof erp.lastSyncAt === 'string' ? erp.lastSyncAt : null;
      const parts = [asSource(erp.vehicles), asSource(erp.employees)];
      if (erp.enabled === false || erp.state === 'disabled') return { source: 'fixture', syncedAt: null };
      if (erp.state === 'connected') return { source: parts.includes('cache') ? 'cache' : 'erp', syncedAt };
      // error: 보관본이 있으면 그걸 쓰는 중, 없으면 가짜 데이터
      return { source: parts.includes('cache') || parts.includes('erp') ? 'cache' : 'fixture', syncedAt };
    }
  } catch {
    /* 아래로 */
  }
  try {
    const res = await send('/api/employees');
    const head = asSource(res.headers.get('X-Data-Source'));
    if (head) return { source: head, syncedAt: null };
  } catch {
    /* 연결 안 됨 */
  }
  return { source: 'fixture', syncedAt: null };
}

/** includeInactive: ERP에서 빠진(비활성) 차량도 받는다. 관리자 화면(정비 알림의 [기록] 등)용 */
export async function listVehicles(opts: { includeDeleted?: boolean; includeInactive?: boolean } = {}): Promise<Vehicle[]> {
  if (USE_FIXTURES) return clone(fxv2.withVehicleLegalAlerts(fx.db().vehicles.filter((v) => opts.includeDeleted || !v.deletedAt), kstDate()));
  return getJson(`/api/vehicles${qs({ includeDeleted: opts.includeDeleted ? 'true' : undefined, includeInactive: opts.includeInactive ? 'true' : undefined })}`);
}

function plateTaken(list: Vehicle[], plateNo: string, exceptId?: string) {
  const norm = (s: string) => s.replace(/\s+/g, '');
  return list.some((v) => v.id !== exceptId && !v.deletedAt && norm(v.plateNo) === norm(plateNo));
}

/** 차량번호 형식: 12가3456 / 123가4567 (공백 무시) */
export const PLATE_RE = /^\d{2,3}[가-힣]\d{4}$/;

/** 운전자가 내 차를 등록한다(개인차량). 409 PLATE_EXISTS, 400 PLATE_INVALID는 칸 아래에 보여 준다 */
export async function createPersonalVehicle(input: PersonalVehicleInput): Promise<Vehicle> {
  const plateNo = input.plateNo.replace(/\s+/g, '');
  if (USE_FIXTURES) {
    await wait(200);
    const d = fx.db();
    if (!PLATE_RE.test(plateNo)) throw new ApiError(400, 'PLATE_INVALID', 'plate invalid', { field: 'plateNo' });
    if (!input.model.trim()) throw new ApiError(400, 'BAD_REQUEST', 'model required', { field: 'model' });
    if (plateTaken(d.vehicles, plateNo)) throw new ApiError(409, 'PLATE_EXISTS', 'plate exists', { field: 'plateNo' });
    const created: Vehicle = {
      id: fx.newId('V'),
      plateNo,
      model: input.model.trim(),
      kind: 'personal',
      category: '승용',
      status: 'available',
      ownerEmployeeId: input.employeeId,
      lastOdo: null,
      lastDestination: null,
      deletedAt: null,
    };
    d.vehicles.push(created);
    fx.commit(d);
    return clone(created);
  }
  return getJson('/api/vehicles/personal', jsonInit('POST', { ...input, plateNo }));
}

export async function createVehicle(input: VehicleInput): Promise<Vehicle> {
  if (USE_FIXTURES) {
    await wait(150);
    const d = fx.db();
    if (plateTaken(d.vehicles, input.plateNo)) throw new ApiError(409, 'PLATE_EXISTS', 'plate exists');
    const created: Vehicle = {
      id: fx.newId('V'),
      plateNo: input.plateNo.trim(),
      model: input.model.trim(),
      kind: input.kind,
      category: input.category,
      status: input.status,
      ownerEmployeeId: input.kind === 'personal' ? input.ownerEmployeeId : null,
      lastOdo: input.lastOdo,
      lastDestination: null,
      deletedAt: null,
    };
    d.vehicles.unshift(created);
    fx.commit(d);
    return clone(created);
  }
  return getJson('/api/vehicles', jsonInit('POST', input));
}

export async function updateVehicle(id: string, input: VehicleInput): Promise<Vehicle> {
  if (USE_FIXTURES) {
    await wait(150);
    const d = fx.db();
    if (plateTaken(d.vehicles, input.plateNo, id)) throw new ApiError(409, 'PLATE_EXISTS', 'plate exists');
    const idx = d.vehicles.findIndex((v) => v.id === id);
    if (idx === -1) throw notFound();
    const prev = d.vehicles[idx];
    const inUseNow = prev.status === 'in_use' || d.trips.some((t) => t.vehicleId === id && tripStatus(t) === 'in_use');
    const nextStatus =
      input.status === 'maintenance'
        ? 'maintenance'
        : inUseNow
          ? 'in_use'
          : 'available';
    d.vehicles[idx] = {
      ...prev,
      plateNo: input.plateNo.trim(),
      model: input.model.trim(),
      kind: input.kind,
      category: input.category,
      lastOdo: input.lastOdo,
      status: nextStatus,
      ownerEmployeeId: input.kind === 'personal' ? input.ownerEmployeeId : null,
    };
    fx.commit(d);
    return clone(d.vehicles[idx]);
  }
  return getJson(`/api/vehicles/${encodeURIComponent(id)}`, jsonInit('PUT', input));
}

export async function deleteVehicle(id: string): Promise<void> {
  if (USE_FIXTURES) {
    await wait(120);
    const d = fx.db();
    const v = d.vehicles.find((x) => x.id === id);
    if (!v) throw notFound();
    const inUse = d.trips.some((t) => t.vehicleId === id && tripStatus(t) === 'in_use');
    if (inUse) throw new ApiError(409, 'VEHICLE_IN_USE', '운행 중인 차량은 삭제할 수 없습니다');
    const future = d.reservations.filter((r) => r.vehicleId === id && (r.status === 'active' || r.status === 'in_use') && ms(r.endAt) > Date.now());
    if (future.length) throw new ApiError(409, 'VEHICLE_HAS_RESERVATIONS', 'has reservations', { count: future.length });
    v.deletedAt = toKstIso();
    fx.commit(d);
    return;
  }
  await send(`/api/vehicles/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ───────────────────────── 사진 ─────────────────────────

/**
 * 계기판 사진에서 누적 주행거리를 읽는다(api-contract 4장).
 * file은 줄인 사진, takenAt은 줄이기 전 원본에서 읽은 EXIF 촬영 시각(readExifTakenAt).
 * 사내 LLM은 한 번에 1건씩이라 오래 걸릴 수 있다. 30초가 지나면 끊는다(ui-conventions 14장).
 */
export async function extractOdometer(file: File, vehicleId: string, side: PhotoSide, takenAt: string | null): Promise<OdoExtract> {
  if (USE_FIXTURES) {
    // 기다리는 추출. 판독은 v2 가짜 엔진(fxv2)으로 올리고, ?mock= 시간만큼 기다린 뒤 끝낸다.
    // ?mock=fail은 예전처럼 요청 자체가 실패한다(사진은 keepPhoto로 남김). v2의 기다리지 않는 판독은 판독 실패로 끝난다.
    const mode = fx.mockMode();
    const up = fxv2.uploadOdo({ url: await thumbDataUrl(file), hash: await sha256Hex(file), takenAt, vehicleId, side, skip: /hei[cf]/i.test(file.type) });
    await wait(Math.min(fx.mockReadDelayMs(mode), 35_000));
    if (mode === 'fail') throw new Error('mock fail');
    const r = fxv2.finishNow(up.photoId);
    const { readStatus: _readStatus, ...rest } = r;
    return { ...rest, odoAi: r.odoAi ?? { value: null, confidence: 'low', displayRead: 'NONE', rawText: '' } };
  }
  const body = new FormData();
  body.append('photo', file);
  body.append('vehicleId', vehicleId);
  body.append('side', side);
  if (takenAt) body.append('takenAt', takenAt);
  return getJson('/api/odometer/extract', { method: 'POST', body }, 65_000);
}

export { readExifTakenAt };

/** 인식 없이 사진만 저장(주유 영수증 등). POST /api/photos multipart photo, side, vehicleId?, takenAt? */
export async function uploadPhoto(file: File, side: UploadSide, opts: { vehicleId?: string; takenAt?: string | null } = {}): Promise<PhotoUpload> {
  if (USE_FIXTURES) {
    await wait(300);
    const d = fx.db();
    const photo: fx.FixturePhoto = {
      id: fx.newId('PH'),
      url: await thumbDataUrl(file),
      hash: await sha256Hex(file),
      takenAt: opts.takenAt ?? null,
      odoAi: { value: null, confidence: 'low', displayRead: 'NONE', rawText: '' },
    };
    d.photos.push(photo);
    fx.commit(d);
    return { photoId: photo.id, url: photo.url, takenAt: photo.takenAt };
  }
  const body = new FormData();
  body.append('photo', file);
  body.append('side', side);
  if (opts.vehicleId) body.append('vehicleId', opts.vehicleId);
  if (opts.takenAt) body.append('takenAt', opts.takenAt);
  const r = await getJson<Partial<PhotoUpload> & { id?: string }>('/api/photos', { method: 'POST', body }, 30_000);
  const photoId = r.photoId ?? r.id ?? '';
  return { photoId, url: r.url ?? (photoId ? `/api/photos/${photoId}` : null), takenAt: r.takenAt ?? opts.takenAt ?? null };
}

/**
 * 주유 영수증을 올리고 바로 읽는다(POST /api/photos side=receipt read=1, api-contract 8-4).
 * 인식이 실패해도 사진은 저장되고 receiptError로 온다. 사내 LLM은 1건씩이라 65초까지 기다린다.
 */
export async function uploadReceipt(file: File, opts: { vehicleId?: string; takenAt?: string | null; signal?: AbortSignal } = {}): Promise<ReceiptUpload> {
  if (USE_FIXTURES) {
    const up = await uploadPhoto(file, 'receipt', { vehicleId: opts.vehicleId, takenAt: opts.takenAt });
    await wait(900);
    if (opts.signal?.aborted) throw new ApiError(0, 'ABORTED', '요청을 끊었습니다');
    return {
      ...up,
      receipt: {
        isFuelReceipt: true,
        cancelOnly: false,
        fuelLiters: 40.06,
        fuelAmount: 67661,
        unitPrice: 1689,
        finalPaid: 67661,
        excluded: [],
        flags: {},
      },
    };
  }
  const body = new FormData();
  body.append('photo', file);
  body.append('side', 'receipt');
  body.append('read', '1');
  if (opts.vehicleId) body.append('vehicleId', opts.vehicleId);
  if (opts.takenAt) body.append('takenAt', opts.takenAt);
  const r = await getJson<Partial<ReceiptUpload> & { id?: string }>('/api/photos', { method: 'POST', body }, 65_000, opts.signal);
  const photoId = r.photoId ?? r.id ?? '';
  return {
    photoId,
    url: r.url ?? (photoId ? `/api/photos/${photoId}` : null),
    takenAt: r.takenAt ?? opts.takenAt ?? null,
    receipt: r.receipt,
    receiptError: r.receiptError,
  };
}

// ───────────────────────── 운행 ─────────────────────────

export async function listTrips(query: TripListQuery = {}): Promise<Trip[]> {
  if (USE_FIXTURES) {
    return clone(
      fx
        .liveTrips()
        .filter(
          (t) =>
            (!query.month || kstDate(new Date(t.startedAt)).slice(0, 7) === query.month) &&
            (!query.kind || t.kind === query.kind) &&
            (!query.vehicleId || t.vehicleId === query.vehicleId) &&
            (!query.employeeId || t.employeeId === query.employeeId) &&
            (!query.level || t.level === query.level) &&
            (!query.reviewStatus || t.reviewStatus === query.reviewStatus) &&
            (!query.organizeStatus || t.organizeStatus === query.organizeStatus) &&
            (query.status !== 'open' || fx.tripStatus(t) === 'in_use') &&
            inKstRange(t.startedAt, query.from, query.to),
        )
        .sort((a, b) => ms(b.startedAt) - ms(a.startedAt)),
    );
  }
  return getJson(`/api/trips${qs(query)}`);
}

export async function getTrip(id: string): Promise<Trip> {
  if (USE_FIXTURES) {
    const found = fx.liveTrips(true).find((t) => t.id === id);
    if (!found) throw notFound();
    return clone(found);
  }
  return getJson(`/api/trips/${encodeURIComponent(id)}`);
}

/** GET /api/admin/trips (17-final-scope.md 2.3, 기본 kind=corporate) */
export async function listAdminTrips(query: TripListQuery = {}): Promise<Trip[]> {
  const effective: TripListQuery = { ...query, kind: query.kind ?? 'corporate' };
  if (USE_FIXTURES) {
    return listTrips(effective);
  }
  try {
    return await getJson(`/api/admin/trips${qs(effective)}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404 && err.message.startsWith('no route ')) {
      return getJson(`/api/trips${qs(effective)}`);
    }
    throw err;
  }
}

/** 관리자 운행 상세 (prevEnd·reasonWord 포함) */
export async function getAdminTrip(id: string): Promise<Trip> {
  if (USE_FIXTURES) {
    return getTrip(id);
  }
  try {
    return await getJson(`/api/admin/trips/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404 && err.message.startsWith('no route ')) {
      return getJson(`/api/trips/${encodeURIComponent(id)}`);
    }
    throw err;
  }
}

/** 이 사용자의 도착 안 한 운행(새로고침·새 탭에서 "운행 중"을 되살릴 때) */
export async function findOpenTrip(employeeId: string): Promise<Trip | null> {
  const list = await listTrips({ employeeId, status: 'open' });
  return list.find((t) => tripStatus(t) === 'in_use' && t.employeeId === employeeId) ?? null;
}

/** 출발 저장: POST /api/trips/start. 시각·AI 값은 서버가 채운다. */
export async function startTrip(input: TripStartInput, requestId: string): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(400);
    return clone(fxv2.startTrip(input, requestId));
  }
  return getJson('/api/trips/start', jsonInit('POST', input, requestId));
}

/** 도착 저장: POST /api/trips/{id}/end */
export async function endTrip(id: string, input: TripEndInput, requestId: string): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(500);
    return clone(fxv2.endTrip(id, input, requestId));
  }
  return getJson(`/api/trips/${encodeURIComponent(id)}/end`, jsonInit('POST', input, requestId));
}

/**
 * 출발 저장 뒤 운행 취소(13:10 결정 8): 지우지 않고 상태 cancelled.
 * 계약 3장 표에 주소가 아직 없어 POST /api/trips/{id}/cancel { employeeId }로 보낸다.
 * 서버에 그 주소가 없으면(404·405) 기기 쪽 운행만 정리하고 null을 돌려준다.
 */
export async function cancelTrip(id: string, employeeId: string, reason = ''): Promise<Trip | null> {
  if (USE_FIXTURES) {
    await wait(150);
    return clone(fxv2.cancelTrip(id, employeeId, reason));
  }
  try {
    return await getJson<Trip>(`/api/trips/${encodeURIComponent(id)}/cancel`, jsonInit('POST', { employeeId, reason }));
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) return null;
    throw err;
  }
}

const TRIPS_EVENT = 'break:trips-changed';
/** 운행 확인·수정이 일어나면 왼쪽 메뉴의 확인 대기 배지를 다시 센다 */
export function onTripsChanged(fn: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
  window.addEventListener(TRIPS_EVENT, fn);
  return () => window.removeEventListener(TRIPS_EVENT, fn);
}
export function notifyTripsChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(TRIPS_EVENT));
  }
}

export async function updateTripOdo(id: string, input: TripPatchInput): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(150);
    const out = clone(fxv2.adminPatchTrip(id, input, adminEmployeeId()));
    notifyTripsChanged();
    return out;
  }
  const out = await getJson<Trip>(`/api/admin/trips/${encodeURIComponent(id)}`, jsonInit('PATCH', { ...input, employeeId: adminEmployeeId() }));
  notifyTripsChanged();
  return out;
}

export async function confirmTrip(id: string, employeeId = adminEmployeeId()): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(120);
    const d = fx.db();
    const t = d.trips.find((x) => x.id === id);
    if (!t) throw notFound();
    if (tripStatus(t) !== 'completed') throw new ApiError(409, 'TRIP_NOT_COMPLETED', 'trip not completed');
    Object.assign(t, { reviewStatus: 'confirmed', confirmedBy: employeeId, confirmedAt: toKstIso() });
    fx.commit(d);
    notifyTripsChanged();
    return clone(fx.liveTrips(true).find((x) => x.id === id) ?? t);
  }
  const out = await getJson<Trip>(`/api/admin/trips/${encodeURIComponent(id)}/confirm`, jsonInit('POST', { employeeId }));
  notifyTripsChanged();
  return out;
}

export async function unconfirmTrip(id: string): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(120);
    const d = fx.db();
    const t = d.trips.find((x) => x.id === id);
    if (!t) throw notFound();
    Object.assign(t, { reviewStatus: 'unconfirmed', confirmedBy: null, confirmedAt: null });
    fx.commit(d);
    notifyTripsChanged();
    return clone(fx.liveTrips(true).find((x) => x.id === id) ?? t);
  }
  const out = await getJson<Trip>(`/api/admin/trips/${encodeURIComponent(id)}/unconfirm`, { method: 'POST' });
  notifyTripsChanged();
  return out;
}

/**
 * 여러 건 확인 처리. 끝난(completed) 운행만 확인한다. 운행 중·취소 운행은 서버가 건너뛰고
 * 건너뛴 id를 돌려줄 수 있다(응답이 배열이든 {trips|confirmed, skipped|skippedIds} 객체든 받는다).
 */
export async function confirmTripsBulk(ids: string[], employeeId = adminEmployeeId()): Promise<{ confirmed: Trip[]; skipped: string[] }> {
  if (USE_FIXTURES) {
    await wait(150);
    const d = fx.db();
    const set = new Set(ids);
    const at = toKstIso();
    const confirmed: Trip[] = [];
    const skipped: string[] = [];
    for (const t of d.trips) {
      if (!set.has(t.id)) continue;
      if (tripStatus(t) !== 'completed') {
        skipped.push(t.id);
        continue;
      }
      Object.assign(t, { reviewStatus: 'confirmed', confirmedBy: employeeId, confirmedAt: at });
      confirmed.push(t);
    }
    fx.commit(d);
    notifyTripsChanged();
    return { confirmed: clone(confirmed), skipped };
  }
  type BulkBody = Trip[] | { trips?: Trip[]; confirmed?: Trip[]; skipped?: (string | { id: string })[]; skippedIds?: string[] };
  // 건너뛴 id는 응답 헤더 X-Skipped-Ids(쉼표 구분, api-contract 9장)
  const res = await send('/api/admin/trips/confirm-bulk', jsonInit('POST', { ids, employeeId }));
  const header = (res.headers.get('X-Skipped-Ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const r = (res.status === 204 ? [] : await res.json().catch(() => [])) as BulkBody;
  const confirmed = Array.isArray(r) ? r : r?.trips ?? r?.confirmed ?? [];
  const listed = header.length > 0 ? header : Array.isArray(r) ? [] : (r?.skippedIds ?? r?.skipped ?? []).map((x) => (typeof x === 'string' ? x : x.id));
  const done = new Set(confirmed.filter((t) => t.reviewStatus === 'confirmed').map((t) => t.id));
  const skipped = listed.length > 0 ? listed : ids.filter((id) => !done.has(id));
  notifyTripsChanged();
  return { confirmed: confirmed.filter((t) => done.has(t.id)), skipped };
}

// ───────────────────────── 엑셀 ─────────────────────────

function filenameFrom(disposition: string | null, fallback: string) {
  if (!disposition) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* 아래로 */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain ? plain[1] : fallback;
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * 엑셀 내려받기(api-contract 5장): fetch → blob → 서버가 준 파일 이름으로 저장.
 * 실패하면 ApiError를 던진다(화면은 ERR-03).
 * 가짜 데이터 모드에는 서버가 없어 xlsx를 만들 수 없으므로 같은 열의 CSV를 내려받는다.
 */
export async function downloadExport(q: ExportQuery): Promise<string> {
  const today = kstDate();
  const from = q.from || `${today.slice(0, 8)}01`;
  const to = q.to || today;
  const stamp = `${from.replace(/-/g, '')}_${to.replace(/-/g, '')}`;
  const base = q.form === 'logbook' ? `운행기록부_${stamp}` : `개인차량정산서_${stamp}`;
  if (USE_FIXTURES) {
    const d = fx.db();
    const kind = q.form === 'logbook' ? 'corporate' : 'personal';
    const rows = d.trips
      .filter((t) => t.kind === kind && fx.tripStatus(t) === 'completed' && (!q.vehicleId || t.vehicleId === q.vehicleId) && (!q.confirmedOnly || t.reviewStatus === 'confirmed') && inKstRange(t.startedAt, from, to))
      .sort((a, b) => a.vehicleId.localeCompare(b.vehicleId) || ms(a.startedAt) - ms(b.startedAt));
    const head = ['차량', '사용일자', '부서', '성명', '출발', '도착', '주행 전 누적(km)', '주행 후 누적(km)', '주행거리(km)', '용도', '판정', '확인'];
    if (kind === 'personal') head.push(`유류비(원, ${d.adminSettings.fuelRatePerKm}원/km)`);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((t) => {
      const cells: unknown[] = [`${t.model} ${t.plateNo}`, kstDate(new Date(t.startedAt)), t.department, t.employeeName, t.origin, t.destination, t.startOdo, t.endOdo, t.distanceKm, t.usage === 'commute' ? '출퇴근' : '일반업무', t.level, t.reviewStatus === 'confirmed' ? '확인 완료' : '미확인'];
      if (kind === 'personal') cells.push((t.distanceKm ?? 0) * d.adminSettings.fuelRatePerKm);
      return cells.map(esc).join(',');
    });
    const csv = '\ufeff' + [head.map(esc).join(','), ...lines].join('\r\n');
    const name = `${base}.csv`;
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), name);
    return name;
  }
  const res = await send(`/api/trips/export${qs({ form: q.form, from: q.from, to: q.to, vehicleId: q.vehicleId, confirmedOnly: q.confirmedOnly ? 'true' : undefined })}`, {}, 60_000);
  const blob = await res.blob();
  const name = filenameFrom(res.headers.get('Content-Disposition'), `${base}.xlsx`);
  saveBlob(blob, name);
  return name;
}

// ───────────────────────── 관리자 설정 ─────────────────────────

/** GET /api/admin/settings. v2 칸(출발 사진 정책 등)이 없는 예전 서버 응답은 기본값으로 채운다 */
export async function getAdminSettings(): Promise<AdminSettings> {
  if (USE_FIXTURES) return clone(fxv2.getSettings());
  return settingsWithDefaults(await getJson<AdminSettings>('/api/admin/settings'));
}

/** PUT /api/admin/settings. 보낸 칸만 바뀐다. 범위를 벗어나면 400(field는 그 칸, 문구 V2-52) */
export async function updateAdminSettings(settings: Partial<AdminSettings>): Promise<AdminSettings> {
  if (USE_FIXTURES) {
    await wait(120);
    return clone(fxv2.putSettings(settings));
  }
  return settingsWithDefaults(await getJson<AdminSettings>('/api/admin/settings', jsonInit('PUT', settings)));
}

// ───────────────────────── 예약 ─────────────────────────

function isBlocking(r: Reservation): boolean {
  return r.status === 'active' || r.status === 'in_use';
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function findNearestFreeSlot(list: Reservation[], vehicleId: string, desiredStartMs: number, durationMs: number, excludeId?: string): { startAt: string; endAt: string } | null {
  const safeDuration = Math.max(30 * 60_000, Math.min(durationMs, 12 * 3600_000));
  const blocking = list
    .filter((r) => r.vehicleId === vehicleId && r.id !== excludeId && isBlocking(r))
    .map((r) => ({ s: ms(r.startAt), e: ms(r.endAt) }))
    .sort((a, b) => a.s - b.s);
  const now = Date.now();
  const baseDate = new Date(desiredStartMs);
  baseDate.setHours(0, 0, 0, 0);
  for (let dayOffset = 0; dayOffset <= 7; dayOffset += 1) {
    const dayOpen = new Date(baseDate);
    dayOpen.setDate(dayOpen.getDate() + dayOffset);
    dayOpen.setHours(8, 0, 0, 0);
    const dayClose = new Date(dayOpen);
    dayClose.setHours(20, 0, 0, 0);
    let cursor = dayOpen.getTime();
    if (dayOffset === 0) cursor = Math.max(cursor, desiredStartMs, now);
    for (const b of blocking.filter((x) => overlaps(x.s, x.e, dayOpen.getTime(), dayClose.getTime()))) {
      if (b.e <= cursor) continue;
      if (b.s - cursor >= safeDuration) return { startAt: toKstIso(new Date(cursor)), endAt: toKstIso(new Date(cursor + safeDuration)) };
      cursor = Math.max(cursor, b.e);
    }
    if (dayClose.getTime() - cursor >= safeDuration) return { startAt: toKstIso(new Date(cursor)), endAt: toKstIso(new Date(cursor + safeDuration)) };
  }
  return null;
}

/** 반납이 늦은 운행(예약 끝이 지났는데 아직 운행 중): 언제 돌아올지 모르니 끝없이 차를 잡은 것으로 본다(서버 setSuggestion과 같은 규칙) */
function isLateRun(r: Reservation, now: number): boolean {
  return r.status === 'in_use' && ms(r.endAt) < now;
}

function findConflict(list: Reservation[], vehicleId: string, from: string, to: string, excludeId?: string): ReservationConflict | null {
  const reqStart = ms(from);
  const reqEnd = ms(to);
  if (Number.isNaN(reqStart) || Number.isNaN(reqEnd) || reqEnd <= reqStart) return null;
  const now = Date.now();
  const mine = list.filter((r) => r.vehicleId === vehicleId && r.id !== excludeId && isBlocking(r));
  const hit = mine
    .sort((a, b) => ms(a.startAt) - ms(b.startAt))
    .find((r) => overlaps(reqStart, reqEnd, ms(r.startAt), isLateRun(r, now) ? Number.POSITIVE_INFINITY : ms(r.endAt)));
  if (!hit) return null;
  // 지연 운행이 있으면 언제 비는지 모르니 빈 시간을 제안하지 않는다
  if (mine.some((r) => isLateRun(r, now))) return { reservation: clone(hit), suggestedStartAt: null, suggestedEndAt: null };
  const suggestion = findNearestFreeSlot(list, vehicleId, Math.max(reqStart, ms(hit.endAt)), reqEnd - reqStart, excludeId);
  return { reservation: clone(hit), suggestedStartAt: suggestion?.startAt ?? null, suggestedEndAt: suggestion?.endAt ?? null };
}

/** 같은 사람이 같은 시간에 다른 차 예약이 있으면 409 EMPLOYEE_RESERVATION_CONFLICT(서버 findEmployeeConflict와 같음) */
function assertNoEmployeeConflict(list: Reservation[], employeeId: string, vehicleId: string, from: string, to: string, excludeId?: string) {
  const hit = list
    .filter((r) => r.employeeId === employeeId && r.vehicleId !== vehicleId && r.id !== excludeId && isBlocking(r))
    .sort((a, b) => ms(a.startAt) - ms(b.startAt))
    .find((r) => overlaps(ms(from), ms(to), ms(r.startAt), ms(r.endAt)));
  if (hit) {
    throw new ApiError(409, 'EMPLOYEE_RESERVATION_CONFLICT', `같은 시간에 이미 ${hit.model || '다른 차량'} 예약이 있습니다. 다른 시간을 골라 주세요.`, {
      conflict: { reservation: clone(hit), suggestedStartAt: null, suggestedEndAt: null },
    });
  }
}

export async function listReservations(query: ReservationListQuery = {}): Promise<Reservation[]> {
  if (USE_FIXTURES) {
    return clone(
      fx
        .db()
        .reservations.filter(
          (r) =>
            (!query.vehicleId || r.vehicleId === query.vehicleId) &&
            (!query.employeeId || r.employeeId === query.employeeId) &&
            (!query.status || r.status === query.status) &&
            inKstRange(r.startAt, query.from, query.to),
        )
        .sort((a, b) => ms(a.startAt) - ms(b.startAt)),
    );
  }
  return getJson(`/api/reservations${qs(query)}`);
}

export async function getReservation(id: string): Promise<Reservation> {
  if (USE_FIXTURES) {
    const found = fx.db().reservations.find((r) => r.id === id);
    if (!found) throw notFound();
    return clone(found);
  }
  return getJson(`/api/reservations/${encodeURIComponent(id)}`);
}

export async function availability(vehicleId: string, from: string, to: string, excludeId?: string): Promise<AvailabilityResult> {
  if (USE_FIXTURES) {
    const list = fx.db().reservations;
    const reqStart = ms(from);
    const reqEnd = ms(to);
    const matching = list
      .filter((r) => r.vehicleId === vehicleId && isBlocking(r) && overlaps(reqStart, reqEnd, ms(r.startAt), ms(r.endAt)))
      .sort((a, b) => ms(a.startAt) - ms(b.startAt));
    const conflict = findConflict(list, vehicleId, from, to, excludeId);
    return { vehicleId, from, to, available: !conflict, reservations: clone(matching), conflict };
  }
  const result = await getJson<AvailabilityResult>(`/api/vehicles/${encodeURIComponent(vehicleId)}/availability${qs({ from, to })}`);
  // 변경 화면에서는 자기 예약을 겹침에서 뺀다(서버 조회 API에는 제외 인자가 없음).
  if (excludeId && result.conflict?.reservation.id === excludeId) {
    const rest = result.reservations.filter((r) => r.id !== excludeId);
    return { ...result, reservations: rest, available: rest.length === 0, conflict: null };
  }
  return result;
}

function checkReservationTimes(startAt: string, endAt: string) {
  if (ms(endAt) <= ms(startAt)) throw new ApiError(400, 'RESERVATION_END_BEFORE_START', 'end before start');
  if (ms(startAt) < Date.now() - 60_000) throw new ApiError(400, 'RESERVATION_IN_PAST', 'past');
}

export async function createReservation(input: ReservationInput, requestId: string = newRequestId()): Promise<Reservation> {
  if (USE_FIXTURES) {
    await wait(150);
    const d = fx.db();
    const seen = d.requests[requestId];
    if (seen) {
      const r = d.reservations.find((x) => x.id === seen);
      if (r) return clone(r);
    }
    checkReservationTimes(input.startAt, input.endAt);
    const conflict = findConflict(d.reservations, input.vehicleId, input.startAt, input.endAt);
    if (conflict) throw new ReservationConflictError(conflict);
    assertNoEmployeeConflict(d.reservations, input.employeeId, input.vehicleId, input.startAt, input.endAt);
    const vehicle = d.vehicles.find((v) => v.id === input.vehicleId);
    const employee = d.employees.find((e) => e.id === input.employeeId);
    const created: Reservation = {
      id: fx.newId('R'),
      vehicleId: input.vehicleId,
      plateNo: vehicle?.plateNo ?? '',
      model: vehicle?.model ?? '',
      employeeId: input.employeeId,
      employeeName: employee?.name ?? '',
      department: employee?.department ?? '',
      startAt: input.startAt,
      endAt: input.endAt,
      usage: input.usage,
      destination: input.destination.trim(),
      projectCode: input.projectCode ?? '',
      projectName: input.projectName ?? '',
      purpose: (input.purpose ?? '').trim(),
      status: 'active',
      tripId: null,
      cancelReason: null,
      updatedAt: toKstIso(),
    };
    d.reservations.unshift(created);
    d.requests[requestId] = created.id;
    fx.commit(d);
    return clone(created);
  }
  return getJson('/api/reservations', jsonInit('POST', input, requestId));
}

export async function updateReservation(id: string, input: Partial<ReservationInput> & { employeeId: string }): Promise<Reservation> {
  if (USE_FIXTURES) {
    await wait(150);
    const d = fx.db();
    const idx = d.reservations.findIndex((r) => r.id === id);
    if (idx === -1) throw notFound();
    const prev = d.reservations[idx];
    if (prev.employeeId !== input.employeeId) throw new ApiError(403, 'NOT_OWNER', 'not owner');
    const vehicleId = input.vehicleId ?? prev.vehicleId;
    const startAt = input.startAt ?? prev.startAt;
    const endAt = input.endAt ?? prev.endAt;
    if (ms(endAt) <= ms(startAt)) throw new ApiError(400, 'RESERVATION_END_BEFORE_START', 'end before start');
    const conflict = findConflict(d.reservations, vehicleId, startAt, endAt, id);
    if (conflict) throw new ReservationConflictError(conflict);
    assertNoEmployeeConflict(d.reservations, prev.employeeId, vehicleId, startAt, endAt, id);
    const vehicle = d.vehicles.find((v) => v.id === vehicleId);
    d.reservations[idx] = {
      ...prev,
      ...input,
      vehicleId,
      plateNo: vehicle?.plateNo ?? prev.plateNo,
      model: vehicle?.model ?? prev.model,
      startAt,
      endAt,
      destination: input.destination !== undefined ? input.destination.trim() : prev.destination,
      purpose: input.purpose !== undefined ? input.purpose.trim() : prev.purpose,
      employeeId: prev.employeeId,
      updatedAt: toKstIso(),
    };
    fx.commit(d);
    return clone(d.reservations[idx]);
  }
  return getJson(`/api/reservations/${encodeURIComponent(id)}`, jsonInit('PATCH', input));
}

/** 본인 취소: DELETE /api/reservations/{id}?employeeId= */
export async function cancelReservation(id: string, employeeId: string): Promise<Reservation> {
  if (USE_FIXTURES) {
    await wait(150);
    const d = fx.db();
    const r = d.reservations.find((x) => x.id === id);
    if (!r) throw notFound();
    if (r.employeeId !== employeeId) throw new ApiError(403, 'NOT_OWNER', 'not owner');
    Object.assign(r, { status: 'cancelled', updatedAt: toKstIso() });
    fx.commit(d);
    return clone(r);
  }
  return getJson(`/api/reservations/${encodeURIComponent(id)}${qs({ employeeId })}`, { method: 'DELETE' });
}

export async function forceCancelReservation(id: string, reason: string): Promise<Reservation> {
  if (USE_FIXTURES) {
    await wait(150);
    const d = fx.db();
    const r = d.reservations.find((x) => x.id === id);
    if (!r) throw notFound();
    if (!reason.trim()) throw new ApiError(400, 'BAD_REQUEST', 'reason required', { field: 'reason' });
    Object.assign(r, { status: 'cancelled_by_admin', cancelReason: reason.trim(), updatedAt: toKstIso() });
    fx.commit(d);
    return clone(r);
  }
  return getJson(`/api/admin/reservations/${encodeURIComponent(id)}/cancel`, jsonInit('POST', { reason }));
}

/** 가짜 데이터에서 사원 목록(예약 화면 기본 사용자 등). 실서버 모드에서는 searchEmployees('')를 쓴다. */
export function fixtureEmployees(): Employee[] {
  return fx.db().employees;
}
