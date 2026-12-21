// 가짜 데이터 모드(USE_FIXTURES)의 v2 서버 흉내. docs/plan/09-api.md와 server/internal/api(trips.go, organize.go,
// photos.go, startcheck.go, aicalls.go)를 그대로 옮겼다. 판정 규칙은 rules.ts. 실서버 응답이 정답이다.
// client.ts와 v2.ts가 USE_FIXTURES일 때만 부른다. 화면은 이 파일을 직접 부르지 않는다.
//
// 주소 뒤 ?mock= 갈래(09-api.md 맨 아래 "화면 개발용 가짜 응답")도 여기서 처리한다.
import * as fx from './fixtures';
import { fixtureLegalAlertsSync } from './ops';
import { AI_FAILED_TEXT, AI_TIMEOUT_TEXT, type FixtureDb, type FixturePhoto } from './fixtures';
import { ApiError } from './errors';
import { MSG } from '../messages';
import { toKstIso } from '../format';
import {
  applyRules,
  checkReturn,
  companyReady,
  endSource,
  isRouteTrip,
  tripDays,
  fuelList,
  hm,
  isCancelled,
  isOpen,
  kstDay,
  lastArrived,
  mdHm,
  openTripOf,
  organizeStatus,
  ownReservation,
  previousTrip,
  returnDay,
  RULES,
  settingsWithDefaults,
  splitStops,
  startCheck,
  startSource,
  stopList,
  t2ms,
  usualOrigin,
  viewTrip,
  withFuels,
  withStops,
  type FullSettings,
} from './rules';
import type {
  AdminCloseInput,
  AdminSettings,
  Fuel,
  OdoAi,
  OrganizeItem,
  OrganizeList,
  OrganizeResult,
  OrganizeSaveResponse,
  OrganizeTrip,
  PhotoReading,
  PhotoSide,
  QuickTripInput,
  ReadingCancelResult,
  ReadingConfig,
  ReceiptRead,
  ReceiptUpload,
  Reservation,
  StartCheck,
  SupplementInput,
  Trip,
  TripDriverPatch,
  TripEndInput,
  TripPatchInput,
  TripStartInput,
  Vehicle,
} from './types';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const FUTURE_SLACK_MS = 10 * 60_000;

export const READING_CONFIG: ReadingConfig = { slowMs: 5000, manualMs: 10000, giveUpMs: 30000, requestTimeoutMs: 35000, serverTimeoutMs: 60000, pollMs: 1000 };

const clock = () => Date.now();
const iso = (msv: number) => toKstIso(new Date(msv));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const trimmed = (s: string | null | undefined) => (s ?? '').trim();

// ───────────────────────── 오류(서버 문구 그대로) ─────────────────────────

const badField = (field: string, message: string, code = 'BAD_REQUEST') => new ApiError(400, code, message, { field });
const notFound = (what: string, id: string) => new ApiError(404, 'NOT_FOUND', `${what} ${id} 없음`);
const notOwner = (message: string) => new ApiError(403, 'NOT_OWNER', message);

// ───────────────────────── 세상(저장된 운행 목록) 다루기 ─────────────────────────

const world = (d: FixtureDb, at: number) => fx.ruleWorld(d, at);

function replaceTrip(d: FixtureDb, t: Trip) {
  const i = d.trips.findIndex((x) => x.id === t.id);
  if (i === -1) d.trips.unshift(t);
  else d.trips[i] = t;
}

function findTrip(d: FixtureDb, id: string): Trip {
  const t = d.trips.find((x) => x.id === id);
  if (!t) throw notFound('운행', id);
  return { ...t };
}

/** 서버 tripView: 읽을 때 붙는 값까지 채운 사본 */
export function view(d: FixtureDb, t: Trip, at = clock()): Trip {
  const w = world(d, at);
  const viewed = viewTrip(t, w);
  const nonCancelled = d.trips.filter((o) => !isCancelled(o)).map((o) => viewTrip(o, w));
  return clone(fx.enrichTripView(viewed, nonCancelled, at, true));
}

function judge(d: FixtureDb, t: Trip, at: number): Trip {
  return applyRules(t, world(d, at));
}

/** markOrganized(DR-307): 사람이 기록을 다 채운 시각 */
function markOrganized(t: Trip, at: number) {
  if (!isOpen(t) && !isCancelled(t) && t.startOdo != null && t.endOdo != null && trimmed(t.destination) !== '' && t.organizedAt == null) {
    t.organizedAt = iso(at);
  }
  t.organizeStatus = organizeStatus(t);
}

/** 확인한 운행에 새로 확인 필요·불일치가 있으면 다시 미확인(info는 제외) */
function reopenIfFlagged(t: Trip) {
  if (t.reviewStatus === 'confirmed' && t.checks.some((c) => c.level === 'mismatch' || c.level === 'check')) {
    Object.assign(t, { reviewStatus: 'unconfirmed', confirmedBy: null, confirmedAt: null });
  }
}

function addEdit(t: Trip, by: string, role: 'driver' | 'admin', at: number, fields: string[]) {
  if (fields.length === 0) return;
  t.edits = [...(t.edits ?? []), { at: iso(at), employeeId: by, role, fields }];
}

/** correctStart(FR-105): 이어받은 값을 고치면 처음 값을 남기고 manual. 사진 값은 출처 그대로 */
function correctStart(t: Trip, v: number): boolean {
  if (t.startOdo != null && t.startOdo === v) return false;
  if (startSource(t) === 'carried') {
    if (t.startOdoCarried == null && t.startOdo != null) t.startOdoCarried = t.startOdo;
    t.startOdoSource = 'manual';
  } else {
    t.startOdoSource = startSource(t);
  }
  t.startOdo = v;
  return true;
}

/** 출발값(사진·직접 입력)보다 작은 도착값은 막는다. 이어받은 출발값이면 저장하고 ODO_REVERSED */
function endBelowStartBlocked(t: Trip, end: number) {
  if (t.startOdo == null || end >= t.startOdo || startSource(t) === 'carried') return;
  throw new ApiError(400, 'ODO_NOT_INCREASING', `도착 ${end}km가 출발 ${t.startOdo}km보다 작습니다`, { field: 'endOdo' });
}

function checkStops(stops: string[]) {
  if (stops.filter((s) => trimmed(s) !== '').length > RULES.maxStops) throw new ApiError(400, 'STOPS_LIMIT', MSG.V2_30, { field: 'stops' });
}

function checkFuels(d: FixtureDb, fs: Fuel[], prefix: (i: number) => string): Fuel[] {
  const out: Fuel[] = [];
  fs.forEach((f0, i) => {
    const f = { ...f0 };
    if (f.liters == null && f.amount == null && f.receiptUrl == null && !trimmed(f.receiptPhotoId)) return;
    const pre = prefix(i);
    if (trimmed(f.receiptPhotoId)) {
      const ph = d.photos.find((p) => p.id === f.receiptPhotoId);
      if (!ph) throw badField(`${pre}receiptPhotoId`, `사진 ${f.receiptPhotoId} 없음`);
      f.receiptUrl = ph.url;
    }
    if ((f.card as string) && f.card !== 'corporate' && f.card !== 'personal') throw badField(`${pre}card`, 'card는 corporate 또는 personal');
    if (f.liters != null) {
      if (f.amount == null) throw badField(`${pre}amount`, '주유량이 있으면 금액이 필요합니다');
      if (!f.card) throw badField(`${pre}card`, '주유량이 있으면 카드 구분이 필요합니다');
    }
    out.push(f);
  });
  return out;
}

function setReservation(d: FixtureDb, id: string | null | undefined, status: Reservation['status'], tripId: string | null, at: number) {
  if (!id) return;
  const r = d.reservations.find((x) => x.id === id);
  if (r) Object.assign(r, { status, tripId, updatedAt: iso(at) });
}

/** editedTime: 비면 지금. 지금 + 10분보다 뒤면 400 TIME_IN_FUTURE */
function editedTime(field: string, value: string | null | undefined, at: number): number {
  if (!trimmed(value)) return at;
  const t = t2ms(value);
  if (Number.isNaN(t)) throw badField(field, `${field} 형식 오류(ISO 8601)`);
  if (t > at + FUTURE_SLACK_MS) throw badField(field, '현재 시각보다 10분 넘게 뒤인 시각은 입력할 수 없습니다', 'TIME_IN_FUTURE');
  return Math.floor(t / 1000) * 1000;
}

function parseDay(field: string, s: string): string {
  const v = trimmed(s);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00+09:00`))) throw badField(field, `${field}는 YYYY-MM-DD 형식`);
  return v;
}

// ───────────────────────── 사진과 판독(NFR-407) ─────────────────────────

const status = (p: FixturePhoto) => p.readStatus ?? 'done';

/** Photo.OdoValue: 읽는 중이면 (null, pending), 누적거리 값이면 (값, done), 아니면 (null, failed) */
function photoValue(p: FixturePhoto): { val: number | null; reading: Trip['startReading'] } {
  const s = status(p);
  if (s === 'pending') return { val: null, reading: 'pending' };
  const ai = p.odoAi;
  if (s === 'done' && ai?.value != null && !['TRIP', 'RANGE', 'NONE'].includes(ai.displayRead)) return { val: ai.value, reading: 'done' };
  return { val: null, reading: 'failed' };
}

/** 운행에 남길 AI 값(실패·취소면 없음) */
function photoAi(p: FixturePhoto): OdoAi | null {
  const s = status(p);
  return s === 'done' || s === 'skipped' ? p.odoAi : null;
}

function findPhoto(d: FixtureDb, id: string | null | undefined, field: string): FixturePhoto {
  const p = d.photos.find((x) => x.id === id);
  if (!p) throw badField(field, `사진 ${id} 없음`);
  return p;
}

/** 사진이 취소 안 한 운행에 붙어 있으면 판독을 멈추지 않는다 */
function photoKept(d: FixtureDb, p: FixturePhoto): boolean {
  return d.trips.some((t) => !isCancelled(t) && ((t.startPhotoHash === p.hash && t.startPhotoUrl === p.url) || (t.endPhotoHash === p.hash && t.endPhotoUrl === p.url)));
}

/** duplicateOf: 같은 해시의 사진을 쓰는 다른 운행 */
function duplicateOf(d: FixtureDb, p: FixturePhoto): string | null {
  const t = d.trips.find(
    (o) => !isCancelled(o) && ((o.startPhotoHash === p.hash && o.startPhotoUrl !== p.url) || (o.endPhotoHash === p.hash && o.endPhotoUrl !== p.url)),
  );
  return t?.id ?? null;
}

/** 서버 extractOf + readingView. 읽는 중이면 odoAi는 null(서버는 빈 칸을 준다. client가 null로 맞춤) */
export function readingView(d: FixtureDb, p: FixturePhoto): PhotoReading {
  const s = status(p);
  const out: PhotoReading = {
    photoId: p.id,
    photoHash: p.hash,
    duplicateTripId: duplicateOf(d, p),
    takenAt: p.takenAt,
    odoAi: null,
    retakeReason: p.retakeReason ?? '',
    readStatus: s,
  };
  if (s === 'done' || s === 'skipped') out.odoAi = { ...p.odoAi };
  if (s === 'failed' || s === 'cancelled') {
    const fail = p.readError ?? { code: 'AI_FAILED', message: AI_FAILED_TEXT };
    out.odoAi = { value: null, confidence: 'low', displayRead: 'NONE', rawText: '' };
    out.extractError = fail;
    if (!out.retakeReason) out.retakeReason = fail.message;
  }
  return out;
}

/** 사진이 출발이면 이어받을 값, 도착이면 열린 운행의 출발값을 기준으로 가짜 값을 만든다 */
function mockBase(d: FixtureDb, vehicleId: string, side: PhotoSide, at: number): number | null {
  const v = d.vehicles.find((x) => x.id === vehicleId);
  if (side === 'end') {
    const open = openTripOf(vehicleId, d.trips);
    return open?.startOdo ?? v?.lastOdo ?? null;
  }
  // 출발: 앞 운행이 열려 있거나 도착값이 비었으면 그 출발값 + 조금(닫을 때 거리가 0이 되지 않게)
  const open = openTripOf(vehicleId, d.trips);
  if (open?.startOdo != null) return open.startOdo + 132;
  const last = lastArrived(vehicleId, at, d.trips);
  if (last && last.endOdo == null && last.startOdo != null) return last.startOdo + 96;
  return v?.lastOdo ?? null;
}

/** ?mock= 값에 따른 판독 결과와 걸리는 시간 */
function mockOutcome(mode: string, side: PhotoSide, base: number | null): { delayMs: number; final: NonNullable<FixturePhoto['final']> } {
  const delayMs = fx.mockReadDelayMs(mode);
  if (mode === 'fail') return { delayMs, final: { status: 'failed', odoAi: null, retakeReason: AI_FAILED_TEXT, error: { code: 'AI_FAILED', message: AI_FAILED_TEXT } } };
  if (mode === 'hang') return { delayMs, final: { status: 'failed', odoAi: null, retakeReason: AI_TIMEOUT_TEXT, error: { code: 'AI_TIMEOUT', message: AI_TIMEOUT_TEXT } } };
  const r = fx.mockOdoAi(side, base);
  return { delayMs, final: { status: 'done', odoAi: r.odoAi, retakeReason: r.retakeReason, error: null } };
}

/**
 * 판독이 끝나면 그 사진이 붙은 운행마다 값을 채우고 다시 판정한다(FR-109, 서버 applyReading).
 * 사람이 먼저 넣은 값은 덮어쓰지 않고 odoAi만 채운다. 출발값이 채워지면 앞 운행을 닫는다.
 */
function applyReading(d: FixtureDb, p: FixturePhoto, at: number) {
  const { val, reading } = photoValue(p);
  const ids = d.trips
    .filter((t) => !isCancelled(t) && ((t.startPhotoHash === p.hash && t.startPhotoUrl === p.url) || (t.endPhotoHash === p.hash && t.endPhotoUrl === p.url)))
    .map((t) => t.id);
  for (const id of ids) {
    let t = findTrip(d, id);
    let filledStart = false;
    if (t.startPhotoHash === p.hash && t.startPhotoUrl === p.url) {
      t.odoAi = { ...t.odoAi, start: photoAi(p) };
      t.startReading = reading;
      if (t.startOdo == null && val != null) {
        t.startOdo = val;
        filledStart = true;
      }
    }
    if (t.endPhotoHash === p.hash && t.endPhotoUrl === p.url) {
      t.odoAi = { ...t.odoAi, end: photoAi(p) };
      t.endReading = reading;
      if (t.endOdo == null && val != null && t.endedAt) t.endOdo = val;
    }
    const hadReversed = t.checks.some((c) => c.code === 'ODO_REVERSED');
    replaceTrip(d, t);
    if (filledStart) closePrevious(d, t, at);
    t = judge(d, t, at);
    const reversed = t.checks.some((c) => c.code === 'ODO_REVERSED');
    if (reversed && !hadReversed) {
      t.organizedAt = null; // 정리하기로 다시 올림(FR-109)
      t.organizeStatus = organizeStatus(t);
    } else {
      markOrganized(t, at);
    }
    reopenIfFlagged(t);
    replaceTrip(d, t);
    rejudgeNext(d, t, at);
  }
}

function finishReading(d: FixtureDb, p: FixturePhoto, at: number) {
  const f = p.final;
  if (!f) return;
  p.readStatus = f.status;
  p.odoAi = f.odoAi ?? { value: null, confidence: 'low', displayRead: 'NONE', rawText: '' };
  p.retakeReason = f.retakeReason;
  p.readError = f.error;
  p.final = null;
  p.readyAt = null;
  applyReading(d, p, at);
}

/** 끝날 때가 된 판독을 마친다. 바뀐 것이 있으면 true(fixtures.liveTrips가 읽을 때마다 부름) */
export function settle(d: FixtureDb, at = clock()): boolean {
  let changed = false;
  for (const p of d.photos) {
    if (status(p) === 'pending' && p.readyAt != null && p.readyAt <= at) {
      finishReading(d, p, Math.min(at, p.readyAt));
      changed = true;
    }
  }
  return changed;
}
fx.setSettleHook((d) => settle(d));

function freshDb(at = clock()): FixtureDb {
  const d = fx.db();
  if (settle(d, at)) fx.commit(d);
  return d;
}

export interface FxUpload {
  url: string | null;
  hash: string;
  takenAt: string | null;
  vehicleId: string;
  side: PhotoSide;
  replaces?: string | null;
  /** HEIC처럼 읽지 않는 사진 */
  skip?: boolean;
}

/** POST /api/odometer/extract wait=false */
export function uploadOdo(input: FxUpload): PhotoReading {
  const at = clock();
  const d = freshDb(at);
  if (!trimmed(input.vehicleId)) throw badField('vehicleId', 'vehicleId 필요');
  if (input.side !== 'start' && input.side !== 'end') throw badField('side', 'side는 start 또는 end');
  if (input.replaces) cancelInDb(d, input.replaces, at);
  const p: FixturePhoto = {
    id: fx.newId('PH'),
    url: input.url,
    hash: input.hash,
    takenAt: input.takenAt,
    odoAi: { value: null, confidence: 'low', displayRead: 'NONE', rawText: '' },
    vehicleId: input.vehicleId,
    side: input.side,
    readStatus: 'pending',
    readyAt: null,
    final: null,
    retakeReason: '',
    readError: null,
    createdAt: at,
  };
  if (input.skip) {
    p.readStatus = 'skipped';
    p.retakeReason = 'HEIC 사진은 자동으로 읽지 못했습니다. 숫자를 직접 입력하거나 JPEG로 다시 올려 주세요.';
  } else {
    const { delayMs, final } = mockOutcome(fx.mockMode(), input.side, mockBase(d, input.vehicleId, input.side, at));
    p.readyAt = at + delayMs;
    p.final = final;
  }
  d.photos.push(p);
  fx.commit(d);
  return readingView(d, p);
}

/** GET /api/photos/{id}/reading */
export function getReading(photoId: string): PhotoReading {
  const d = freshDb();
  const p = d.photos.find((x) => x.id === photoId);
  if (!p) throw notFound('사진', photoId);
  return readingView(d, p);
}

function cancelInDb(d: FixtureDb, photoId: string, _at: number): ReadingCancelResult | null {
  const p = d.photos.find((x) => x.id === photoId);
  if (!p) return null;
  const kept = photoKept(d, p);
  if (status(p) !== 'pending' || kept) return { photoId, readStatus: status(p), kept };
  p.readStatus = 'cancelled';
  p.readError = { code: 'AI_FAILED', message: AI_FAILED_TEXT };
  p.retakeReason = AI_FAILED_TEXT;
  p.odoAi = { value: null, confidence: 'low', displayRead: 'NONE', rawText: '' };
  p.final = null;
  p.readyAt = null;
  return { photoId, readStatus: 'cancelled', kept: false };
}

/** POST /api/photos/{id}/reading/cancel */
export function cancelReading(photoId: string): ReadingCancelResult {
  const at = clock();
  const d = freshDb(at);
  const r = cancelInDb(d, photoId, at);
  if (!r) throw notFound('사진', photoId);
  fx.commit(d);
  return r;
}

/** 기다리는 추출(기존 extractOdometer)용: 읽는 중인 사진의 판독을 지금 끝내고 결과를 돌려준다 */
export function finishNow(photoId: string): PhotoReading {
  const d = fx.db();
  const p = d.photos.find((x) => x.id === photoId);
  if (!p) throw notFound('사진', photoId);
  if (status(p) === 'pending') {
    finishReading(d, p, clock());
    fx.commit(d);
  }
  return readingView(d, p);
}

// 시연용 가짜 판독: 사진과 상관없이 시연 영수증 r01과 같은 값(휘발유 40.06L · 단가 1,689원 · 67,661원)
const DEMO_RECEIPT: ReceiptRead = {
  isFuelReceipt: true,
  cancelOnly: false,
  fuelLiters: 40.06,
  fuelAmount: 67661,
  unitPrice: 1689,
  finalPaid: 67661,
  excluded: [],
  flags: {},
};

function demoReceiptSvg(title: string): string {
  const safe = title.replace(/[^0-9A-Za-z._-]/g, '').slice(0, 16) || 'RECEIPT';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="200" viewBox="0 0 160 200"><rect width="160" height="200" rx="12" fill="#f5f8fe" stroke="#bfd3f6"/><text x="80" y="76" font-family="sans-serif" font-size="15" font-weight="600" fill="#0b1f4d" text-anchor="middle">FUEL</text><text x="80" y="112" font-family="sans-serif" font-size="13" fill="#526174" text-anchor="middle">${safe}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function hashSeed(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

function waitAbortable(msv: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new ApiError(0, 'ABORTED', '요청을 끊었습니다'));
  if (msv <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ApiError(0, 'ABORTED', '요청을 끊었습니다'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, msv);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * POST /api/photos (side=receipt, read=1) 가짜 응답.
 * - ?mock=fail 또는 파일 이름에 fail·error·blur·unreadable → 판독 실패(receiptError)
 * - 파일 이름에 cancel → 취소 전표(cancelOnly)
 * - 파일 이름에 notfuel·not-fuel·coffee·cafe·mart → 주유 영수증 아님(isFuelReceipt: false)
 * - 그 외 → 파일 이름·크기로 정해지는 주유 영수증 판독 결과(?mock=low면 확인 플래그 추가)
 */
export async function uploadReceipt(
  file: File,
  opts: {
    vehicleId?: string;
    takenAt?: string | null;
    url?: string | null;
    hash?: string;
    signal?: AbortSignal;
    delayMs?: number;
  } = {},
): Promise<ReceiptUpload> {
  const mode = fx.mockMode();
  const delay = opts.delayMs ?? (mode === 'slow' ? 2400 : 450);
  await waitAbortable(Math.floor(delay * 0.35), opts.signal);
  const d = freshDb();
  const name = file.name || 'receipt.jpg';
  const photo: FixturePhoto = {
    id: fx.newId('PH'),
    url: opts.url ?? demoReceiptSvg(name),
    hash: opts.hash ?? `rcp-${hashSeed(`${name}:${file.size}:${file.lastModified}`)}`,
    takenAt: opts.takenAt ?? null,
    vehicleId: opts.vehicleId,
    side: 'receipt',
    odoAi: { value: null, confidence: 'low', displayRead: 'NONE', rawText: '' },
  };
  d.photos.push(photo);
  fx.commit(d);
  await waitAbortable(Math.max(0, delay - Math.floor(delay * 0.35)), opts.signal);

  if (mode === 'fail' || /(?:^|[^a-z])(fail|error|blur|unreadable)(?:[^a-z]|$)/i.test(name)) {
    return {
      photoId: photo.id,
      url: photo.url,
      takenAt: photo.takenAt,
      receiptError: { code: 'AI_FAILED', message: MSG.RCP_03 },
    };
  }
  if (/(?:^|[^a-z])cancel(?:[^a-z]|$)/i.test(name)) {
    return {
      photoId: photo.id,
      url: photo.url,
      takenAt: photo.takenAt,
      receipt: {
        isFuelReceipt: true,
        cancelOnly: true,
        fuelLiters: null,
        fuelAmount: null,
        unitPrice: null,
        finalPaid: null,
        excluded: [],
        flags: {},
      },
    };
  }
  if (/(?:^|[^a-z])(not[-_]?fuel|coffee|cafe|mart)(?:[^a-z]|$)/i.test(name)) {
    return {
      photoId: photo.id,
      url: photo.url,
      takenAt: photo.takenAt,
      receipt: {
        isFuelReceipt: false,
        cancelOnly: false,
        fuelLiters: null,
        fuelAmount: null,
        unitPrice: null,
        finalPaid: null,
        excluded: [],
        flags: {},
      },
    };
  }
  const picked = clone(DEMO_RECEIPT);
  if (mode === 'low') picked.flags = { ...picked.flags, amount: 'check' };
  return {
    photoId: photo.id,
    url: photo.url,
    takenAt: photo.takenAt,
    receipt: picked,
  };
}

// ───────────────────────── 앞 운행 닫기와 이웃 다시 판정(POL-202) ─────────────────────────

function closePrevious(d: FixtureDb, t: Trip, at: number) {
  if (!t.startPhotoHash || t.startOdo == null || isCancelled(t)) return;
  let p: Trip | null = null;
  for (const o of d.trips) {
    if (o.id === t.id || o.vehicleId !== t.vehicleId || !isOpen(o)) continue;
    if (!p || t2ms(o.startedAt) > t2ms(p.startedAt)) p = o;
  }
  if (!p) {
    const last = previousTrip(t, d.trips);
    if (last && last.endOdo == null && last.endReading !== 'pending') p = last;
  }
  if (!p) return;
  let pc: Trip = { ...p };
  const start = t2ms(t.startedAt);
  const block = (code: 'start_smaller' | 'start_not_later') => {
    pc.closeBlock = { tripId: t.id, code, startOdo: t.startOdo!, startedAt: t.startedAt };
  };
  if (pc.startOdo != null && t.startOdo < pc.startOdo) block('start_smaller');
  else if (!(start > t2ms(pc.startedAt))) block('start_not_later');
  else {
    pc.endOdo = t.startOdo;
    if (pc.endedAt == null) pc.endedAt = t.startedAt;
    pc.status = 'completed';
    pc.endOdoSource = 'next_start';
    pc.closedBy = { employeeId: t.employeeId, employeeName: t.employeeName, at: iso(at), tripId: t.id };
    pc.closeBlock = null;
    setReservation(d, pc.reservationId, 'returned', pc.id, at);
  }
  pc = judge(d, pc, at);
  reopenIfFlagged(pc);
  replaceTrip(d, pc);
}

function rejudge(d: FixtureDb, n: Trip, at: number) {
  const before = new Set(n.checks.filter((c) => c.level !== 'info').map((c) => c.code));
  const next = judge(d, n, at);
  if (next.reviewStatus === 'confirmed' && next.checks.some((c) => c.level !== 'info' && !before.has(c.code))) {
    Object.assign(next, { reviewStatus: 'unconfirmed', confirmedBy: null, confirmedAt: null });
  }
  replaceTrip(d, next);
}

function timesOverlapTrip(a: Trip, b: Trip): boolean {
  if (!a.endedAt || !b.endedAt) return false;
  const as = t2ms(a.startedAt);
  const ae = t2ms(a.endedAt);
  const bs = t2ms(b.startedAt);
  const be = t2ms(b.endedAt);
  return as < be && ae > bs;
}

function samePhotoHash(a: Trip, b: Trip): boolean {
  for (const h of [a.startPhotoHash, a.endPhotoHash]) {
    if (!h) continue;
    if (b.startPhotoHash === h || b.endPhotoHash === h) return true;
  }
  return false;
}

/** rejudgeEdited: 일시·누적거리 변경 전후로 영향받는 앞뒤·겹침·닫힘 운행을 모두 다시 판정한다 */
function rejudgeEdited(d: FixtureDb, before: Trip, after: Trip, at: number) {
  if (isRouteTrip(after)) return;
  const ids = new Set<string>();
  const collect = (ref: Trip, universe: Trip[]) => {
    const start = t2ms(ref.startedAt);
    const valuedUniverse = universe.filter((x) => x.endOdo != null);
    for (const o of universe) {
      if (
        o.id !== after.id &&
        o.employeeId === ref.employeeId &&
        isRouteTrip(o) &&
        !isCancelled(o) &&
        (timesOverlapTrip(o, ref) || o.checks.some((c) => c.code === 'TIME_OVERLAP'))
      ) {
        ids.add(o.id);
      }
      if (o.id !== after.id && !isCancelled(o) && samePhotoHash(ref, o)) ids.add(o.id);
    }
    let prev: Trip | null = null;
    let next: Trip | null = null;
    let prevValued: Trip | null = null;
    let nextValued: Trip | null = null;
    for (const o of universe) {
      if (o.id === after.id || o.vehicleId !== ref.vehicleId) continue;
      if (o.closedBy?.tripId === after.id || o.closeBlock?.tripId === after.id) ids.add(o.id);
      if (isCancelled(o)) continue;
      if (isOpen(o)) ids.add(o.id);
      if (
        !isRouteTrip(o) &&
        (timesOverlapTrip(o, ref) || o.checks.some((c) => c.code === 'TIME_OVERLAP' || c.code === 'DUPLICATE_TRIP'))
      ) {
        ids.add(o.id);
      }
      const os = t2ms(o.startedAt);
      if (os > start && (!next || os < t2ms(next.startedAt))) next = o;
      if (os < start && (!prev || os > t2ms(prev.startedAt))) prev = o;
      if (o.startOdo != null && !isRouteTrip(o) && os < start && (!prevValued || os > t2ms(prevValued.startedAt))) prevValued = o;
      if (o.startOdo != null && !isRouteTrip(o) && os > start && (!nextValued || os < t2ms(nextValued.startedAt))) nextValued = o;
      if (previousTrip(o, universe)?.id === ref.id) ids.add(o.id);
      if (previousTrip(o, valuedUniverse)?.id === ref.id) ids.add(o.id);
    }
    for (const nb of [next, prev, prevValued, nextValued, previousTrip(ref, universe), previousTrip(ref, valuedUniverse)]) {
      if (nb) ids.add(nb.id);
    }
  };

  collect(after, d.trips);
  if (before.id === after.id && (before.startedAt !== after.startedAt || (before.endedAt ?? null) !== (after.endedAt ?? null))) {
    const beforeUniverse = d.trips.map((x) => (x.id === before.id ? before : x));
    collect(before, beforeUniverse);
  }
  ids.delete(after.id);
  for (const id of ids) rejudge(d, findTrip(d, id), at);
}

/** rejudgeNext: 출발 시각 앞뒤 운행, 도착 기준 직전·다음 운행, 이 운행이 닫았거나 못 닫은 운행 */
function rejudgeNext(d: FixtureDb, t: Trip, at: number) {
  rejudgeEdited(d, t, t, at);
}

function saveNew(d: FixtureDb, t: Trip, at: number, closePrev: boolean): Trip {
  t.id = fx.newId('T');
  replaceTrip(d, t);
  if (closePrev) closePrevious(d, t, at);
  let out = judge(d, t, at);
  markOrganized(out, at);
  replaceTrip(d, out);
  rejudgeNext(d, out, at);
  out = d.trips.find((x) => x.id === out.id)!;
  return out;
}

// ───────────────────────── ?mock= 의 "그사이" 흉내 ─────────────────────────

/** race-open: 화면이 미리 본 뒤 다른 사람이 같은 차로 출발함(실제로 열린 운행을 하나 만든다) */
function raceOpen(d: FixtureDb, vehicleId: string, employeeId: string, at: number) {
  if (openTripOf(vehicleId, d.trips, employeeId)) return;
  const v = d.vehicles.find((x) => x.id === vehicleId);
  const other = d.employees.find((e) => e.id !== employeeId && e.id !== 'E06');
  if (!v || !other || v.kind !== 'corporate') return;
  const startedAt = iso(Math.floor((at - 20 * 60_000) / 60_000) * 60_000);
  const t: Trip = {
    ...fx.emptyTrip(),
    id: fx.newId('T'),
    status: 'in_use',
    vehicleId: v.id,
    kind: v.kind,
    plateNo: v.plateNo,
    model: v.model,
    employeeId: other.id,
    employeeName: other.name,
    department: other.department,
    origin: '본사',
    startedAt,
    startOdo: v.lastOdo,
    startOdoSource: 'carried',
    startPhotoPolicy: 'conditional',
    startPhotoConditions: [],
    conditionalHours: settingsWithDefaults(d.adminSettings).conditionalHours,
    returnDate: kstDay(at),
  };
  replaceTrip(d, judge(d, t, at));
}

/** race-photo: 직전 도착 뒤 다른 사람의 예약이 기록 없이 지나감(⑤ unrecorded_reservation을 만든다) */
function racePhoto(d: FixtureDb, vehicleId: string, employeeId: string, at: number) {
  const v = d.vehicles.find((x) => x.id === vehicleId);
  const other = d.employees.find((e) => e.id !== employeeId && e.id !== 'E06');
  if (!v || !other) return;
  const last = lastArrived(vehicleId, at, d.trips);
  const from = last?.endedAt ? t2ms(last.endedAt) : at - 3 * HOUR;
  const s = Math.max(from + 5 * 60_000, at - 2 * HOUR);
  const e = at - 5 * 60_000;
  if (e - s < 10 * 60_000) return;
  d.reservations.push({
    id: fx.newId('R'),
    vehicleId: v.id,
    plateNo: v.plateNo,
    model: v.model,
    employeeId: other.id,
    employeeName: other.name,
    department: other.department,
    startAt: iso(Math.floor(s / 60_000) * 60_000),
    endAt: iso(Math.floor(e / 60_000) * 60_000),
    destination: '',
    usage: 'general',
    projectCode: '',
    status: 'active',
    tripId: null,
    cancelReason: null,
    updatedAt: iso(at),
  });
}

// ───────────────────────── 출발 사진 판단 ─────────────────────────

/** GET /api/vehicles/{id}/start-check */
export function getStartCheck(vehicleId: string, employeeId = '', atIso?: string): StartCheck {
  const now = clock();
  const d = freshDb(now);
  const v = d.vehicles.find((x) => x.id === vehicleId && !x.deletedAt);
  if (!v) throw notFound('차량', vehicleId);
  const at = atIso ? t2ms(atIso) : now;
  if (Number.isNaN(at)) throw badField('at', `at 형식 오류: ${atIso}`);
  return clone(startCheck(v, employeeId, at, world(d, now)));
}

// ───────────────────────── 출발·도착·다녀온 기록 ─────────────────────────

type StartLike = Omit<TripStartInput, 'startOdo'> & { startOdo?: number | null };

function buildStart(d: FixtureDb, input: StartLike, at: number, oneShot: boolean): { t: Trip; res: Reservation | null } {
  if (!trimmed(input.vehicleId)) throw badField('vehicleId', 'vehicleId 필요');
  if (!trimmed(input.employeeId)) throw badField('employeeId', 'employeeId 필요');
  if (input.startOdo != null && input.startOdo < 0) throw badField('startOdo', '누적거리는 0 이상');
  const v = d.vehicles.find((x) => x.id === input.vehicleId);
  if (!v || v.deletedAt) throw badField('vehicleId', `차량 ${input.vehicleId} 없음`);
  const emp = d.employees.find((e) => e.id === input.employeeId);
  if (!emp) throw badField('employeeId', `사원 ${input.employeeId} 없음`);
  if (v.kind === 'personal' && v.ownerEmployeeId && v.ownerEmployeeId !== emp.id) {
    throw new ApiError(403, 'PERSONAL_NOT_OWNER', '다른 사람의 개인차량입니다. 내 차를 골라 주세요.', { field: 'vehicleId' });
  }
  const usage = input.usage || 'general';
  if (usage !== 'general' && usage !== 'commute') throw badField('usage', 'usage는 general 또는 commute');
  const startedAt = editedTime('startedAt', input.startedAt, at);
  if (!oneShot) {
    const mine = d.trips.find((t) => t.employeeId === emp.id && isOpen(t));
    if (mine) throw new ApiError(409, 'VEHICLE_IN_USE', `이미 운행 중인 차량(${mine.model} ${mine.plateNo})이 있습니다. 도착을 기록하거나 취소해 주세요`);
  }

  const project = d.projects.find((p) => p.code === trimmed(input.projectCode));
  let t: Trip = {
    ...fx.emptyTrip(),
    id: '',
    status: 'in_use',
    vehicleId: v.id,
    kind: v.kind,
    plateNo: v.plateNo,
    model: v.model,
    employeeId: emp.id,
    employeeName: emp.name,
    department: emp.department,
    projectCode: trimmed(input.projectCode),
    projectName: trimmed(input.projectName) || project?.name || '',
    // 서버와 같음: 빈 출발지는 그 차(없으면 회사 전체)에서 가장 많이 쓴 출발지
    origin: trimmed(input.origin) || usualOrigin(v.id, d.trips, d.vehicles),
    originLat: input.originLat ?? null,
    originLng: input.originLng ?? null,
    startedAt: iso(startedAt),
    manualReason: trimmed(input.manualReason),
    usage,
    reviewStatus: 'unconfirmed',
    startEntryMs: entryMs(input.startEntryMs),
    stops: [],
    fuels: [],
    startPhotoConditions: [],
    returnDateHistory: [],
    edits: [],
    startOdoSource: 'manual',
    startReading: '',
    endReading: '',
    endOdoSource: '',
    closedBy: null,
    closeBlock: null,
    objection: null,
    supplementedAt: null,
    organizedAt: null,
    startOdoCarried: null,
    conditionalHours: 0,
  };

  // POL-201을 저장 안에서 다시(POL-212). 정책과 조건을 운행에 남긴다(POL-208)
  const check = startCheck(v, emp.id, startedAt, world(d, at));
  let conds = check.conditions.map((c) => c.code);
  if (v.kind === 'corporate') {
    t.startPhotoPolicy = check.policy;
    t.conditionalHours = check.conditionalHours;
  }
  if (trimmed(input.startPhotoId)) {
    const ph = findPhoto(d, input.startPhotoId, 'startPhotoId');
    const { val, reading } = photoValue(ph);
    t = {
      ...t,
      startPhotoUrl: ph.url ?? 'data:,',
      startPhotoHash: ph.hash,
      startPhotoTakenAt: ph.takenAt,
      odoAi: { start: photoAi(ph), end: null },
      startReading: reading,
      startOdoSource: 'photo',
      startOdo: input.startOdo != null ? input.startOdo : val,
    };
    if (conds.length === 0 && v.kind === 'corporate') conds = ['user_opened'];
  } else if (input.startOdo != null) {
    if (!t.manualReason && !oneShot) throw badField('manualReason', '출발 사진이 없으면 사유가 필요합니다');
    t.startOdo = input.startOdo;
    t.startOdoSource = 'manual';
    if (oneShot && !t.manualReason && check.carriedOdo != null && check.prevTrip == null) {
      if (check.carriedOdo === input.startOdo && !check.photoRequired) t.startOdoSource = 'carried';
      else if (check.carriedOdo !== input.startOdo) t.startOdoCarried = check.carriedOdo;
    }
  } else {
    if (v.kind !== 'corporate') throw badField('startOdo', 'startOdo 필요');
    const open = check.prevTrip?.open === true;
    if (oneShot && (open || check.photoRequired)) {
      const message = open ? MSG.V2_31(check.prevTrip!.employeeName, mdHm(check.prevTrip!.startedAt)) : MSG.V2_32;
      throw new ApiError(409, 'START_ODO_REQUIRED', message, { field: 'startOdo', prevTrip: check.prevTrip, conditions: check.conditions });
    }
    if (open) throw new ApiError(409, 'PREV_TRIP_OPEN', MSG.V2_02(check.prevTrip!.employeeName, mdHm(check.prevTrip!.startedAt)), { prevTrip: check.prevTrip });
    if (check.photoRequired || check.carriedOdo == null) {
      throw new ApiError(409, 'START_PHOTO_REQUIRED', check.conditions[0]?.message ?? MSG.V2_03, { conditions: check.conditions });
    }
    t.startOdo = check.carriedOdo;
    t.startOdoSource = 'carried';
  }
  if (v.kind === 'corporate') t.startPhotoConditions = conds;

  // 예약: 보낸 id, 없으면 지금을 덮는 내 예약(다녀온 기록은 자동으로 잇지 않음)
  let res: Reservation | null = null;
  if (trimmed(input.reservationId)) {
    res = d.reservations.find((r) => r.id === input.reservationId) ?? null;
    if (!res) throw badField('reservationId', `예약 ${input.reservationId} 없음`);
  } else if (!oneShot) {
    res = ownReservation(v.id, emp.id, startedAt, d.reservations);
  }
  t.reservationId = res?.id ?? null;

  // 돌아오는 날(FR-121)
  const startDay = kstDay(startedAt);
  t.returnDate = startDay;
  if (res && !oneShot) {
    const endDay = kstDay(t2ms(res.endAt));
    if (endDay >= startDay) t.returnDate = endDay;
  }
  if (trimmed(input.returnDate)) {
    const day = parseDay('returnDate', input.returnDate!);
    if (day < startDay) throw badField('returnDate', '돌아오는 날은 출발한 날보다 앞일 수 없습니다');
    t.returnDate = day;
  }
  return { t, res };
}

function entryMs(v: number | null | undefined): number | null {
  if (v == null || Number.isNaN(v) || v < 0 || v > 864e6) return null;
  return Math.round(v);
}

type EndLike = Omit<TripEndInput, 'startOdo' | 'employeeId'> & { stops?: string[]; fuels?: Fuel[] };

/** applyEnd: 도착 절반을 붙인다(상태 completed). 사진이 있으면 값은 생략 가능(FR-106) */
function applyEnd(d: FixtureDb, t0: Trip, input: EndLike, endedAt: number): Trip {
  let t = { ...t0 };
  const hasPhoto = !!trimmed(input.endPhotoId);
  if (input.endOdo == null && !hasPhoto) throw badField('endOdo', 'endOdo 필요');
  if (input.endOdo != null && input.endOdo < 0) throw badField('endOdo', '누적거리는 0 이상');
  if (input.endOdo != null) endBelowStartBlocked(t, input.endOdo);
  const costs: [string, number | undefined][] = [
    ['tollCost', input.tollCost],
    ['parkingCost', input.parkingCost],
    ['dailyAllowance', input.dailyAllowance],
    ['holidayPay', input.holidayPay],
    ['etcCost', input.etcCost],
  ];
  for (const [f, n] of costs) if ((n ?? 0) < 0) throw badField(f, `${f}는 0 이상`);
  let fuels: Fuel[];
  if (input.fuels != null) fuels = checkFuels(d, input.fuels, (i) => `fuels[${i}].`);
  else if (input.fuel != null) fuels = checkFuels(d, [input.fuel], () => 'fuel.');
  else fuels = fuelList(t); // 운행 중에 넣은 주유(FR-123)
  if (input.stops != null) checkStops(input.stops);
  let endOdo = input.endOdo ?? null;
  if (hasPhoto) {
    const ph = findPhoto(d, input.endPhotoId, 'endPhotoId');
    if (t.startPhotoHash && t.startPhotoHash === ph.hash) throw new ApiError(400, 'SAME_PHOTO', '출발과 같은 사진입니다');
    const { val, reading } = photoValue(ph);
    t = { ...t, endPhotoUrl: ph.url ?? 'data:,', endPhotoHash: ph.hash, endPhotoTakenAt: ph.takenAt, odoAi: { ...t.odoAi, end: photoAi(ph) }, endReading: reading };
    if (endOdo == null) endOdo = val;
  }
  const end = Math.floor(endedAt / 1000) * 1000;
  if (!(end > t2ms(t.startedAt))) throw badField('endedAt', '도착 시각이 출발 시각보다 늦어야 합니다', 'TIME_REVERSED');
  t.endedAt = iso(end);
  t.endOdo = endOdo;
  t.endOdoSource = hasPhoto ? 'photo' : 'manual';
  t.destination = trimmed(input.destination);
  t.destinationLat = input.destinationLat ?? null;
  t.destinationLng = input.destinationLng ?? null;
  t = withFuels(t, fuels);
  t.endPhotoMissingReason = t.endPhotoHash ? '' : trimmed(input.endPhotoMissingReason);
  if (input.stops != null) t = withStops(t, input.stops);
  else if (trimmed(input.waypoint)) t = { ...withStops(t, splitStops(input.waypoint)), waypoint: trimmed(input.waypoint) };
  else t = withStops(t, stopList(t));
  t.docNo = trimmed(input.docNo);
  t.accountTitle = trimmed(input.accountTitle);
  t.tripType = trimmed(input.tripType);
  t.clientName = trimmed(input.clientName);
  t.expenseAccount = trimmed(input.expenseAccount);
  t.memo = trimmed(input.memo);
  if (trimmed(input.purpose)) t.purpose = trimmed(input.purpose);
  if (!t.accountTitle) t.accountTitle = t.expenseAccount ?? '';
  t.tollCost = input.tollCost ?? 0;
  t.parkingCost = input.parkingCost ?? 0;
  t.dailyAllowance = input.dailyAllowance ?? 0;
  t.holidayPay = input.holidayPay ?? 0;
  t.etcCost = input.etcCost ?? 0;
  t.endEntryMs = entryMs(input.endEntryMs);
  t.status = 'completed';
  return t;
}

/** 같은 요청 ID로 저장된 운행이 있으면 그 운행(서버는 첫 응답을 그대로 돌려줌) */
function replay(d: FixtureDb, requestId: string | undefined): Trip | null {
  if (!requestId) return null;
  const id = d.requests[requestId];
  const t = id ? d.trips.find((x) => x.id === id) : undefined;
  return t ? view(d, t) : null;
}

/** POST /api/trips/start */
export function startTrip(input: TripStartInput, requestId: string): Trip {
  const at = clock();
  const d = freshDb(at);
  const again = replay(d, requestId);
  if (again) return again;
  const mode = fx.mockMode();
  const carried = !trimmed(input.startPhotoId) && input.startOdo == null;
  if (carried && mode === 'race-open') raceOpen(d, input.vehicleId, input.employeeId, at);
  if (carried && mode === 'race-photo') racePhoto(d, input.vehicleId, input.employeeId, at);
  let built: { t: Trip; res: Reservation | null };
  try {
    built = buildStart(d, input, at, false);
  } catch (err) {
    if (mode === 'race-open' || mode === 'race-photo') fx.commit(d); // 그사이 생긴 일은 남는다
    throw err;
  }
  const t = saveNew(d, built.t, at, true);
  if (built.res) setReservation(d, built.res.id, 'in_use', t.id, at);
  d.requests[requestId] = t.id;
  fx.commit(d);
  return view(d, t, at);
}

/** POST /api/trips/{id}/end */
export function endTrip(id: string, input: TripEndInput, requestId: string): Trip {
  const at = clock();
  const d = freshDb(at);
  const again = replay(d, requestId);
  if (again) return again;
  if (input.startOdo != null && input.startOdo < 0) throw badField('startOdo', '누적거리는 0 이상');
  let t = findTrip(d, id);
  if (trimmed(input.employeeId) && input.employeeId !== t.employeeId) throw notOwner('본인 운행만 도착을 기록할 수 있습니다');
  if (isCancelled(t)) throw badField('status', '취소된 운행입니다');
  if (t.endedAt) throw badField('status', '이미 도착을 기록한 운행입니다');
  const endedAt = editedTime('endedAt', input.endedAt, at);
  if (input.startOdo != null && correctStart(t, input.startOdo)) addEdit(t, t.employeeId, 'driver', at, ['startOdo']);
  if (input.usage != null && input.usage !== 'general' && input.usage !== 'commute') throw badField('usage', 'usage는 general 또는 commute');
  t = applyEnd(d, t, input, endedAt);
  applyWhere(t, input);
  t = judge(d, t, at);
  markOrganized(t, at);
  reopenIfFlagged(t);
  replaceTrip(d, t);
  rejudgeNext(d, t, at);
  setReservation(d, t.reservationId, 'returned', t.id, at);
  d.requests[requestId] = t.id;
  fx.commit(d);
  return view(d, d.trips.find((x) => x.id === id)!, at);
}

/** 도착 2단계·미입력 기록에서 보낸 출발지·사용 구분·방문 목적·프로젝트(보낸 칸만). 바뀐 칸 이름을 돌려준다 */
function applyWhere(t: Trip, w: { origin?: string; usage?: Trip['usage']; purpose?: string; projectCode?: string; projectName?: string }): string[] {
  const fields: string[] = [];
  if (w.origin != null && trimmed(w.origin) !== t.origin) {
    t.origin = trimmed(w.origin);
    fields.push('origin');
  }
  if (w.usage != null && w.usage !== t.usage) {
    t.usage = w.usage;
    fields.push('usage');
  }
  if (w.purpose != null && trimmed(w.purpose) !== (t.purpose ?? '')) {
    t.purpose = trimmed(w.purpose);
    fields.push('purpose');
  }
  if (w.projectCode != null && trimmed(w.projectCode) !== t.projectCode) {
    t.projectCode = trimmed(w.projectCode);
    t.projectName = trimmed(w.projectName);
    fields.push('project');
  }
  return fields;
}

/** GET /api/vehicles(가짜 데이터): 서버처럼 법인차에 법정 알림(legalAlert)을 붙인다. 기한 지난 것이 먼저, 같으면 남은 날이 적은 것 */
export function withVehicleLegalAlerts(list: Vehicle[], today: string): Vehicle[] {
  const corp = list.filter((v) => v.kind === 'corporate' && !v.deletedAt);
  const best = new Map<string, { alert: NonNullable<Vehicle['legalAlert']>; rem: number }>();
  for (const a of fixtureLegalAlertsSync(corp, today)) {
    if (!a.dueAt || (a.kind !== 'inspection' && a.kind !== 'insurance')) continue;
    const rem = a.remainingDays ?? 0;
    const expired = a.level === 'mismatch' || rem < 0 || (a.kind === 'insurance' && rem <= 0);
    const alert = { level: expired ? 'overdue' : 'due', kind: a.kind, label: a.kind === 'inspection' ? '정기검사' : '의무보험', date: a.dueAt, expired } as const;
    const cur = best.get(a.vehicleId);
    if (!cur || (alert.expired && !cur.alert.expired) || (alert.expired === cur.alert.expired && rem < cur.rem)) best.set(a.vehicleId, { alert, rem });
  }
  return list.map((v) => {
    const b = best.get(v.id);
    return b ? { ...v, legalAlert: b.alert } : v;
  });
}

/** POST /api/trips (다녀온 기록). 앞 운행은 닫지 않는다(POL-214) */
export function createQuickTrip(input: QuickTripInput, requestId: string): Trip {
  const at = clock();
  const d = freshDb(at);
  const again = replay(d, requestId);
  if (again) return again;
  const mode = fx.mockMode();
  const carried = !trimmed(input.startPhotoId) && input.startOdo == null;
  if (carried && mode === 'race-open') raceOpen(d, input.vehicleId, input.employeeId, at);
  if (carried && mode === 'race-photo') racePhoto(d, input.vehicleId, input.employeeId, at);
  let t: Trip;
  let res: Reservation | null;
  try {
    ({ t, res } = buildStart(d, input, at, true));
  } catch (err) {
    if (mode === 'race-open' || mode === 'race-photo') fx.commit(d);
    throw err;
  }
  const endedAt = editedTime('endedAt', input.endedAt, at);
  t = applyEnd(d, t, input, endedAt);
  t = saveNew(d, t, at, false);
  if (res) setReservation(d, res.id, 'returned', t.id, at);
  d.requests[requestId] = t.id;
  fx.commit(d);
  return view(d, t, at);
}

/** 기존 운행의 선택적 startedAt / endedAt 수정을 검증하고 바뀐 필드 목록을 돌려준다(서버 applyTripTimes와 동일) */
function applyTripTimes(
  d: FixtureDb,
  t: Trip,
  inStart: string | undefined,
  inEnd: string | undefined,
  at: number,
  openEndConflict: boolean,
  checkNextStart: boolean,
): string[] {
  if (inStart === undefined && inEnd === undefined) return [];
  let start = Math.floor(t2ms(t.startedAt) / 1000) * 1000;
  let startChanged = false;
  if (inStart !== undefined) {
    if (!trimmed(inStart)) throw badField('startedAt', 'startedAt 형식 오류(ISO 8601)');
    const st = editedTime('startedAt', inStart, at);
    const stSec = Math.floor(st / 1000) * 1000;
    if (stSec !== start) {
      start = stSec;
      startChanged = true;
    }
  }

  const hasEnd = Boolean(t.endedAt);
  let end = hasEnd ? Math.floor(t2ms(t.endedAt) / 1000) * 1000 : Number.NaN;
  let endChanged = false;
  if (inEnd !== undefined) {
    if (!hasEnd) {
      if (openEndConflict) throw new ApiError(409, 'TRIP_NOT_ENDED', '도착을 기록한 뒤에 도착 일시를 고칠 수 있습니다');
      throw badField('endedAt', '운행 중인 운행은 endedAt을 정할 수 없습니다');
    }
    if (!trimmed(inEnd)) throw badField('endedAt', 'endedAt 형식 오류(ISO 8601)');
    const parsed = t2ms(inEnd);
    if (Number.isNaN(parsed)) throw badField('endedAt', 'endedAt 형식 오류(ISO 8601)');
    const etSec = Math.floor(parsed / 1000) * 1000;
    if (etSec !== end) {
      end = etSec;
      endChanged = true;
    }
  }

  if (hasEnd && !(end > start)) {
    const field = inEnd === undefined && inStart !== undefined ? 'startedAt' : 'endedAt';
    throw badField(field, '도착 시각이 출발 시각보다 늦어야 합니다', 'TIME_REVERSED');
  }
  if (checkNextStart && hasEnd && endSource(t) === 'next_start' && t.closedBy?.tripId) {
    const next = d.trips.find((o) => o.id === t.closedBy!.tripId && !isCancelled(o));
    if (next && end > Math.floor(t2ms(next.startedAt) / 1000) * 1000) {
      throw badField('endedAt', MSG.V2_61(mdHm(next.startedAt)), 'END_AFTER_NEXT_START');
    }
  }
  if (inEnd !== undefined && end > at + FUTURE_SLACK_MS) {
    throw badField('endedAt', '현재 시각보다 10분 넘게 뒤인 시각은 입력할 수 없습니다', 'TIME_IN_FUTURE');
  }

  if (!hasEnd && startChanged && t.returnDate && t.returnDate < kstDay(start)) {
    t.returnDate = kstDay(start);
  }
  const fields: string[] = [];
  if (startChanged) {
    t.startedAt = iso(start);
    fields.push('startedAt');
  }
  if (endChanged) {
    t.endedAt = iso(end);
    fields.push('endedAt');
  }
  return fields;
}

/** PATCH /api/trips/{id} (운행 중 들른 곳·주유·돌아오는 날 및 출발·도착 일시 수정) */
export function patchTripDriver(id: string, input: TripDriverPatch): Trip {
  const at = clock();
  const d = freshDb(at);
  const emp = trimmed(input.employeeId);
  if (!emp) throw badField('employeeId', 'employeeId 필요');
  let t = findTrip(d, id);
  if (t.employeeId !== emp) throw notOwner('본인 운행만 바꿀 수 있습니다');
  if (isCancelled(t)) throw badField('status', '취소된 운행입니다');
  const before = { ...t };
  const timeFields = applyTripTimes(d, t, input.startedAt, input.endedAt, at, true, true);
  const fields: string[] = [];
  if (input.stops != null) {
    checkStops(input.stops);
    t = withStops(t, input.stops);
    fields.push('stops');
  }
  if (input.fuels != null) {
    t = withFuels(t, checkFuels(d, input.fuels, (i) => `fuels[${i}].`));
    fields.push('fuels');
  }
  if (input.returnDate != null) {
    if (!isOpen(t)) throw new ApiError(409, 'TRIP_NOT_OPEN', '운행 중일 때만 돌아오는 날을 바꿀 수 있습니다');
    const day = parseDay('returnDate', input.returnDate);
    if (day < kstDay(at)) throw new ApiError(400, 'RETURN_DATE_PAST', '돌아오는 날은 오늘보다 앞일 수 없습니다', { field: 'returnDate' });
    if (day < kstDay(t2ms(t.startedAt))) throw badField('returnDate', '돌아오는 날은 출발한 날보다 앞일 수 없습니다');
    const from = returnDay(t, d.reservations);
    if (from !== day) {
      t.returnDate = day;
      t.returnDateHistory = [...(t.returnDateHistory ?? []), { from, to: day, at: iso(at), employeeId: emp }];
      fields.push('returnDate');
    }
  }
  if (t.endedAt) addEdit(t, emp, 'driver', at, [...timeFields, ...fields]);
  else addEdit(t, emp, 'driver', at, timeFields);
  t = judge(d, t, at);
  markOrganized(t, at);
  reopenIfFlagged(t);
  replaceTrip(d, t);
  rejudgeEdited(d, before, t, at);
  fx.commit(d);
  return view(d, d.trips.find((x) => x.id === id)!, at);
}

/** POST /api/trips/{id}/cancel. 앞 운행을 닫은 운행을 취소하면 앞 운행에 CLOSING_TRIP_CANCELLED */
export function cancelTrip(id: string, employeeId: string, reason = ''): Trip {
  const at = clock();
  const d = freshDb(at);
  const t = findTrip(d, id);
  if (trimmed(employeeId) && employeeId !== t.employeeId) throw notOwner('본인 운행만 취소할 수 있습니다');
  if (isCancelled(t)) return view(d, t, at);
  if (t.endedAt) throw badField('status', '도착을 기록한 운행은 취소할 수 없습니다');
  t.status = 'cancelled';
  t.cancelReason = reason;
  t.organizeStatus = '';
  replaceTrip(d, t);
  if (t.reservationId) setReservation(d, t.reservationId, 'active', null, at);
  rejudgeNext(d, t, at);
  fx.commit(d);
  return view(d, d.trips.find((x) => x.id === id)!, at);
}

/** PATCH /api/admin/trips/{id}: 누적 주행거리와 출발·도착 일시 수정(이어받은 출발값을 고치면 처음 값을 남긴다) */
export function adminPatchTrip(id: string, input: TripPatchInput, adminId: string): Trip {
  const at = clock();
  const d = freshDb(at);
  let t = findTrip(d, id);
  if (isCancelled(t)) throw badField('status', '취소된 운행입니다');
  const before = { ...t };
  const hasOdoInput = input.startOdo != null || input.endOdo != null;
  const hasTimeInput = input.startedAt !== undefined || input.endedAt !== undefined;
  if (!hasOdoInput && !hasTimeInput) {
    if (isRouteTrip(t)) throw routeNoOdo('startOdo');
    throw badField('startOdo', 'startOdo 필요');
  }
  const fields: string[] = [];
  if (hasOdoInput) {
    if (input.startOdo == null) throw badField('startOdo', 'startOdo 필요');
    if (input.startOdo < 0) throw badField('startOdo', '누적거리는 0 이상');
    if (input.endOdo != null && input.endOdo < 0) throw badField('endOdo', '누적거리는 0 이상');
    if (isRouteTrip(t)) throw routeNoOdo('startOdo'); // 서버 adminPatchTrip과 같은 자리(POL-206)
    if (t.endedAt && input.endOdo == null) throw badField('endOdo', '도착한 운행은 endOdo가 필요합니다');
    if (!t.endedAt && input.endOdo != null) throw badField('endOdo', '운행 중인 운행은 endOdo를 정할 수 없습니다');
    if (correctStart(t, input.startOdo)) fields.push('startOdo');
    if ((t.endOdo ?? null) !== (input.endOdo ?? null)) {
      fields.push('endOdo');
      if (t.endOdo == null) t.endOdoSource = 'admin';
    }
    if (input.endOdo != null) t.endOdo = input.endOdo;
  }
  if (hasTimeInput) {
    fields.push(...applyTripTimes(d, t, input.startedAt, input.endedAt, at, false, false));
  }
  addEdit(t, adminId, 'admin', at, fields);
  t = judge(d, t, at);
  Object.assign(t, { reviewStatus: 'unconfirmed', confirmedBy: null, confirmedAt: null });
  replaceTrip(d, t);
  rejudgeEdited(d, before, t, at);
  fx.commit(d);
  return view(d, d.trips.find((x) => x.id === id)!, at);
}

// ───────────────────────── 정리하기·보완·담당자 닫기 ─────────────────────────

function suggestDestination(d: FixtureDb, t: Trip): string {
  if (t.reservationId) {
    const r = d.reservations.find((x) => x.id === t.reservationId);
    if (r && trimmed(r.destination)) return trimmed(r.destination);
  }
  const start = t2ms(t.startedAt);
  let best = '';
  let bestAt = 0;
  for (const o of d.trips) {
    if (o.id === t.id || o.employeeId !== t.employeeId || isCancelled(o) || !trimmed(o.destination)) continue;
    const os = t2ms(o.startedAt);
    if (os < start && (!best || os > bestAt)) {
      best = trimmed(o.destination);
      bestAt = os;
    }
  }
  return best;
}

/** GET /api/trips/organize */
export function listOrganize(employeeId: string): OrganizeList {
  const at = clock();
  const d = freshDb(at);
  const emp = trimmed(employeeId);
  if (!emp) throw badField('employeeId', 'employeeId 필요');
  const pending: OrganizeTrip[] = [];
  const supplement: Trip[] = [];
  for (const t of d.trips) {
    if (t.employeeId !== emp || isCancelled(t)) continue;
    const v = view(d, t, at);
    if (v.needsSupplement) supplement.push(v);
    else if (v.organizeStatus === 'pending' || (v.organizeStatus === 'in_use' && v.startOdo == null)) pending.push({ ...v, suggestedDestination: suggestDestination(d, v) });
  }
  const key = (t: Trip): [number, number] => (t.endedAt ? [0, t2ms(t.endedAt)] : [1, t2ms(t.startedAt)]);
  pending.sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
  supplement.sort((a, b) => t2ms(b.startedAt) - t2ms(a.startedAt));
  return { pending, supplement, count: pending.length, oldestEndedAt: pending.find((p) => p.endedAt)?.endedAt ?? null };
}

function organizeOne(d: FixtureDb, emp: string, it: OrganizeItem, at: number): Trip {
  let t = findTrip(d, it.tripId);
  if (t.employeeId !== emp) throw notOwner('본인 운행만 정리할 수 있습니다');
  if (isCancelled(t)) throw badField('status', '취소된 운행입니다');
  if (it.startOdo != null && it.startOdo < 0) throw badField('startOdo', '누적거리는 0 이상');
  if (it.endOdo != null && it.endOdo < 0) throw badField('endOdo', '누적거리는 0 이상');
  if (isRouteTrip(t) && it.startOdo != null) throw routeNoOdo('startOdo');
  if (isRouteTrip(t) && it.endOdo != null) throw routeNoOdo('endOdo');
  const before = { ...t };
  const fields: string[] = [];
  // 담당자 요청 한 건 채우기: 다시 올린 계기판 사진을 붙인다(숫자를 따로 안 보내면 사진에서 읽은 값)
  if (trimmed(it.startPhotoId) && !isRouteTrip(t)) {
    const ph = findPhoto(d, it.startPhotoId, 'startPhotoId');
    const { val, reading } = photoValue(ph);
    t = { ...t, startPhotoUrl: ph.url ?? 'data:,', startPhotoHash: ph.hash, startPhotoTakenAt: ph.takenAt, odoAi: { start: photoAi(ph), end: t.odoAi?.end ?? null }, startReading: reading, startOdoSource: 'photo' };
    if (it.startOdo == null && val != null) it = { ...it, startOdo: val };
    fields.push('startPhoto');
  }
  if (trimmed(it.endPhotoId) && t.endedAt && !isRouteTrip(t)) {
    const ph = findPhoto(d, it.endPhotoId, 'endPhotoId');
    const { val, reading } = photoValue(ph);
    t = { ...t, endPhotoUrl: ph.url ?? 'data:,', endPhotoHash: ph.hash, endPhotoTakenAt: ph.takenAt, odoAi: { start: t.odoAi?.start ?? null, end: photoAi(ph) }, endReading: reading, endPhotoMissingReason: '' };
    if (it.endOdo == null && val != null) it = { ...it, endOdo: val };
    fields.push('endPhoto');
  }
  const startBefore = t.startOdo;
  if (it.startOdo != null && correctStart(t, it.startOdo)) fields.push('startOdo');
  if (it.endOdo != null) {
    if (!t.endedAt) throw new ApiError(409, 'TRIP_NOT_ENDED', '도착을 기록한 뒤에 도착값을 넣을 수 있습니다');
    const src = endSource(t);
    if ((src === 'next_start' || src === 'admin') && t.endOdo !== it.endOdo) {
      throw new ApiError(409, 'END_LOCKED', '다음 운행 출발값이나 담당자가 마무리한 도착값은 바꿀 수 없습니다');
    }
    endBelowStartBlocked(t, it.endOdo);
    if (t.endOdo !== it.endOdo) {
      fields.push('endOdo');
      t.endOdo = it.endOdo;
      if (src !== 'next_start' && src !== 'admin') t.endOdoSource = t.endPhotoHash ? 'photo' : 'manual';
    }
  } else if (it.startOdo != null && t.endOdo != null && startBefore !== t.startOdo) {
    endBelowStartBlocked(t, t.endOdo);
  }
  fields.push(...applyTripTimes(d, t, it.startedAt, it.endedAt, at, true, true));
  // 서버와 같음: 정말 바뀐 칸만 고친 것으로 센다(그대로 보낸 도착지로 요청이 닫히지 않게)
  if (it.destination != null && trimmed(it.destination) !== trimmed(t.destination)) {
    t.destination = trimmed(it.destination);
    fields.push('destination');
  }
  if (it.stops != null) {
    checkStops(it.stops);
    const was = stopList(t).join('\u0000');
    t = withStops(t, it.stops);
    if (stopList(t).join('\u0000') !== was) fields.push('stops');
  }
  if (it.usage != null && it.usage !== 'general' && it.usage !== 'commute') throw badField('usage', 'usage는 general 또는 commute');
  fields.push(...applyWhere(t, it));
  if (it.fuels != null) {
    t = withFuels(t, checkFuels(d, it.fuels, (i) => `fuels[${i}].`));
    fields.push('fuels');
  }
  const reply = trimmed(it.reply);
  if ([...reply].length > 200) throw badField('reply', '답은 200자까지 적을 수 있습니다');
  // 담당자가 물은 운행: 고친 곳도 답도 없으면 요청을 조용히 닫지 않고 거절한다
  if (openRequestItemsOf(d, emp, t.id).length > 0 && fields.length === 0 && !reply) {
    throw badField('reply', '고친 곳이나 답을 적어 주세요', 'NOTHING_CHANGED');
  }
  answerRecordRequests(d, emp, t.id, reply, fields, at);
  addEdit(t, emp, 'driver', at, fields);
  t = judge(d, t, at);
  markOrganized(t, at);
  reopenIfFlagged(t);
  replaceTrip(d, t);
  rejudgeEdited(d, before, t, at);
  return view(d, d.trips.find((x) => x.id === t.id)!, at);
}

/**
 * POST /api/trips/organize. 건마다 따로 저장, 늘 200.
 * ?mock=partial: 처음 보낸 카드 중 두 번째·네 번째…(짝수 번째)가 한 번씩 실패한다(새 요청 ID로 다시 보내면 저장됨).
 */
export function saveOrganize(body: { employeeId: string; items: OrganizeItem[] }, requestId: string): OrganizeSaveResponse {
  const at = clock();
  const d = freshDb(at);
  const seen = d.replies?.[requestId] as OrganizeSaveResponse | undefined;
  if (seen) return clone(seen);
  const emp = trimmed(body.employeeId);
  if (!emp) throw badField('employeeId', 'employeeId 필요');
  if (!body.items?.length) throw badField('items', 'items가 비어 있습니다');
  const partial = fx.mockMode() === 'partial';
  const out: OrganizeSaveResponse = { saved: 0, failed: 0, results: [] };
  body.items.forEach((it, i) => {
    const flagKey = `partial:${it.tripId}`;
    const before = JSON.stringify(d.trips);
    try {
      if (partial && i % 2 === 1 && !d.replies?.[flagKey]) {
        d.replies = { ...(d.replies ?? {}), [flagKey]: true };
        throw new ApiError(500, 'INTERNAL', '가짜 응답(?mock=partial): 이 카드는 저장하지 못했습니다');
      }
      const trip = organizeOne(d, emp, it, at);
      out.saved += 1;
      out.results.push({ tripId: it.tripId, ok: true, trip });
    } catch (err) {
      d.trips = JSON.parse(before) as Trip[]; // 이 카드만 되돌린다(서버는 건마다 따로 저장)
      const e = err instanceof ApiError ? err : new ApiError(500, 'INTERNAL', String(err));
      out.failed += 1;
      const result: OrganizeResult = { tripId: it.tripId, ok: false, error: { code: e.code, message: e.message, field: e.field } };
      out.results.push(result);
    }
  });
  d.replies = { ...(d.replies ?? {}), [requestId]: out };
  fx.commit(d);
  return clone(out);
}

/** POST /api/trips/{id}/supplement (FR-112, FR-115) */
export function supplementTrip(id: string, input: SupplementInput): Trip {
  const at = clock();
  const d = freshDb(at);
  const emp = trimmed(input.employeeId);
  if (!emp) throw badField('employeeId', 'employeeId 필요');
  let t = findTrip(d, id);
  if (t.employeeId !== emp) throw notOwner('본인 운행만 보완할 수 있습니다');
  if (isCancelled(t) || endSource(t) !== 'next_start') throw new ApiError(409, 'NOT_CLOSED_BY_NEXT', '다음 운행 출발값으로 마무리된 운행만 보완할 수 있습니다');
  const dest = trimmed(input.destination);
  if (!dest) throw badField('destination', '도착지를 입력해 주세요');
  const before = { ...t };
  const inStart = trimmed(input.startedAt) ? input.startedAt : undefined;
  const inEnd = trimmed(input.endedAt) ? input.endedAt : undefined;
  const timeFields = applyTripTimes(d, t, inStart, inEnd, at, true, true);
  const fields = ['destination', ...timeFields];
  t.destination = dest;
  const reason = trimmed(input.objection);
  if (reason) {
    const name = d.employees.find((e) => e.id === emp)?.name ?? t.employeeName;
    t.objection = { employeeId: emp, employeeName: name, reason, at: iso(at) };
    fields.push('objection');
  }
  t.supplementedAt = iso(at);
  addEdit(t, emp, 'driver', at, fields);
  t = judge(d, t, at);
  markOrganized(t, at);
  reopenIfFlagged(t);
  replaceTrip(d, t);
  rejudgeEdited(d, before, t, at);
  fx.commit(d);
  return view(d, d.trips.find((x) => x.id === id)!, at);
}

/**
 * POST /api/admin/trips/{id}/close (FR-113).
 * ?mock=changed: 닫기 직전에 운전자가 도착을 기록한 것으로 바꾸고 409 TRIP_CHANGED(V2-48)를 돌려준다.
 */
export function adminCloseTrip(id: string, input: AdminCloseInput): Trip {
  const at = clock();
  const d = freshDb(at);
  if (input.endOdo == null) throw badField('endOdo', '도착 누적 주행거리를 입력해 주세요');
  if (!trimmed(input.reason)) throw badField('reason', '사유를 입력해 주세요');
  if (input.endOdo < 0 || (input.startOdo != null && input.startOdo < 0)) throw badField('endOdo', '누적거리는 0 이상');
  let t = findTrip(d, id);
  if (isRouteTrip(t)) throw routeNoOdo('endOdo'); // 넣을 도착값이 없는 운행(POL-206)
  if (fx.mockMode() === 'changed' && !isCancelled(t) && !(t.endedAt && t.endOdo != null)) {
    // 그사이 운전자가 도착을 기록함
    t = judge(d, { ...t, endedAt: iso(at - 60_000), endOdo: (t.startOdo ?? 0) + 42, endOdoSource: 'manual', destination: '본사', status: 'completed' }, at);
    markOrganized(t, at);
    replaceTrip(d, t);
    setReservation(d, t.reservationId, 'returned', t.id, at);
    rejudgeNext(d, t, at);
    fx.commit(d);
  }
  if (isCancelled(t) || (t.endedAt && t.endOdo != null)) {
    throw new ApiError(409, 'TRIP_CHANGED', MSG.V2_48, { trip: view(d, d.trips.find((x) => x.id === id)!, at) });
  }
  const fields: string[] = [];
  if (input.startOdo != null && correctStart(t, input.startOdo)) fields.push('startOdo');
  if (t.startOdo != null && input.endOdo < t.startOdo) {
    throw new ApiError(400, 'ODO_NOT_INCREASING', `도착 ${input.endOdo}km가 출발 ${t.startOdo}km보다 작습니다`, { field: 'endOdo' });
  }
  if (!t.endedAt) {
    const end = Math.floor(editedTime('endedAt', input.endedAt, at) / 1000) * 1000;
    if (!(end > t2ms(t.startedAt))) throw badField('endedAt', '도착 시각이 출발 시각보다 늦어야 합니다', 'TIME_REVERSED');
    t.endedAt = iso(end);
    fields.push('endedAt');
  }
  const admin = trimmed(input.employeeId);
  const name = d.employees.find((e) => e.id === admin)?.name ?? '';
  t.endOdo = input.endOdo;
  t.endOdoSource = 'admin';
  t.status = 'completed';
  t.closeBlock = null;
  t.closedBy = { employeeId: admin, employeeName: name, at: iso(at), reason: trimmed(input.reason) };
  fields.push('endOdo');
  addEdit(t, admin, 'admin', at, fields);
  t = judge(d, t, at);
  Object.assign(t, { reviewStatus: 'unconfirmed', confirmedBy: null, confirmedAt: null });
  replaceTrip(d, t);
  setReservation(d, t.reservationId, 'returned', t.id, at);
  rejudgeNext(d, t, at);
  fx.commit(d);
  return view(d, d.trips.find((x) => x.id === id)!, at);
}

// ───────────────────────── 설정(FR-114) ─────────────────────────

export function getSettings(): FullSettings {
  return settingsWithDefaults(fx.db().adminSettings);
}

/** 서버 vehicles.go putSettings의 {항목}(09-api 7절). 화면 칸 이름(MSG.V2_SETTING_LABEL)과 다를 수 있다 */
const SERVER_SETTING_LABEL: Record<string, string> = {
  conditionalHours: '출발 사진 조건 시간',
  longTripDailyKm: '장거리 하루 기준',
  longTripKm: '장거리 하루 기준',
  organizeDays: '정리 기한',
};

function settingRange(field: keyof AdminSettings, v: unknown, lo: number, hi: number) {
  const n = Number(v);
  // 서버 vehicles.go settingRange와 같은 글자(commaInt: 천 단위 쉼표, 100~2,000)
  const comma = (x: number) => String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (!Number.isInteger(n) || n < lo || n > hi) throw badField(field, `${SERVER_SETTING_LABEL[field] ?? field}은(는) ${comma(lo)}~${comma(hi)} 사이로 입력해 주세요.`);
  return n;
}

/** PUT /api/admin/settings. 보낸 칸만 바꾼다 */
export function putSettings(input: Partial<AdminSettings>): FullSettings {
  const d = fx.db();
  const cur = settingsWithDefaults(d.adminSettings);
  if (input.fuelRatePerKm != null) {
    if (!(input.fuelRatePerKm > 0)) throw badField('fuelRatePerKm', '단가는 1 이상');
    cur.fuelRatePerKm = input.fuelRatePerKm;
  }
  for (const f of ['longTripKm', 'longTripDailyKm'] as const) {
    if (input[f] == null) continue;
    const n = settingRange(f, input[f], 100, 2000); // 서버처럼 보낸 칸 이름이 field
    cur.longTripDailyKm = n;
    cur.longTripKm = n;
  }
  if (input.startPhotoPolicy != null) {
    const p = trimmed(input.startPhotoPolicy);
    if (p !== 'always' && p !== 'conditional' && p !== 'minimal') throw badField('startPhotoPolicy', '출발 사진 정책은 always, conditional, minimal 중 하나');
    cur.startPhotoPolicy = p;
  }
  if (input.conditionalHours != null) cur.conditionalHours = settingRange('conditionalHours', input.conditionalHours, 1, 72);
  if (input.organizeDays != null) cur.organizeDays = settingRange('organizeDays', input.organizeDays, 1, 30);
  d.adminSettings = settingsWithDefaults(cur);
  fx.commit(d);
  return { ...d.adminSettings } as FullSettings;
}

// ───────────────────────── 엑셀 받기(17-final-scope.md 2.4) 미리 보기·파일 ─────────────────────────
// 계약: GET /api/trips/export/preview, GET /api/trips/export (v2.ts ExportQueryV2). 회사 양식(logbook·personal)은
// 서버 export.go처럼 끝나고 출발·도착값이 다 있는 운행만 넣고, 나머지는 excluded로 센다. 검토용 목록(review)은 다 넣는다.
// ?mock=preview-fail: 미리 보기 500 · ?mock=export-fail: 파일 만들기 500 (화면의 ERR-02·ERR-03 확인용)
import type { ExportGrid, ExportPreview, ExportPreviewTable, ExportQueryV2, ExportSheet, ExportTableColumn, ExportWarning } from './flow';
import { isOverdue } from '../format';
import { EXCEL_LOOKS } from './excelLooks';

interface ExportPick {
  form: ExportQueryV2['form'];
  from: string;
  to: string;
  matched: Trip[];
  included: Trip[];
  excluded: number;
  vehicleFilter: Set<string>;
  /** 사람·부서를 골랐는지(그러면 운행 없는 차 시트는 두지 않는다, 서버 logbookSheetOnly) */
  personFilter: boolean;
}

function exportPick(q: ExportQueryV2): ExportPick {
  const form = q.form;
  if (form !== 'logbook' && form !== 'personal' && form !== 'review') throw badField('form', 'form은 logbook, personal, review 중 하나');
  const today = kstDay(clock());
  const from = trimmed(q.from) || `${today.slice(0, 8)}01`;
  const to = trimmed(q.to) || today;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(from)) throw badField('from', `from 형식 오류: ${from}`);
  if (!day.test(to)) throw badField('to', `to 형식 오류: ${to}`);
  if (to < from) throw badField('to', 'to가 from보다 빠릅니다');
  const vehicles = new Set(q.vehicleIds ?? []);
  const employees = new Set(q.employeeIds ?? []);
  const departments = new Set(q.departments ?? []);
  const kind = form === 'logbook' ? 'corporate' : form === 'personal' ? 'personal' : '';
  const matched = fx
    .liveTrips()
    .filter((t) => {
      if (isCancelled(t)) return false;
      if (kind && t.kind !== kind) return false;
      if (vehicles.size > 0 && !vehicles.has(t.vehicleId)) return false;
      if (employees.size > 0 && !employees.has(t.employeeId)) return false;
      if (departments.size > 0 && !departments.has(t.department)) return false;
      if (q.confirmedOnly && t.reviewStatus !== 'confirmed') return false;
      const d = kstDay(t2ms(t.startedAt));
      return d >= from && d <= to;
    })
    .sort((a, b) => t2ms(a.startedAt) - t2ms(b.startedAt));
  const included = form === 'review' ? matched : matched.filter((t) => companyReady(form, t));
  return {
    form,
    from,
    to,
    matched,
    included,
    excluded: matched.length - included.length,
    vehicleFilter: vehicles,
    personFilter: employees.size > 0 || departments.size > 0,
  };
}

const multiDayTrip = (t: Trip) => t.endedAt != null && kstDay(t2ms(t.startedAt)) !== kstDay(t2ms(t.endedAt));

// 칸 글자는 서버 excel 패키지와 같은 모양(엑셀에 보이는 그대로, 빈 값은 "")
const xNum = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('ko-KR'));
const xDec = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const xParts = (iso: string) => {
  const day = kstDay(t2ms(iso));
  return { day, md: `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`, hm: hm(iso) };
};
const xDateTime = (iso: string | null | undefined) => (iso ? `${xParts(iso).day} ${xParts(iso).hm}` : '');
const KO_WEEKDAY = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
const xFuelText = (f: { liters: number | null; amount: number | null }) =>
  f.liters == null && f.amount == null ? '' : `${f.liters == null ? '' : f.liters.toFixed(1)} / ${f.amount == null ? '' : xNum(f.amount)}`.trim();
const xCard = (c: string) => (c === 'corporate' ? '법인' : c === 'personal' ? '개인' : '');
const xSheetName = (s: string) => s.replace(/[[]/g, '(').replace(/[\]]/g, ')').replace(/[:*?/\\]/g, '-').slice(0, 31);

/** 파일 이름(09-api 14.3): {양식}_{시작}_{끝}[_{범위}][_확인완료만].xlsx. 범위는 차량, 부서, 사람 순 */
function exportFileName(form: ExportQueryV2['form'], from: string, to: string, q: ExportQueryV2): string {
  const span = `${from.replace(/-/g, '')}_${to.replace(/-/g, '')}`;
  const base = form === 'logbook' ? '운행기록부' : form === 'personal' ? '개인차량정산서' : '검토목록';
  const uniq = (xs: string[] | undefined) => [...new Set((xs ?? []).map((x) => x.trim()).filter(Boolean))];
  const vs = uniq(q.vehicleIds);
  const ds = uniq(q.departments);
  const es = uniq(q.employeeIds);
  const db = fx.db();
  const scope: string[] = [];
  if (vs.length === 1) scope.push(db.vehicles.find((v) => v.id === vs[0])?.plateNo ?? vs[0]);
  else if (vs.length > 1) scope.push(`차량${vs.length}대`);
  if (ds.length === 1) scope.push(ds[0]);
  else if (ds.length > 1) scope.push(`부서${ds.length}곳`);
  if (es.length === 1) scope.push(db.employees.find((e) => e.id === es[0])?.name ?? es[0]);
  else if (es.length > 1) scope.push(`${es.length}명`);
  const tail = q.confirmedOnly ? '_확인완료만' : '';
  const clean = (x: string) => x.replace(/[\\/:*?"<>|]/g, '-');
  let name = clean([base, span, ...scope].join('_')) + tail + '.xlsx';
  if (scope.length > 0 && [...name].length > 80) name = clean([base, span, '범위지정'].join('_')) + tail + '.xlsx';
  return name;
}

/** 회사 양식 시트: 운행기록부는 차량마다(번호 순, 시트 이름 = 번호, 메모 = 차종), 정산서는 사람마다(한 사람이면 양식 시트 이름) */
function exportGroups(p: ExportPick): { sheet: ExportSheet; trips: Trip[] }[] {
  const waitingByKey = new Map<string, number>();
  if (p.form === 'logbook' || p.form === 'personal') {
    for (const t of p.matched) {
      if (!isCancelled(t) && !isOpen(t) && t.reviewStatus !== 'confirmed' && (t.level === 'check' || t.level === 'mismatch')) {
        const k = p.form === 'logbook' ? t.vehicleId : t.employeeId || t.employeeName;
        waitingByKey.set(k, (waitingByKey.get(k) ?? 0) + 1);
      }
    }
  }
  const map = new Map<string, { sheet: ExportSheet; trips: Trip[] }>();
  for (const t of p.included) {
    const key = p.form === 'logbook' ? t.vehicleId : t.employeeId || t.employeeName;
    let g = map.get(key);
    if (!g) {
      g = {
        sheet:
          p.form === 'logbook'
            ? {
                name: t.plateNo,
                rows: 0,
                note: t.model,
                vehicleId: t.vehicleId,
                waiting: waitingByKey.get(key) ?? 0,
              }
            : {
                name: t.employeeName,
                rows: 0,
                note: `${t.department} ${t.employeeName}`.trim(),
                employeeId: t.employeeId,
                waiting: waitingByKey.get(key) ?? 0,
              },
        trips: [],
      };
      map.set(key, g);
    }
    g.trips.push(t);
    g.sheet.rows += 1;
  }
  if (p.form === 'logbook' || p.form === 'personal') {
    for (const t of p.matched) {
      const key = p.form === 'logbook' ? t.vehicleId : t.employeeId || t.employeeName;
      const w = waitingByKey.get(key) ?? 0;
      if (w > 0 && !map.has(key)) {
        map.set(
          key,
          p.form === 'logbook'
            ? {
                sheet: {
                  name: t.plateNo,
                  rows: 0,
                  note: t.model,
                  vehicleId: t.vehicleId,
                  waiting: w,
                },
                trips: [],
              }
            : {
                sheet: {
                  name: t.employeeName,
                  rows: 0,
                  note: `${t.department} ${t.employeeName}`.trim(),
                  employeeId: t.employeeId,
                  waiting: w,
                },
                trips: [],
              },
        );
      }
    }
  }
  // 서버처럼 운행기록부는 기간에 운행이 없는 법인차량(지우지 않은 차 전부)도 빈 시트로 둔다(차량 필터가 있으면 그 차만, 사람·부서를 고르면 두지 않음)
  if (p.form === 'logbook' && !p.personFilter) {
    for (const v of fx.db().vehicles) {
      if (v.kind !== 'corporate' || v.deletedAt || map.has(v.id) || (p.vehicleFilter.size > 0 && !p.vehicleFilter.has(v.id))) continue;
      map.set(v.id, { sheet: { name: v.plateNo, rows: 0, note: v.model, vehicleId: v.id, waiting: 0 }, trips: [] });
    }
  }
  const groups = [...map.values()].sort((a, b) => (a.sheet.name < b.sheet.name ? -1 : a.sheet.name > b.sheet.name ? 1 : 0));
  if (p.form === 'personal' && groups.length === 1) groups[0].sheet.name = '개인경비 청구 내역서';
  for (const g of groups) g.sheet.name = xSheetName(g.sheet.name);
  return groups;
}

const LOGBOOK_COLUMNS = ['출발 날짜', '출발 시간', '도착 날짜', '도착 시간', '부서', '성명', '주행 전(km)', '주행 후(km)', '주행거리(km)', '목적지', '주유(ℓ / 금액)', '카드사용'];
const PERSONAL_COLUMNS = ['날짜', '요일', '계정과목', '외근/출장', '업체명', '출발지', '경유지', '도착지', '소요거리(km)', '유류환산(원)', '통행요금', '주차요금', '일비', '휴일 근무', '기타', '합계', '프로젝트명', '적요'];
const REVIEW_COLUMNS = [
  '구분', '출발 일시', '도착 일시', '운행 일수', '차종', '차량번호', '사용자', '부서',
  '주행거리', '기록 없는 구간', '판정', '판정 이유', '확인',
  '프로젝트', '출발 누적 주행거리', '출발 출처', '처음 이어받은 값', '도착 누적 주행거리', '도착 출처',
  '출발지', '들른 곳', '도착지', '용도', '도로 거리',
  '주유 건수', '주유량(L)', '주유 금액', '법인카드 금액', '개인카드 금액',
  'AI가 읽은 출발', 'AI가 읽은 도착', '고쳤는지', '출발 사진', '도착 사진',
  '정리 상태', '확인한 사람', '확인 시각', '마무리한 사람과 사유', '출발 사진 정책',
  '편도·왕복', '유류비', '통행료', '주차비', '일비', '휴일 근무', '기타', '경비 합계',
  '운행 ID',
];

function logbookCells(t: Trip): string[] {
  const s = xParts(t.startedAt);
  const e = t.endedAt ? xParts(t.endedAt) : null;
  const fuels = fuelList(t);
  const fuelText = fuels.map(xFuelText).join('\n').trim();
  const cards = fuels.map((f) => xCard(f.card)).join('\n').trim();
  const dist = t.distanceKm ?? (t.endOdo != null && t.startOdo != null ? t.endOdo - t.startOdo : null);
  // 목적지 칸(서버 logbookDestination, FR-124): 들른 곳 → 도착지를 한 줄씩, 출퇴근은 표시
  const places = [...stopList(t), trimmed(t.destination)].filter(Boolean).join('\n');
  const dest = t.usage === 'commute' ? (places ? `${places} (출퇴근)` : '출퇴근') : places;
  return [s.md, s.hm, e ? e.md : '/', e ? e.hm : '', t.department, t.employeeName, t.startOdo == null ? '' : String(t.startOdo), t.endOdo == null ? '' : String(t.endOdo), dist == null ? '' : String(dist), dest, fuelText || '/', cards];
}

function personalCells(t: Trip, rate: number): string[] {
  const day = kstDay(t2ms(t.startedAt));
  const dist = t.distanceKm ?? 0;
  const fuel = dist * rate;
  const total = fuel + t.tollCost + t.parkingCost + t.dailyAllowance + t.holidayPay + t.etcCost;
  const nz = (n: number) => (n === 0 ? '' : xNum(n));
  const weekday = KO_WEEKDAY[new Date(`${day}T12:00:00+09:00`).getUTCDay()];
  return [
    `${day.slice(2, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}`, weekday,
    trimmed(t.accountTitle || t.expenseAccount), trimmed(t.tripType), trimmed(t.clientName),
    trimmed(t.origin), trimmed(t.waypoint) || stopList(t).join(', '), trimmed(t.destination),
    t.distanceKm == null ? '' : xNum(dist), xNum(fuel), nz(t.tollCost), nz(t.parkingCost), nz(t.dailyAllowance), nz(t.holidayPay), nz(t.etcCost), xNum(total),
    trimmed(t.projectName), trimmed(t.memo),
  ];
}

function reviewCells(t: Trip, rate: number, all: Trip[]): string[] {
  const days = t.endedAt ? tripDays(t) : null; // 서버 rules.TripDays(24시간 올림), 칸은 숫자
  const compared = (t.odoAi.start?.value != null && t.startOdo != null) || (t.odoAi.end?.value != null && t.endOdo != null);
  const prev = previousTrip(t, all.filter((o) => o.vehicleId === t.vehicleId && o.id !== t.id && !isCancelled(o)));
  const rawGap = prev?.endOdo != null && t.startOdo != null ? t.startOdo - prev.endOdo : null;
  const gap = rawGap != null && rawGap > RULES.gapMinKm ? rawGap : null;
  const fuels = fuelList(t);
  const sum = (pick: (f: (typeof fuels)[number]) => number | null) => (fuels.length ? fuels.reduce((a, f) => a + (pick(f) ?? 0), 0) : null);
  const personal = t.kind === 'personal';
  const fuelCost = personal && t.distanceKm != null ? t.distanceKm * rate : null;
  const expense = personal ? (fuelCost ?? 0) + t.tollCost + t.parkingCost + t.dailyAllowance + t.holidayPay + t.etcCost : null;
  const pOnly = (n: number) => (personal ? xNum(n) : '');
  const src = startSource(t);
  const end = endSource(t);
  const reasons = [...t.checks]
    .filter((c) => c.level !== 'info')
    .sort((a, b) => (a.level === b.level ? 0 : a.level === 'mismatch' ? -1 : 1))
    .map((c) => c.reason);
  const closed = t.closedBy
    ? [t.closedBy.employeeName, end === 'next_start' ? '다음 운행 출발값으로 닫음' : end === 'admin' ? '담당자가 닫음' : '', end === 'admin' && trimmed(t.closedBy.reason) ? `사유: ${trimmed(t.closedBy.reason)}` : ''].filter(Boolean).join(' · ')
    : '';
  const policy = t.startPhotoPolicy === 'always' ? '항상' : t.startPhotoPolicy === 'minimal' ? '최소' : t.startPhotoPolicy === 'conditional' ? `조건부${t.conditionalHours ? ` ${t.conditionalHours}시간` : ''}` : '';
  const org = organizeStatus(t);
  return [
    t.kind === 'personal' ? '개인차량' : '법인차량', xDateTime(t.startedAt), xDateTime(t.endedAt), days == null ? '' : String(days), t.model, t.plateNo, t.employeeName, t.department,
    xNum(t.distanceKm), xNum(gap), t.level === 'mismatch' ? '불일치' : t.level === 'check' ? '확인 필요' : '정상', reasons.join('\n'), t.reviewStatus === 'confirmed' ? '확인 완료' : '미확인',
    trimmed(t.projectName), xNum(t.startOdo), ({ carried: '이어받음', photo: '사진', manual: '직접 입력', route: '구간 거리' } as Record<string, string>)[src] ?? src, xNum(t.startOdoCarried ?? null), xNum(t.endOdo),
    ({ photo: '사진', manual: '직접 입력', next_start: '다음 운행 출발값', admin: '담당자', route: '구간 거리' } as Record<string, string>)[end] ?? end,
    trimmed(t.origin), stopList(t).join(', '), trimmed(t.destination), t.usage === 'commute' ? '출퇴근' : '업무', personal ? xDec(t.routeKm ?? null) : '',
    fuels.length ? String(fuels.length) : '', xDec(sum((f) => f.liters)), xNum(sum((f) => f.amount)), xNum(sum((f) => (f.card === 'corporate' ? f.amount : 0))), xNum(sum((f) => (f.card === 'personal' ? f.amount : 0))),
    xNum(t.odoAi.start?.value ?? null), xNum(t.odoAi.end?.value ?? null), compared ? (t.userEdited ? '예' : '아니오') : '', t.startPhotoUrl ? '있음' : '없음', t.endedAt ? (t.endPhotoUrl ? '있음' : '없음') : '',
    ({ in_use: '운행 중', pending: '정리 전', done: '정리 끝' } as Record<string, string>)[org] ?? '', trimmed(t.confirmedBy), xDateTime(t.confirmedAt), closed, policy,
    personal && t.route ? (t.route.roundTrip ? '왕복' : '편도') : '', xNum(fuelCost), pOnly(t.tollCost), pOnly(t.parkingCost), pOnly(t.dailyAllowance), pOnly(t.holidayPay), pOnly(t.etcCost), xNum(expense),
    t.id,
  ];
}

const LOGBOOK_RIGHT = new Set([6, 7, 8, 10]);
const PERSONAL_RIGHT = new Set([8, 9, 10, 11, 12, 13, 14, 15]);
const REVIEW_RIGHT = new Set([3, 8, 9, 14, 16, 17, 23, 24, 25, 26, 27, 28, 29, 30, 40, 41, 42, 43, 44, 45, 46]);

function buildColumns(labels: string[], rightIdx: Set<number>): ExportTableColumn[] {
  return labels.map((label, i) => ({
    key: `c${i}`,
    label,
    align: rightIdx.has(i) ? 'right' : 'left',
  }));
}

function logbookTotals(trips: Trip[]): string[] {
  const out = Array<string>(LOGBOOK_COLUMNS.length).fill('');
  out[0] = `합계 ${trips.length}건`;
  const totalKm = trips.reduce((s, t) => s + (t.distanceKm ?? (t.endOdo != null && t.startOdo != null ? t.endOdo - t.startOdo : 0)), 0);
  out[8] = xNum(totalKm);
  let liters = 0;
  let amt = 0;
  let hasFuel = false;
  for (const t of trips) {
    for (const f of fuelList(t)) {
      if (f.liters != null) {
        liters += f.liters;
        hasFuel = true;
      }
      if (f.amount != null) {
        amt += f.amount;
        hasFuel = true;
      }
    }
  }
  if (hasFuel) out[10] = `${liters.toFixed(1)} / ${xNum(amt)}`;
  return out;
}

function personalTotals(trips: Trip[], rate: number): string[] {
  const out = Array<string>(PERSONAL_COLUMNS.length).fill('');
  out[0] = `합계 ${trips.length}건`;
  let dist = 0;
  let fuel = 0;
  let toll = 0;
  let park = 0;
  let daily = 0;
  let hol = 0;
  let etc = 0;
  for (const t of trips) {
    const d = t.distanceKm ?? 0;
    dist += d;
    fuel += d * rate;
    toll += t.tollCost;
    park += t.parkingCost;
    daily += t.dailyAllowance;
    hol += t.holidayPay;
    etc += t.etcCost;
  }
  const total = fuel + toll + park + daily + hol + etc;
  const nz = (n: number) => (n === 0 ? '' : xNum(n));
  out[8] = xNum(dist);
  out[9] = xNum(fuel);
  out[10] = nz(toll);
  out[11] = nz(park);
  out[12] = nz(daily);
  out[13] = nz(hol);
  out[14] = nz(etc);
  out[15] = xNum(total);
  return out;
}

function reviewTotals(trips: Trip[]): string[] {
  const out = Array<string>(REVIEW_COLUMNS.length).fill('');
  out[0] = `합계 ${trips.length}건`;
  out[8] = xNum(trips.reduce((s, t) => s + (t.distanceKm ?? 0), 0));
  return out;
}

function exportTable(
  p: ExportPick,
  rate: number,
  requestedSheet?: string,
): {
  sheets: ExportSheet[];
  columns: string[];
  rows: (t: Trip) => string[];
  first: Trip[];
  sheet: string;
  previewTable: ExportPreviewTable;
} {
  if (p.form === 'review') {
    const all = fx.liveTrips();
    // 서버처럼 차량번호 → 출발 일시 순
    const ordered = [...p.included].sort((a, b) => (a.plateNo === b.plateNo ? t2ms(a.startedAt) - t2ms(b.startedAt) : a.plateNo < b.plateNo ? -1 : 1));
    const sheets: ExportSheet[] = [
      { name: '목록', rows: ordered.length, note: '운행 하나에 한 줄' },
      { name: '차량별', rows: new Set(ordered.map((t) => t.vehicleId)).size, note: '차량마다 한 줄' },
      { name: '사람별', rows: new Set(ordered.map((t) => t.employeeId || t.employeeName)).size, note: '사람마다 한 줄' },
      { name: '조건', rows: 16, note: '이 파일을 만든 조건' },
    ];
    const rowFn = (t: Trip) => reviewCells(t, rate, all);
    const activeName = requestedSheet && sheets.some((s) => s.name === requestedSheet) ? requestedSheet : '목록';
    let previewTable: ExportPreviewTable;
    if (activeName === '차량별') {
      const byV = new Map<string, { plate: string; model: string; count: number; km: number }>();
      for (const t of ordered) {
        const cur = byV.get(t.vehicleId) ?? { plate: t.plateNo, model: t.model, count: 0, km: 0 };
        cur.count += 1;
        cur.km += t.distanceKm ?? 0;
        byV.set(t.vehicleId, cur);
      }
      const list = [...byV.values()].sort((a, b) => a.plate.localeCompare(b.plate));
      previewTable = {
        sheet: activeName,
        totalRows: list.length,
        truncated: list.length > 50,
        columns: buildColumns(['차량번호', '차종', '운행 건수', '주행거리(km)'], new Set([2, 3])),
        rows: list.slice(0, 50).map((r) => [r.plate, r.model, xNum(r.count), xNum(r.km)]),
        totals: [`합계 ${list.length}대`, '', xNum(ordered.length), xNum(ordered.reduce((s, t) => s + (t.distanceKm ?? 0), 0))],
      };
    } else if (activeName === '사람별') {
      const byE = new Map<string, { name: string; dept: string; count: number; km: number }>();
      for (const t of ordered) {
        const key = t.employeeId || t.employeeName;
        const cur = byE.get(key) ?? { name: t.employeeName, dept: t.department, count: 0, km: 0 };
        cur.count += 1;
        cur.km += t.distanceKm ?? 0;
        byE.set(key, cur);
      }
      const list = [...byE.values()].sort((a, b) => b.km - a.km);
      previewTable = {
        sheet: activeName,
        totalRows: list.length,
        truncated: list.length > 50,
        columns: buildColumns(['사용자', '부서', '운행 건수', '주행거리(km)'], new Set([2, 3])),
        rows: list.slice(0, 50).map((r) => [r.name, r.dept, xNum(r.count), xNum(r.km)]),
        totals: [`합계 ${list.length}명`, '', xNum(ordered.length), xNum(ordered.reduce((s, t) => s + (t.distanceKm ?? 0), 0))],
      };
    } else {
      previewTable = {
        sheet: '목록',
        totalRows: ordered.length,
        truncated: ordered.length > 50,
        columns: buildColumns(REVIEW_COLUMNS, REVIEW_RIGHT),
        rows: ordered.slice(0, 50).map(rowFn),
        totals: reviewTotals(ordered),
      };
    }
    return {
      sheets,
      columns: REVIEW_COLUMNS,
      rows: rowFn,
      first: ordered,
      sheet: '목록',
      previewTable,
    };
  }
  const groups = exportGroups(p);
  const sheets = groups.length ? groups.map((g) => g.sheet) : [{ name: p.form === 'logbook' ? '운행기록부' : '개인경비 청구 내역서', rows: 0, note: '운행 없음' }];
  const cols = p.form === 'logbook' ? LOGBOOK_COLUMNS : PERSONAL_COLUMNS;
  const rowFn = (t: Trip) => (p.form === 'logbook' ? logbookCells(t) : personalCells(t, rate));
  const targetGroup = (requestedSheet ? groups.find((g) => g.sheet.name === requestedSheet) : undefined) ?? groups[0];
  const targetTrips = targetGroup?.trips ?? [];
  const targetName = targetGroup?.sheet.name ?? sheets[0].name;
  const previewTable: ExportPreviewTable = {
    sheet: targetName,
    totalRows: targetTrips.length,
    truncated: targetTrips.length > 50,
    columns: buildColumns(cols, p.form === 'logbook' ? LOGBOOK_RIGHT : PERSONAL_RIGHT),
    rows: targetTrips.slice(0, 50).map(rowFn),
    totals: p.form === 'logbook' ? logbookTotals(targetTrips) : personalTotals(targetTrips, rate),
  };
  return {
    sheets,
    columns: cols,
    rows: rowFn,
    first: groups[0]?.trips ?? [],
    sheet: sheets[0].name,
    previewTable,
  };
}

function buildExportWarnings(p: ExportPick): ExportWarning[] {
  const scope = p.matched;
  const kind: 'corporate' | 'personal' = p.form === 'personal' ? 'personal' : 'corporate';
  const waiting = scope.filter((t) => !isCancelled(t) && !isOpen(t) && t.reviewStatus !== 'confirmed' && (t.level === 'mismatch' || t.level === 'check')).length;
  const emptyDest = scope.filter((t) => t.endedAt != null && !trimmed(t.destination)).length;
  const gapCount = scope.filter((t) => t.checks.some((c) => c.code === 'ODO_GAP')).length;
  const out: ExportWarning[] = [];
  if (waiting > 0) {
    out.push({ code: 'waiting', count: waiting, kind });
  }
  if (emptyDest > 0) {
    out.push({ code: 'no_destination', count: emptyDest, kind });
  }
  if (gapCount > 0) {
    out.push({ code: 'gap', count: gapCount, kind });
  }
  return out;
}

// 회사 양식 시트 칸(서버 excel.GridLogbook·GridPersonal이 쓴 파일을 다시 읽은 것과 같은 모양)
const LOGBOOK_HEAD = [
  ['운행시간', '', '', '', '사용자', '', '운행내역', '', '', '', '', ''],
  ['출 발', '', '도 착', '', '부 서', '성 명', '주행 전', '주행 후', '주행거리', '목 적 지', '주 유', '카드사용'],
  ['날짜', '시간', '날짜', '시간', '', '', '(km)', '(km)', '(km)', '', '( ℓ / 금액)', '(법인or개인)'],
];
const LOGBOOK_MERGES = [
  { row: 1, col: 1, rows: 1, cols: 12 },
  { row: 2, col: 1, rows: 1, cols: 4 },
  { row: 2, col: 5, rows: 1, cols: 2 },
  { row: 2, col: 7, rows: 1, cols: 6 },
  { row: 3, col: 1, rows: 1, cols: 2 },
  { row: 3, col: 3, rows: 1, cols: 2 },
  { row: 3, col: 5, rows: 2, cols: 1 },
  { row: 3, col: 6, rows: 2, cols: 1 },
  { row: 3, col: 10, rows: 2, cols: 1 },
];
const PERSONAL_HEAD = ['날짜', '요일', '계정과목', '외근/출장', '업체명', '출발지', '경유지', '도착지', '소요거리(Km)', '유류환산  (원)', '통행요금', '주차요금', '일비', '휴일 근무', '기타', '합계', '프로젝트명', '적요'];

type GridCells = Omit<ExportGrid, 'colPx' | 'rowPx' | 'styles' | 'style'>;

/** 서식 붙이기: 양식 행은 그 행의 서식, 그 아래 데이터 행은 양식의 마지막 데이터 행 서식(서버 writer가 행 서식을 복사하는 것과 같다) */
function withLook(g: GridCells, form: 'logbook' | 'personal'): ExportGrid {
  const look = EXCEL_LOOKS[form];
  const at = (i: number) => Math.min(i, look.style.length - 1);
  return {
    ...g,
    colPx: [...look.colPx],
    rowPx: g.rows.map((_, i) => look.rowPx[at(i)]),
    styles: look.styles.map((st) => ({ ...st })),
    style: g.rows.map((_, i) => [...look.style[at(i)]]),
  };
}

/** 검토용 목록: 1행 합계, 2행 머리, 3행부터 운행(서버 writeTable). 서식은 목록 시트에서 뽑은 열 서식 */
function reviewGrid(t: ExportPreviewTable): ExportGrid {
  const look = EXCEL_LOOKS.review;
  const cols = t.columns.length;
  const totals = (t.totals ?? []).slice(0, cols);
  const rows = [Array.from({ length: cols }, (_, j) => totals[j] ?? ''), t.columns.map((c) => c.label), ...t.rows.map((r) => r.slice(0, cols))];
  const styleRow = (k: number) => Array.from({ length: cols }, (_, j) => look.style[k][Math.min(j, look.style[k].length - 1)]);
  return {
    sheet: t.sheet ?? '',
    cols,
    widths: Array.from({ length: cols }, () => 9.140625),
    rows,
    merges: [],
    title: [],
    head: [2],
    sum: [1],
    dataFrom: 3,
    colPx: cols === look.colPx.length ? [...look.colPx] : Array.from({ length: cols }, () => 110),
    rowPx: rows.map((_, i) => look.rowPx[Math.min(i, 2)]),
    styles: look.styles.map((st) => ({ ...st })),
    style: rows.map((_, i) => styleRow(Math.min(i, 2))),
  };
}

function exportGrid(form: 'logbook' | 'personal', sheet: string, trips: Trip[], rate: number, plate: string, model: string): ExportGrid {
  return withLook(gridCells(form, sheet, trips, rate, plate, model), form);
}

function gridCells(form: 'logbook' | 'personal', sheet: string, trips: Trip[], rate: number, plate: string, model: string): GridCells {
  if (form === 'logbook') {
    const blank = () => Array<string>(12).fill('');
    const title = blank();
    title[0] = plate ? `업무용 차량 운행기록부 (${plate} / ${model})` : '업무용 차량 운행기록부 (          /          )';
    const data = trips.map(logbookCells);
    while (data.length < 27) {
      const r = blank();
      r[0] = r[2] = r[10] = '/';
      data.push(r);
    }
    return {
      sheet,
      cols: 12,
      widths: [9.140625, 9.140625, 9.140625, 9.140625, 13, 10.5, 10.5, 10.5, 10.5, 18.5, 10.5, 10.5],
      rows: [title, ...LOGBOOK_HEAD.map((r) => [...r]), ...data],
      merges: LOGBOOK_MERGES.map((m) => ({ ...m })),
      title: [1],
      head: [2, 3, 4],
      sum: [],
      dataFrom: 5,
    };
  }
  const blank = () => Array<string>(18).fill('');
  const rows = Array.from({ length: 9 }, blank);
  rows[0][0] = '월간 개인경비 지출 내역서';
  rows[2].splice(0, 3, '사용부서', '작성자', '작성일자');
  const today = kstDay(clock());
  rows[3].splice(0, 3, trips[0]?.department ?? '', trips[0]?.employeeName ?? '', `${today.slice(2, 4)}/${today.slice(5, 7)}/${today.slice(8, 10)}`);
  rows[5][15] = '금월 유류비 기준';
  rows[5][17] = String(rate);
  const totals = personalTotals(trips, rate);
  rows[6][0] = '합 계';
  for (let i = 8; i <= 15; i++) rows[6][i] = totals[i] || '0';
  rows[7] = [...PERSONAL_HEAD];
  rows[8][9] = '유류환산';
  const merges = [{ row: 1, col: 1, rows: 1, cols: 18 }, { row: 7, col: 1, rows: 1, cols: 8 }, { row: 7, col: 17, rows: 1, cols: 2 }];
  for (let c = 1; c <= 18; c++) merges.push({ row: 8, col: c, rows: 2, cols: 1 });
  return {
    sheet,
    cols: 18,
    widths: [7.77734375, 7.77734375, 7.77734375, 7.77734375, 10.44140625, ...Array<number>(11).fill(7.77734375), 33.77734375, 7.77734375],
    rows: [...rows, ...trips.map((t) => personalCells(t, rate))],
    merges,
    title: [1],
    head: [8, 9],
    sum: [7],
    dataFrom: 10,
  };
}

/** 운행기록부 시트 상태(서버 fillSheetStat과 같은 순서: 지연 → 운행 중 → 할 일 → 빈 시트 → 끝) */
function logbookSheetState(sheet: ExportSheet, p: ExportPick): ExportSheet {
  const trips = p.matched.filter((t) => t.vehicleId === sheet.vehicleId);
  const inUse = trips.filter(isOpen).length;
  const late = fx.db().reservations.filter((r) => r.vehicleId === sheet.vehicleId && isOverdue(r, clock())).length > 0 && inUse > 0 ? 1 : 0;
  const waiting = sheet.waiting ?? 0;
  const state = late ? 'late' : inUse ? 'in_use' : waiting ? 'todo' : sheet.rows === 0 && trips.length === 0 ? 'empty' : 'done';
  return { ...sheet, state, inUse: late ? 0 : inUse, late };
}

export function exportPreview(q: ExportQueryV2): ExportPreview {
  if (fx.mockMode() === 'preview-fail') throw new ApiError(500, 'INTERNAL', '미리 보기 실패(가짜 응답)');
  const p = exportPick(q);
  const rate = settingsWithDefaults(fx.db().adminSettings).fuelRatePerKm;
  const table = exportTable(p, rate, trimmed(q.sheet) || undefined);
  const basis = p.form === 'review' ? '출발일 기준 · 취소 제외' : '출발일 기준 · 취소 제외 · 끝난 운행 집계';
  const waiting = p.matched.filter((t) => !isCancelled(t) && !isOpen(t) && t.reviewStatus !== 'confirmed' && (t.level === 'mismatch' || t.level === 'check')).length;
  const confirmed = p.matched.filter((t) => !isCancelled(t) && !isOpen(t) && t.reviewStatus === 'confirmed').length;
  return {
    form: p.form,
    from: p.from,
    to: p.to,
    basis,
    count: p.included.length,
    totalKm: p.included.reduce((sum, t) => sum + (t.distanceKm ?? 0), 0),
    unconfirmed: p.included.filter((t) => t.reviewStatus !== 'confirmed').length,
    emptyDestination: p.included.filter((t) => t.endedAt != null && !trimmed(t.destination)).length,
    multiDay: p.included.filter(multiDayTrip).length,
    excluded: p.excluded,
    review: { waiting, confirmed },
    fileName: exportFileName(p.form, p.from, p.to, q),
    sheets: p.form === 'logbook' ? table.sheets.map((sh) => logbookSheetState(sh, p)) : table.sheets,
    head: { sheet: table.sheet, columns: table.columns, rows: table.first.slice(0, 5).map(table.rows) },
    table: table.previewTable,
    grid: p.form === 'review' ? reviewGrid(table.previewTable) : gridFor(p, table.sheets, table.previewTable.sheet ?? table.sheet, rate),
    warnings: buildExportWarnings(p),
  };
}

function gridFor(p: ExportPick, sheets: ExportSheet[], name: string, rate: number): ExportGrid {
  const form = p.form as 'logbook' | 'personal';
  const g = exportGroups(p).find((x) => x.sheet.name === name);
  const sh = sheets.find((x) => x.name === name);
  return exportGrid(form, name, g?.trips ?? [], rate, sh?.vehicleId ? sh.name.replace(/ \(\d+\)$/, '') : '', sh?.note ?? '');
}

/** 시트 한 장의 파일 이름(서버 sheetFiles): 운행기록부_{차종}_{차량번호}_{기간}.xlsx, 개인차량정산서_{이름}_{기간}.xlsx */
function sheetFileName(form: 'logbook' | 'personal', from: string, to: string, sheet: ExportSheet, g: { trips: Trip[] } | undefined): string {
  const span = `${from.replace(/-/g, '')}_${to.replace(/-/g, '')}`;
  const label =
    form === 'logbook'
      ? sheet.vehicleId
        ? [sheet.note ?? '', sheet.name.replace(/\(\d+\)$/, '')]
        : []
      : [g?.trips[0]?.employeeName ?? ''];
  const parts = [form === 'logbook' ? '운행기록부' : '개인차량정산서', ...label.map((x) => x.trim()).filter(Boolean), span];
  return parts.join('_').replace(/[\\/:*?"<>|]/g, '-') + '.xlsx';
}

/** 회사 양식의 시트마다 파일 하나(서버 sheetFiles와 같은 순서·이름). 같은 이름이면 (2)를 붙인다 */
function sheetFiles(p: ExportPick, rate: number): { sheet: string; name: string; trips: Trip[] }[] {
  const form = p.form as 'logbook' | 'personal';
  const table = exportTable(p, rate);
  const groups = exportGroups(p);
  const seen = new Map<string, number>();
  return table.sheets.map((sh) => {
    const g = groups.find((x) => x.sheet.name === sh.name);
    let name = sheetFileName(form, p.from, p.to, sh, g);
    const k = (seen.get(name) ?? 0) + 1;
    seen.set(name, k);
    if (k > 1) name = name.replace(/\.xlsx$/, `(${k}).xlsx`);
    return { sheet: sh.name, name, trips: g?.trips ?? [] };
  });
}

/** 가짜 데이터 모드의 파일: 같은 열의 CSV 한 장. 회사 양식에 시트를 주면 그 시트만(서버 [내려받기]와 같은 이름) */
export function exportFile(q: ExportQueryV2): { name: string; type: string; body: string } {
  if (fx.mockMode() === 'export-fail') throw new ApiError(500, 'INTERNAL', '엑셀 생성 실패(가짜 응답)');
  const p = exportPick(q);
  const rate = settingsWithDefaults(fx.db().adminSettings).fuelRatePerKm;
  const table = exportTable(p, rate);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines: string[] = [];
  const sheet = trimmed(q.sheet);
  let name = exportFileName(p.form, p.from, p.to, q);
  if (p.form === 'review') {
    lines.push(table.columns.map(esc).join(','));
    for (const t of table.first) lines.push(table.rows(t).map(esc).join(','));
  } else if (sheet) {
    const f = sheetFiles(p, rate).find((x) => x.sheet === sheet);
    if (!f) throw badField('sheet', '그 기간에 없는 시트입니다');
    name = f.name;
    lines.push(['시트', ...table.columns].map(esc).join(','));
    for (const t of f.trips) lines.push([f.sheet, ...table.rows(t)].map(esc).join(','));
  } else {
    lines.push(['시트', ...table.columns].map(esc).join(','));
    for (const g of exportGroups(p)) for (const t of g.trips) lines.push([g.sheet.name, ...table.rows(t)].map(esc).join(','));
  }
  // 가짜 데이터 모드는 xlsx 대신 같은 칸의 CSV. 이름은 서버 파일 이름에서 확장자만 바꾼다
  return { name: name.replace(/\.xlsx$/, '.csv'), type: 'text/csv;charset=utf-8', body: '\ufeff' + lines.join('\r\n') };
}

/**
 * 가짜 데이터 모드의 전체 받기(서버 GET /api/admin/export/zip?form=): 고른 양식의 시트마다 CSV 하나를 담은 zip(저장만, 압축 없음).
 * 운행기록부는 법인차마다(운행 없는 차 포함), 정산서는 사람마다. 검토용 목록은 zip이 없다(400).
 */
export function exportZip(q: { form: ExportQueryV2['form']; from: string; to: string }): { name: string; body: Uint8Array<ArrayBuffer> } {
  if (q.form !== 'logbook' && q.form !== 'personal') throw badField('form', '전체 받기는 form=logbook 또는 personal');
  const files = sheetFiles(exportPick({ form: q.form, from: q.from, to: q.to }), settingsWithDefaults(fx.db().adminSettings).fuelRatePerKm).map((f) => {
    const csv = exportFile({ form: q.form, from: q.from, to: q.to, sheet: f.sheet });
    return { name: csv.name, data: new TextEncoder().encode(csv.body) };
  });
  const title = q.form === 'logbook' ? '운행기록부' : '개인차량정산서';
  return { name: `${title}_${q.from.replace(/-/g, '')}_${q.to.replace(/-/g, '')}.zip`, body: storeZip(files) };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 압축 없는 zip(PKZIP stored, 파일 이름 UTF-8) */
function storeZip(files: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    // 만든 곳 = Unix(3): macOS 기본 unzip은 MS-DOS로 만든 항목의 이름을 UTF-8 표시가 있어도 OEM 코드로 바꿔 한글이 깨진다(서버 export_zip.go와 같은 값)
    cd.setUint16(4, (3 << 8) | 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(38, 0x81a40000, true); // 일반 파일 0644
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let at = 0;
  for (const b of all) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

// ───────────────────────── 개인차량 구간 거리(FR-131~134, route-contract, 09-api 16절) ─────────────────────────
// 구간 목록은 가짜 데이터 저장소에 사람별로 둔다(?fixtures=reset이면 함께 지워짐). 서버와 같이 ID는 RT01, RT02…(지운 ID는 다시 쓰지 않음).
// 도로 거리(roadKm)는 구간에 저장한 값만 쓴다. 서버는 좌표 네 칸을 모두 보낼 때만 조회하고, 화면은 좌표를 보내지 않으므로
// 실서버에서 화면이 만든 구간은 늘 roadKm = null. 가짜 데이터는 시연 구간 하나(RT02)에만 전에 조회해 둔 도로 거리를 둔다.
// 구간 거리 운행은 누적 주행거리를 지어내지 않는다: startOdo·endOdo = null, 출처 "route", distanceKm = 편도 × (왕복 ? 2 : 1).
import { routeFarFromRoad } from './rules';
import type { PersonalRoute, RouteInput, RouteTripInput } from './types';

type StoredRoute = Pick<PersonalRoute, 'id' | 'from' | 'to' | 'oneWayKm' | 'lastUsedAt'> & {
  createdAt: string;
  /** 마지막으로 저장(만들기·편도 거리 바꾸기)한 시각. 목록 정렬에 쓴다 */
  savedAt: string;
  /** 전에 조회해 둔 편도 도로 거리(소수 한 자리). 없으면 null */
  roadKm: number | null;
};
type RouteDb = FixtureDb & { personalRoutes?: Record<string, StoredRoute[]>; routeSeq?: number };

const placeText = (s: string | null | undefined) => trimmed(s).replace(/\s+/g, ' ');
const routeNo = (id: string) => Number(id.replace(/\D/g, '')) || 0;

function routeView(r: StoredRoute): PersonalRoute {
  const road = r.roadKm ?? null;
  return { id: r.id, from: r.from, to: r.to, oneWayKm: r.oneWayKm, lastUsedAt: r.lastUsedAt, roadKm: road, roadChecked: road != null, farFromRoad: road != null && routeFarFromRoad(r.oneWayKm, road) };
}

function allRoutes(d: RouteDb): Record<string, StoredRoute[]> {
  // 처음 한 번: 시연 사원(E01)에게 구간 둘. RT01은 서버 seed(16.6)와 같은 구간(도로 거리 없음),
  // RT02는 전에 도로 거리를 조회해 둔 구간(용인 본사 → 판교 연구소, 도로 22km). 편도 30km로 둬 차이 8km가
  // 기준(22×0.2+2 = 6.4km)을 넘는다: 고르면 V2-11 경고, 그대로 저장하면 ROUTE_FAR(시연용)
  if (!d.personalRoutes) {
    d.personalRoutes = {
      [fx.V2_DEMO_EMPLOYEE_ID]: [
        { id: 'RT01', from: '용인 본사', to: '평택 협력사', oneWayKm: 56, lastUsedAt: null, createdAt: '2026-12-15T09:00:00+09:00', savedAt: '2026-12-15T09:00:00+09:00', roadKm: null },
        { id: 'RT02', from: '용인 본사', to: '판교 연구소', oneWayKm: 30, lastUsedAt: null, createdAt: '2026-12-01T09:00:00+09:00', savedAt: '2026-12-01T09:00:00+09:00', roadKm: 22 },
      ],
    };
    d.routeSeq = 2;
  }
  return d.personalRoutes;
}

function routesOf(d: RouteDb, employeeId: string): StoredRoute[] {
  if (!d.employees.some((e) => e.id === employeeId)) throw notFound('사원', employeeId);
  const all = allRoutes(d);
  all[employeeId] ??= [];
  return all[employeeId];
}

/** 다음 구간 ID(RT01, RT02…). 지운 ID는 다시 쓰지 않는다 */
function nextRouteId(d: RouteDb): string {
  const used = Object.values(allRoutes(d)).flat().reduce((m, r) => Math.max(m, routeNo(r.id)), 0);
  d.routeSeq = Math.max(d.routeSeq ?? 0, used) + 1;
  return `RT${String(d.routeSeq).padStart(2, '0')}`;
}

/** 출발지·도착지·편도 거리 검사(16.1). prefix는 운행 쪽이면 "route." */
function checkRouteInput(input: Partial<RouteInput> | null | undefined, prefix = ''): RouteInput {
  const from = placeText(input?.from);
  const to = placeText(input?.to);
  if (!from) throw badField(`${prefix}from`, MSG.FLD_01('출발지를'));
  if (!to) throw badField(`${prefix}to`, MSG.FLD_01('도착지를'));
  const raw = input?.oneWayKm as unknown;
  if (raw == null || raw === '') throw badField(`${prefix}oneWayKm`, MSG.FLD_01('편도 거리를'));
  const n = typeof raw === 'number' ? raw : Number.NaN;
  if (!Number.isInteger(n)) throw badField(`${prefix}oneWayKm`, '형식 오류');
  if (n <= 0) throw badField(`${prefix}oneWayKm`, MSG.V2_43);
  if (n > 1000) throw badField(`${prefix}oneWayKm`, MSG.V2S_13);
  return { from, to, oneWayKm: n };
}

/**
 * 좌표 네 칸(16.1). 모두 있으면 가짜 조회기로 도로 거리(직선 거리 × 1.25, 소수 한 자리), 하나도 없으면 null(조회 안 함),
 * 일부만 있으면 400(빠진 첫 칸).
 */
function lookupRoad(input: Partial<RouteInput>): number | null {
  const keys = ['fromLat', 'fromLng', 'toLat', 'toLng'] as const;
  const given = keys.filter((k) => input[k] != null);
  if (given.length === 0) return null;
  const missing = keys.find((k) => input[k] == null || !Number.isFinite(Number(input[k])));
  if (missing) throw badField(missing, '좌표는 네 칸을 모두 보내야 합니다');
  const [la1, lo1, la2, lo2] = keys.map((k) => (Number(input[k]) * Math.PI) / 180);
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  const straight = 2 * 6371 * Math.asin(Math.sqrt(h));
  return Math.round(straight * 1.25 * 10) / 10;
}

/** GET /api/employees/{id}/routes (lastUsedAt과 마지막 저장 시각 중 늦은 쪽이 최근인 순, 같으면 ID가 큰 순) */
export function listRoutes(employeeId: string): PersonalRoute[] {
  const d = freshDb() as RouteDb;
  const recent = (r: StoredRoute) => Math.max(t2ms(r.lastUsedAt) || 0, t2ms(r.savedAt) || 0);
  const list = [...routesOf(d, employeeId)].sort((a, b) => recent(b) - recent(a) || routeNo(b.id) - routeNo(a.id));
  return list.map(routeView);
}

/** POST /api/employees/{id}/routes. 같은 출발지·도착지면 편도 거리만 바꿈(서버는 200). 좌표 없이 다시 저장하면 전에 조회한 도로 거리를 그대로 둔다 */
export function saveRoute(employeeId: string, input: RouteInput): PersonalRoute {
  const at = clock();
  const d = freshDb(at) as RouteDb;
  const list = routesOf(d, employeeId);
  const v = checkRouteInput(input);
  const road = lookupRoad(input);
  let r = list.find((x) => x.from === v.from && x.to === v.to);
  if (r) {
    r.oneWayKm = v.oneWayKm;
    if (road != null) r.roadKm = road;
    r.savedAt = iso(at);
  } else {
    r = { id: nextRouteId(d), from: v.from, to: v.to, oneWayKm: v.oneWayKm, lastUsedAt: null, createdAt: iso(at), savedAt: iso(at), roadKm: road };
    list.push(r);
  }
  fx.commit(d);
  return routeView(r);
}

/** DELETE /api/employees/{id}/routes/{routeId}. 이미 만든 운행은 그대로 */
export function deleteRoute(employeeId: string, routeId: string): void {
  const d = freshDb() as RouteDb;
  const list = routesOf(d, employeeId);
  const i = list.findIndex((r) => r.id === routeId);
  if (i === -1) throw notFound('구간', routeId);
  list.splice(i, 1);
  fx.commit(d);
}

/** 구간 거리 운행에 넣지 못하는 칸(16.2). 빈 글자·null은 보내지 않은 것으로 본다 */
const ROUTE_NO_ODO_FIELDS = ['startOdo', 'endOdo', 'startPhotoId', 'endPhotoId', 'manualReason', 'endPhotoMissingReason'] as const;
const ROUTE_NO_ODO_MESSAGE = '구간 거리로 기록하는 운행에는 누적 주행거리, 계기판 사진, 사유를 넣지 않습니다.';
function routeNoOdo(field: string) {
  return new ApiError(400, 'ROUTE_NO_ODO', ROUTE_NO_ODO_MESSAGE, { field });
}

/** POST /api/trips + route (구간 거리 운행 한 건, 하루에 한 번) */
export function createRouteTrip(input: RouteTripInput, requestId: string): Trip {
  const at = clock();
  const d = freshDb(at) as RouteDb;
  const again = replay(d, requestId);
  if (again) return again;
  const raw = input as RouteTripInput & Partial<Record<(typeof ROUTE_NO_ODO_FIELDS)[number], unknown>>;
  const odoField = ROUTE_NO_ODO_FIELDS.find((f) => raw[f] != null && raw[f] !== '');
  if (odoField) throw routeNoOdo(odoField);
  const v = d.vehicles.find((x) => x.id === input.vehicleId);
  if (!v || v.deletedAt) throw badField('vehicleId', `차량 ${input.vehicleId} 없음`);
  if (v.kind !== 'personal') throw new ApiError(400, 'ROUTE_PERSONAL_ONLY', '구간 거리는 개인차량 기록에만 쓸 수 있습니다. 내 개인차량을 골라 주세요.', { field: 'vehicleId' });
  const emp = d.employees.find((e) => e.id === input.employeeId);
  if (!emp) throw badField('employeeId', `사원 ${input.employeeId} 없음`);
  if (v.ownerEmployeeId && v.ownerEmployeeId !== emp.id) throw new ApiError(403, 'PERSONAL_NOT_OWNER', '다른 사람의 개인차량입니다. 내 차를 골라 주세요.', { field: 'vehicleId' });
  const r = checkRouteInput(input.route, 'route.');
  const roundTrip = input.route.roundTrip === true;
  // routeId: 빼거나 null이면 목록과 잇지 않는다. 보냈는데 이 사람의 구간이 아니면 400
  const mine = routesOf(d, emp.id);
  let routeId: string | null = null;
  let picked: StoredRoute | undefined;
  if (trimmed(input.route.routeId)) {
    picked = mine.find((x) => x.id === trimmed(input.route.routeId));
    if (!picked) throw badField('route.routeId', `구간 ${trimmed(input.route.routeId)} 없음`);
    routeId = picked.id;
  }
  if (!trimmed(input.startedAt)) throw badField('startedAt', MSG.FLD_01('출발 시각을'));
  if (!trimmed(input.endedAt)) throw badField('endedAt', MSG.FLD_01('도착 시각을'));
  const start = editedTime('startedAt', input.startedAt, at);
  const end = editedTime('endedAt', input.endedAt, at);
  if (!(end > start)) throw badField('endedAt', '도착 시각이 출발 시각보다 늦어야 합니다', 'TIME_REVERSED');
  const costs = { tollCost: input.tollCost ?? 0, parkingCost: input.parkingCost ?? 0, dailyAllowance: input.dailyAllowance ?? 0, holidayPay: input.holidayPay ?? 0, etcCost: input.etcCost ?? 0 };
  for (const [f, n] of Object.entries(costs)) if (n < 0) throw badField(f, `${f}는 0 이상`);
  // 도로 거리: 이 사람의 구간 중 출발지·도착지가 같은 구간(보낸 routeId의 구간이 같으면 그것)의 roadKm. 운행을 만들 때 따로 조회하지 않는다
  const same = picked && picked.from === r.from && picked.to === r.to ? picked : mine.find((x) => x.from === r.from && x.to === r.to);
  const routeKm = same?.roadKm ?? null;
  if (picked) picked.lastUsedAt = iso(at);
  const project = d.projects.find((p) => p.code === trimmed(input.projectCode));
  const expenseAccount = trimmed(input.expenseAccount);
  let t: Trip = {
    ...fx.emptyTrip(),
    id: '',
    status: 'completed',
    vehicleId: v.id,
    kind: v.kind,
    plateNo: v.plateNo,
    model: v.model,
    employeeId: emp.id,
    employeeName: emp.name,
    department: emp.department,
    projectCode: trimmed(input.projectCode),
    projectName: trimmed(input.projectName) || project?.name || '',
    origin: r.from,
    destination: r.to,
    routeKm,
    route: { routeId, oneWayKm: r.oneWayKm, roundTrip },
    startedAt: iso(start),
    endedAt: iso(end),
    startOdo: null,
    endOdo: null,
    distanceKm: r.oneWayKm * (roundTrip ? 2 : 1),
    usage: input.usage === 'commute' ? 'commute' : 'general',
    clientName: trimmed(input.clientName),
    tripType: trimmed(input.tripType),
    accountTitle: trimmed(input.accountTitle) || expenseAccount,
    expenseAccount,
    memo: trimmed(input.memo),
    ...costs,
    reviewStatus: 'unconfirmed',
    startOdoSource: 'route',
    endOdoSource: 'route',
    startReading: '',
    endReading: '',
    stops: [],
    fuels: [],
    returnDate: kstDay(start),
    startPhotoConditions: [],
    returnDateHistory: [],
    edits: [],
    closedBy: null,
    closeBlock: null,
    objection: null,
    supplementedAt: null,
    organizedAt: iso(at),
    startOdoCarried: null,
    conditionalHours: 0,
  };
  t = saveNew(d, t, at, false);
  d.requests[requestId] = t.id;
  fx.commit(d);
  return view(d, t, at);
}

// ───────────────────────── 관리자 업무 API(17-final-scope.md 2장) ─────────────────────────

import type {
  AdminDispatch,
  AdminOverview,
  DispatchBar,
  DispatchBarState,
  DispatchGap,
  DispatchLegalAlert,
  DispatchTodo,
  DispatchVehicleRow,
  DispatchVehicleStatus,
  GapCandidate,
  GapRequestView,
  LedgerGapAckInput,
  LedgerListResponse,
  LedgerRemaining,
  LedgerRow,
  LedgerRowGap,
  LedgerVehicleItem,
  LedgerVehicleState,
  OverviewOutNow,
  OverviewOverdueReturn,
  OverviewPersonRow,
  OverviewVehicleRow,
  RecordRequest,
  RecordRequestCreateInput,
  RecordRequestItem,
  RecordRequestKind,
  RecordRequestListResponse,
  RecordRequestState,
  VehicleKind,
  VehicleLedger,
  WhoDroveReservation,
  WhoDroveResult,
  WhoDroveTrip,
} from './types';

function parseAtKst(atRaw: string): { ms: number; iso: string } {
  const s = trimmed(atRaw);
  if (!s) throw badField('at', '일시를 입력해 주세요');
  let norm = s;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) norm = `${s}:00+09:00`;
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(s)) norm = `${s}+09:00`;
  else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) norm = `${s.replace(' ', 'T')}:00+09:00`;
  const msv = t2ms(norm);
  if (Number.isNaN(msv)) throw badField('at', `at 형식 오류: ${s}`);
  return { ms: msv, iso: iso(msv) };
}

/** GET /api/admin/who-drove?plate=&at= */
export function whoDrove(query: { plate?: string; at: string }): WhoDroveResult {
  const now = clock();
  const parsed = parseAtKst(query.at);
  const d = freshDb(now);
  const plateKey = trimmed(query.plate).replace(/\s+/g, '');
  let matchedVehicle: { id: string; plateNo: string; model: string } | null = null;
  if (plateKey) {
    const v = d.vehicles.find((x) => !x.deletedAt && (x.plateNo.replace(/\s+/g, '') === plateKey || x.id === trimmed(query.plate)));
    if (!v) return { at: parsed.iso, vehicle: null, trips: [], reservations: [] };
    matchedVehicle = { id: v.id, plateNo: v.plateNo, model: v.model };
  }

  const allTrips = fx.liveTrips().filter((t) => !isCancelled(t) && (!matchedVehicle || t.vehicleId === matchedVehicle.id));
  const covering: WhoDroveTrip[] = [];
  const within3h: { gap: number; item: WhoDroveTrip }[] = [];
  let before: { gap: number; item: WhoDroveTrip } | null = null;
  let after: { gap: number; item: WhoDroveTrip } | null = null;

  for (const t of allTrips) {
    const s = t2ms(t.startedAt);
    const e = t.endedAt ? t2ms(t.endedAt) : Math.max(s, now);
    if (Number.isNaN(s) || Number.isNaN(e)) continue;
    const base: Omit<WhoDroveTrip, 'match'> = {
      tripId: t.id,
      vehicleId: t.vehicleId,
      plateNo: t.plateNo,
      model: t.model,
      employeeName: t.employeeName,
      department: t.department,
      startAt: t.startedAt,
      endAt: t.endedAt,
      origin: t.origin,
      destination: t.destination,
      status: t.status ?? (t.endedAt ? 'completed' : 'in_use'),
    };
    if (s <= parsed.ms && parsed.ms <= e) {
      covering.push({ ...base, match: 'covering' });
    } else {
      const gap = parsed.ms < s ? s - parsed.ms : parsed.ms - e;
      if (gap <= 3 * HOUR) within3h.push({ gap, item: { ...base, match: 'nearest' } });
      if (parsed.ms < s) {
        if (!after || gap < after.gap) after = { gap, item: { ...base, match: 'after' } };
      } else if (!before || gap < before.gap) {
        before = { gap, item: { ...base, match: 'before' } };
      }
    }
  }

  covering.sort((a, b) => t2ms(a.startAt) - t2ms(b.startAt));
  let trips: WhoDroveTrip[] = covering;
  if (trips.length === 0 && within3h.length > 0) {
    within3h.sort((a, b) => a.gap - b.gap || t2ms(a.item.startAt) - t2ms(b.item.startAt));
    const bestGap = within3h[0].gap;
    trips = matchedVehicle
      ? within3h.filter((x) => x.gap === bestGap).map((x) => x.item)
      : within3h.slice(0, 5).map((x) => x.item);
  }

  const reservations: WhoDroveReservation[] = d.reservations
    .filter((r) => {
      if (r.status === 'cancelled' || r.status === 'cancelled_by_admin') return false;
      if (matchedVehicle && r.vehicleId !== matchedVehicle.id) return false;
      const s = t2ms(r.startAt);
      const e = t2ms(r.endAt);
      return !Number.isNaN(s) && !Number.isNaN(e) && s <= parsed.ms && parsed.ms <= e;
    })
    .sort((a, b) => t2ms(a.startAt) - t2ms(b.startAt))
    .map((r) => ({
      id: r.id,
      vehicleId: r.vehicleId,
      plateNo: r.plateNo,
      model: r.model,
      employeeName: r.employeeName,
      department: r.department,
      startAt: r.startAt,
      endAt: r.endAt,
      destination: r.destination,
      status: r.status,
    }));

  const sides = matchedVehicle && covering.length === 0;
  return {
    at: parsed.iso,
    vehicle: matchedVehicle,
    trips,
    reservations,
    before: sides ? (before as { item: WhoDroveTrip } | null)?.item ?? null : null,
    after: sides ? (after as { item: WhoDroveTrip } | null)?.item ?? null : null,
  };
}

export const RECORD_REQUEST_KIND_LABEL: Record<RecordRequestKind, string> = {
  arrival_missing: '도착 기록 없음',
  destination_empty: '도착지 비어 있음',
  supplement: '보완 전',
  organize_overdue: '정리 기한 지남',
  mismatch: '숫자 확인 필요',
  reservation_check: '예약 출발 확인',
  gap_fill: '운행 기록',
};

/** 자동 집계에서 기록 요청 대상에 드는 운행이면 사유 종류를, 아니면 null을 돌려준다 */
export function classifyRequestTarget(t: Trip, reservations: Reservation[], now: number): RecordRequestKind | null {
  if (isCancelled(t)) return null;
  if (isOpen(t)) {
    const sch = checkReturn(t, reservations, now);
    if (sch?.overdue || t.checks.some((c) => c.code === 'OPEN_TOO_LONG')) return 'arrival_missing';
    return null;
  }
  if (t.needsSupplement) return 'supplement';
  if (t.checks.some((c) => c.code === 'ORGANIZE_OVERDUE')) return 'organize_overdue';
  if (!trimmed(t.destination)) return 'destination_empty';
  if (!isRouteTrip(t) && (t.startOdo == null || t.endOdo == null) && t.startReading !== 'pending' && t.endReading !== 'pending') {
    return 'arrival_missing';
  }
  if (t.reviewStatus !== 'confirmed' && t.level === 'mismatch') return 'mismatch';
  return null;
}

/** 담당자가 목록·상세에서 직접 고른 운행의 기록 요청 종류 */
export function requestKindForSelectedTrip(t: Trip, reservations: Reservation[], now = Date.now()): RecordRequestKind {
  const auto = classifyRequestTarget(t, reservations, now);
  if (auto) return auto;
  if (isOpen(t)) return 'arrival_missing';
  if (!trimmed(t.destination)) return 'destination_empty';
  return 'mismatch';
}

export function formatRequestItemLabel(t: Trip, kind: RecordRequestKind): string {
  const day = kstDay(t2ms(t.startedAt));
  const md = `${Number(day.slice(5, 7))}.${Number(day.slice(8, 10))}`;
  let word = RECORD_REQUEST_KIND_LABEL[kind];
  if (kind === 'destination_empty') {
    word = '도착지 없음';
  } else if (kind === 'organize_overdue') {
    const ovd = t.checks.find((c) => c.code === 'ORGANIZE_OVERDUE');
    const m = ovd?.reason.match(/도착 후\s*(\d+)일/);
    word = m ? `정리 안 됨 ${m[1]}일` : '정리 안 됨';
  } else if (kind === 'supplement') {
    word = '다음 값으로 마무리';
  } else if (kind === 'mismatch' && t.reasonWord) {
    word = t.reasonWord;
  }
  return `${md} ${t.model} ${word}`;
}

function isRequestItemResolved(t: Trip | undefined, kind: RecordRequestKind, rsv?: Reservation): boolean {
  // 예약 확인 요청: 예약이 출발(in_use·returned)·취소되어 active가 아니면 닫힘(서버 record_requests.go와 같음)
  if (kind === 'reservation_check') return !rsv || rsv.status !== 'active';
  if (!t || isCancelled(t)) return true;
  switch (kind) {
    case 'arrival_missing':
      return !isOpen(t) && (isRouteTrip(t) || (t.startOdo != null && t.endOdo != null));
    case 'destination_empty':
    case 'organize_overdue':
      return trimmed(t.destination) !== '';
    case 'supplement':
      return !t.needsSupplement;
    case 'mismatch':
      return t.reviewStatus === 'confirmed' || t.level !== 'mismatch';
    default:
      return false;
  }
}

/** 기록 없는 구간 요청이 닫혔나: 구간에 운행이 생겼거나(뒤 운행의 앞 운행이 바뀜) 이상 없음·운행 취소(서버 requestConditionMet) */
function gapRequestDone(d: FixtureDb, it: RecordRequestItem, byId: Map<string, Trip>): boolean {
  if (d.ledgerGapAcks?.[`${it.vehicleId}:${it.afterTripId}:${it.beforeTripId}`]) return true;
  const before = byId.get(it.beforeTripId ?? '');
  const after = byId.get(it.afterTripId ?? '');
  if (!before || isCancelled(before) || !after || isCancelled(after)) return true;
  const prev = previousTrip(before, [...byId.values()].filter((t) => !isCancelled(t)));
  return !prev || prev.id !== it.afterTripId;
}

/** 요청 항목의 조건이 채워졌나(직원 답과 상관없이) */
function requestConditionMet(d: FixtureDb, it: RecordRequestItem, byId: Map<string, Trip>): boolean {
  if (it.kind === 'gap_fill') return gapRequestDone(d, it, byId);
  const t = byId.get(it.tripId);
  const x = it as RecordRequestItem & { wasCheck?: boolean; editCount?: number };
  // 서버와 같음: 확인 필요(check) 운행을 골라 요청했으면 확인·정상이 되거나 운행을 고쳐야 닫힌다
  if (it.kind === 'mismatch' && x.wasCheck && t && !isCancelled(t)) {
    const edited = (t.edits ?? [])
      .slice(Math.max(0, x.editCount ?? 0))
      .some((e) => e.fields.some((f) => ['startOdo', 'endOdo', 'startedAt', 'endedAt', 'destination', 'objection', 'startPhoto', 'endPhoto'].includes(f)));
    return t.reviewStatus === 'confirmed' || t.level === 'ok' || edited;
  }
  return isRequestItemResolved(t, it.kind, d.reservations.find((r) => r.id === it.reservationId));
}

/** 요청함 → 답함(글만) / 수정함(기록을 고침). 조건이 다른 길로 채워졌으면 수정함 */
function requestItemState(it: RecordRequestItem, cond: boolean): RecordRequestState {
  if (it.fixed?.length) return 'fixed';
  if (trimmed(it.reply)) return 'replied';
  return cond ? 'fixed' : 'requested';
}

function syncRecordRequests(d: FixtureDb, live: Trip[], now: number): boolean {
  if (!d.recordRequests?.length) return false;
  const byId = new Map(live.map((t) => [t.id, t]));
  let changed = false;
  for (const req of d.recordRequests) {
    for (const it of req.items) {
      const cond = requestConditionMet(d, it, byId);
      const state = requestItemState(it, cond);
      // 직원이 답했으면(글이나 고친 칸) 직원 홈에서 빠진다. 판단은 담당자가 한다
      const resolved = Boolean(req.resolvedAt) || cond || Boolean(trimmed(it.reply)) || Boolean(it.fixed?.length);
      if (it.state !== state || Boolean(it.resolved) !== resolved) {
        it.state = state;
        it.resolved = resolved;
        changed = true;
      }
    }
    if (req.resolvedAt) continue;
    if (req.items.every((it) => it.resolved)) {
      req.resolvedAt = iso(now);
      changed = true;
    }
  }
  return changed;
}

/** 이 운행에 걸린 직원의 열린 요청 항목 */
function openRequestItemsOf(d: FixtureDb, emp: string, tripId: string): RecordRequestItem[] {
  const out: RecordRequestItem[] = [];
  for (const req of d.recordRequests ?? []) {
    if (req.resolvedAt || req.employeeId !== emp) continue;
    for (const it of req.items) if (it.tripId === tripId && !it.resolved) out.push(it);
  }
  return out;
}

/** 직원 답(한 줄 답, 고친 칸)을 이 운행의 열린 요청 항목에 남긴다(서버 answerRecordRequests) */
function answerRecordRequests(d: FixtureDb, emp: string, tripId: string, reply: string, fields: string[], at: number) {
  if (!reply && fields.length === 0) return;
  for (const it of openRequestItemsOf(d, emp, tripId)) {
    if (reply) it.reply = reply;
    it.fixed = [...new Set([...(it.fixed ?? []), ...fields])];
    it.repliedAt = iso(at);
  }
}

/** POST /api/admin/record-requests */
export function createRecordRequests(input: RecordRequestCreateInput): RecordRequestListResponse {
  const now = clock();
  const live = fx.liveTrips();
  const d = fx.db();
  syncRecordRequests(d, live, now);
  if (input.gap) return createGapRequest(d, live, input, now);

  const uniqueIds = [...new Set((input.tripIds ?? []).map((id) => trimmed(id)).filter(Boolean))];
  if (uniqueIds.length === 0) throw badField('tripIds', '요청할 운행을 골라 주세요');

  const byId = new Map(live.map((t) => [t.id, t]));
  const picked: Trip[] = [];
  for (const id of uniqueIds) {
    const t = byId.get(id);
    if (!t) throw notFound('운행', id);
    if (!isCancelled(t)) picked.push(t);
  }
  if (picked.length === 0) throw badField('tripIds', '요청할 운행을 골라 주세요');

  const groups = new Map<string, Trip[]>();
  for (const t of picked) {
    const list = groups.get(t.employeeId) ?? [];
    list.push(t);
    groups.set(t.employeeId, list);
  }

  d.recordRequests ??= [];
  let seq = Math.max(d.recordRequestSeq ?? 0, d.recordRequests.length);
  const created: RecordRequest[] = [];
  const note = trimmed(input.note);

  for (const [employeeId, list] of groups) {
    seq += 1;
    const sorted = [...list].sort((a, b) => t2ms(a.startedAt) - t2ms(b.startedAt));
    const emp = d.employees.find((e) => e.id === employeeId);
    const items: RecordRequestItem[] = sorted.map((t) => {
      const kind = requestKindForSelectedTrip(t, d.reservations, now);
      const wasCheck = kind === 'mismatch' && t.level !== 'mismatch' && !t.checks.some((c) => c.code === 'ODO_MISSING');
      return {
        tripId: t.id,
        kind,
        label: formatRequestItemLabel(t, kind),
        state: 'requested',
        ...(wasCheck ? { wasCheck: true, editCount: t.edits?.length ?? 0 } : {}),
      };
    });
    const req: RecordRequest = {
      id: `RR${String(seq).padStart(2, '0')}`,
      employeeId,
      employeeName: emp?.name ?? sorted[0].employeeName,
      department: emp?.department ?? sorted[0].department,
      tripIds: items.map((it) => it.tripId),
      items,
      ...(note ? { note } : {}),
      createdAt: iso(now),
      resolvedAt: null,
    };
    d.recordRequests.unshift(req);
    created.push(req);
  }
  d.recordRequestSeq = seq;
  fx.commit(d);
  return { requests: created };
}

/** "12.17~12.20 쏘나타 운행을 기록해 주세요"(하루면 "12.17 …"). 서버 gapItemLabel */
function gapItemLabel(from: string, to: string, car: string): string {
  const day = (s: string) => {
    const k = kstDay(t2ms(s));
    return k ? `${k.slice(5, 7)}.${k.slice(8, 10)}` : '';
  };
  const a = day(from);
  const b = day(to);
  return `${b && b !== a ? `${a}~${b}` : a} ${car || '차량'} 운행을 기록해 주세요`.trim();
}

/** 기록 없는 구간을 탔을 수 있는 사람: 구간에 예약한 사람 → 앞 운전자 → 뒤 운전자(한 사람 한 번). 서버 gapCandidatesOf */
function gapCandidatesOf(d: FixtureDb, vehicleId: string, prev: Trip, before: Trip): GapCandidate[] {
  const out: GapCandidate[] = [];
  const push = (c: GapCandidate) => {
    if (!c.employeeId || out.some((x) => x.employeeId === c.employeeId)) return;
    const emp = d.employees.find((e) => e.id === c.employeeId);
    out.push({ ...c, employeeName: c.employeeName || emp?.name || '', department: c.department || emp?.department || '' });
  };
  const fromMs = t2ms(prev.endedAt);
  const toMs = t2ms(before.startedAt);
  if (!Number.isNaN(fromMs) && !Number.isNaN(toMs) && toMs > fromMs) {
    d.reservations
      .filter((r) => {
        if (r.vehicleId !== vehicleId || r.status === 'cancelled' || r.status === 'cancelled_by_admin') return false;
        if (r.tripId != null || before.reservationId === r.id || prev.reservationId === r.id) return false;
        return t2ms(r.startAt) < toMs && t2ms(r.endAt) > fromMs;
      })
      .sort((a, b) => t2ms(a.startAt) - t2ms(b.startAt))
      .forEach((r) => push({ employeeId: r.employeeId, employeeName: r.employeeName, department: r.department, role: 'reservation', at: r.startAt }));
  }
  if (prev.endedAt) push({ employeeId: prev.employeeId, employeeName: prev.employeeName, department: prev.department, role: 'prev', at: prev.endedAt });
  push({ employeeId: before.employeeId, employeeName: before.employeeName, department: before.department, role: 'next', at: before.startedAt });
  return out;
}

/** 구간(앞→뒤)별 가장 최근 입력 요청 */
function gapRequestOf(d: FixtureDb, afterId: string, beforeId: string): GapRequestView | null {
  let best: GapRequestView | null = null;
  for (const req of d.recordRequests ?? []) {
    for (const it of req.items) {
      if (it.kind !== 'gap_fill' || it.afterTripId !== afterId || it.beforeTripId !== beforeId) continue;
      if (best && t2ms(req.createdAt) <= t2ms(best.at)) continue;
      best = {
        id: req.id,
        at: req.createdAt,
        employeeId: req.employeeId,
        employeeName: req.employeeName,
        state: it.state ?? 'requested',
        open: !req.resolvedAt && !it.resolved,
        ...(it.reply ? { reply: it.reply, repliedAt: it.repliedAt ?? null } : {}),
      };
    }
  }
  return best;
}

/** 기록 없는 구간 줄(뒤 운행 t에 ODO_GAP). 차량별 장부와 GET /api/admin/trips/{id}/gap이 같이 쓴다 */
function gapRowOf(d: FixtureDb, vehicleId: string, prev: Trip, t: Trip, reqMap: Map<string, string>): LedgerRowGap {
  const fromMs = t2ms(prev.endedAt);
  const toMs = t2ms(t.startedAt);
  const holder =
    !Number.isNaN(fromMs) && !Number.isNaN(toMs)
      ? d.reservations.find((r) => {
          if (r.vehicleId !== vehicleId || r.status === 'cancelled' || r.status === 'cancelled_by_admin') return false;
          if (r.tripId != null || t.reservationId === r.id || prev.reservationId === r.id) return false;
          const rs = t2ms(r.startAt);
          const re = t2ms(r.endAt);
          return !Number.isNaN(rs) && !Number.isNaN(re) && rs < toMs && re > fromMs;
        }) ?? null
      : null;
  const candidates = gapCandidatesOf(d, vehicleId, prev, t);
  const request = gapRequestOf(d, prev.id, t.id);
  return {
    type: 'gap',
    vehicleId,
    afterTripId: prev.id,
    beforeTripId: t.id,
    fromOdo: prev.endOdo ?? 0,
    toOdo: t.startOdo ?? 0,
    km: (t.startOdo ?? 0) - (prev.endOdo ?? 0),
    from: prev.endedAt ?? '',
    to: t.startedAt,
    reservation: holder ? { id: holder.id, employeeId: holder.employeeId, employeeName: holder.employeeName, department: holder.department } : null,
    candidates,
    defaultEmployeeId: (candidates.find((c) => c.role === 'reservation') ?? candidates.find((c) => c.role === 'prev'))?.employeeId ?? '',
    requestedAt: request?.open ? request.at : (reqMap.get(t.id) ?? null),
    request,
    ack: d.ledgerGapAcks?.[`${vehicleId}:${prev.id}:${t.id}`] ?? null,
  };
}

/** 뒤 운행 id 앞의 기록 없는 구간(없으면 null) */
function gapBefore(d: FixtureDb, live: Trip[], beforeId: string): LedgerRowGap | null {
  const t = live.find((x) => x.id === beforeId);
  if (!t || isCancelled(t) || isRouteTrip(t) || t.startOdo == null || !t.checks.some((c) => c.code === 'ODO_GAP')) return null;
  const same = live.filter((x) => x.vehicleId === t.vehicleId && !isCancelled(x) && !isRouteTrip(x));
  const prev = previousTrip(t, same);
  if (!prev || prev.endOdo == null || t.startOdo - prev.endOdo <= RULES.gapMinKm) return null;
  return gapRowOf(d, t.vehicleId, prev, t, openRequestTimeByTrip(d));
}

/** GET /api/admin/trips/{id}/gap — 이 운행 바로 앞의 기록 없는 구간(없으면 404 NO_GAP) */
export function getTripGap(tripId: string): LedgerRowGap {
  const now = clock();
  const live = fx.liveTrips();
  const d = fx.db();
  if (syncRecordRequests(d, live, now)) fx.commit(d);
  const g = gapBefore(d, live, trimmed(tripId));
  if (!g) throw new ApiError(404, 'NO_GAP', '이 운행 앞에 기록 없는 구간이 없습니다');
  return g;
}

/** POST /api/admin/record-requests { gap, employeeId } — 고른 사람에게 구간 운행 기록 요청(같은 구간의 열린 요청은 닫는다) */
function createGapRequest(d: FixtureDb, live: Trip[], input: RecordRequestCreateInput, now: number): RecordRequestListResponse {
  const ref = input.gap!;
  const empId = trimmed(input.employeeId);
  if (!trimmed(ref.beforeTripId)) throw badField('gap.beforeTripId', '기록 없는 구간 뒤 운행(beforeTripId)이 필요합니다');
  if (!empId) throw badField('employeeId', '요청 받을 사람(employeeId)을 골라 주세요');
  const g = gapBefore(d, live, trimmed(ref.beforeTripId));
  if (!g || (ref.afterTripId && g.afterTripId !== trimmed(ref.afterTripId))) throw notFound('기록 없는 구간', `${ref.afterTripId}→${ref.beforeTripId}`);
  const emp = d.employees.find((e) => e.id === empId);
  if (!emp) throw badField('employeeId', `사원 ${empId} 없음`);
  const nowIso = iso(now);
  d.recordRequests ??= [];
  for (const old of d.recordRequests) {
    if (!old.resolvedAt && old.items.some((it) => it.kind === 'gap_fill' && it.afterTripId === g.afterTripId && it.beforeTripId === g.beforeTripId)) old.resolvedAt = nowIso;
  }
  const seq = Math.max(d.recordRequestSeq ?? 0, d.recordRequests.length) + 1;
  const car = d.vehicles.find((v) => v.id === g.vehicleId)?.model ?? '';
  const req: RecordRequest = {
    id: `RR${String(seq).padStart(2, '0')}`,
    employeeId: emp.id,
    employeeName: emp.name,
    department: emp.department,
    tripIds: [],
    items: [
      {
        tripId: '',
        kind: 'gap_fill',
        label: gapItemLabel(g.from ?? '', g.to ?? '', car),
        vehicleId: g.vehicleId,
        afterTripId: g.afterTripId,
        beforeTripId: g.beforeTripId,
        from: g.from,
        to: g.to,
        fromOdo: g.fromOdo,
        toOdo: g.toOdo,
        state: 'requested',
      },
    ],
    ...(trimmed(input.note) ? { note: trimmed(input.note) } : {}),
    createdAt: nowIso,
    resolvedAt: null,
  };
  d.recordRequests.unshift(req);
  d.recordRequestSeq = seq;
  fx.commit(d);
  return { requests: [req] };
}

/** POST /api/admin/reservations/{id}/check-request — 출발 전 예약의 예약자에게 확인 요청(서버 record_requests.go) */
export function createReservationCheckRequest(reservationId: string, note = ''): { request: RecordRequest } {
  const now = clock();
  const live = fx.liveTrips();
  const d = fx.db();
  syncRecordRequests(d, live, now);
  const rv = d.reservations.find((r) => r.id === reservationId);
  if (!rv) throw notFound('예약', reservationId);
  if (rv.status !== 'active') throw new ApiError(409, 'RESERVATION_NOT_ACTIVE', '출발 전 예약만 확인을 요청할 수 있습니다');
  const nowIso = iso(now);
  d.recordRequests ??= [];
  for (const old of d.recordRequests) {
    if (!old.resolvedAt && old.items.some((it) => it.reservationId === rv.id)) old.resolvedAt = nowIso;
  }
  const seq = Math.max(d.recordRequestSeq ?? 0, d.recordRequests.length) + 1;
  const emp = d.employees.find((e) => e.id === rv.employeeId);
  const car = d.vehicles.find((v) => v.id === rv.vehicleId)?.model || rv.model || '차량';
  const k = kstDay(t2ms(rv.startAt));
  const label = `${k.slice(5, 7)}.${k.slice(8, 10)} ${hm(rv.startAt)} ${car} 예약 출발 확인`;
  const req: RecordRequest = {
    id: `RR${String(seq).padStart(2, '0')}`,
    employeeId: rv.employeeId,
    employeeName: emp?.name ?? rv.employeeName,
    department: emp?.department ?? rv.department,
    tripIds: [],
    items: [{ tripId: '', reservationId: rv.id, kind: 'reservation_check', label }],
    ...(trimmed(note) ? { note: trimmed(note) } : {}),
    createdAt: nowIso,
    resolvedAt: null,
  };
  d.recordRequests.unshift(req);
  d.recordRequestSeq = seq;
  fx.commit(d);
  return { request: req };
}

function openRequestTimeByReservation(d: FixtureDb): Map<string, string> {
  const map = new Map<string, string>();
  for (const req of d.recordRequests ?? []) {
    if (req.resolvedAt) continue;
    for (const it of req.items) {
      if (it.reservationId && !map.has(it.reservationId)) map.set(it.reservationId, req.createdAt);
    }
  }
  return map;
}

/** GET /api/record-requests?employeeId= */
export function listRecordRequests(employeeId: string): RecordRequestListResponse {
  const emp = trimmed(employeeId);
  if (!emp) throw badField('employeeId', 'employeeId 필요');
  const now = clock();
  const live = fx.liveTrips();
  const d = fx.db();
  if (syncRecordRequests(d, live, now)) fx.commit(d);
  const requests = (d.recordRequests ?? [])
    .filter((r) => r.employeeId === emp && !r.resolvedAt)
    .sort((a, b) => t2ms(b.createdAt) - t2ms(a.createdAt));
  return { requests };
}

/** GET /api/admin/record-requests?month= */
export function listAdminRecordRequests(month?: string): RecordRequestListResponse {
  const m = trimmed(month);
  if (m && !/^\d{4}-\d{2}$/.test(m)) throw badField('month', 'month는 YYYY-MM 형식');
  const now = clock();
  const live = fx.liveTrips();
  const d = fx.db();
  if (syncRecordRequests(d, live, now)) fx.commit(d);
  const byId = new Map(live.map((t) => [t.id, t]));
  const requests = (d.recordRequests ?? [])
    .filter((r) => {
      if (!m) return true;
      if (kstDay(t2ms(r.createdAt)).slice(0, 7) === m) return true;
      return r.tripIds.some((id) => {
        const t = byId.get(id);
        return t ? kstDay(t2ms(t.startedAt)).slice(0, 7) === m : false;
      });
    })
    .sort((a, b) => t2ms(b.createdAt) - t2ms(a.createdAt));
  return { requests };
}

/** GET /api/admin/overview?month=YYYY-MM&kind=corporate|personal (기본 corporate) */
export function getAdminOverview(monthArg?: string, kindArg: VehicleKind = 'corporate'): AdminOverview {
  const now = clock();
  const month = trimmed(monthArg) || kstDay(now).slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw badField('month', 'month는 YYYY-MM 형식');
  const kind: VehicleKind = kindArg === 'personal' ? 'personal' : 'corporate';

  const all = fx.liveTrips();
  const d = fx.db();
  if (syncRecordRequests(d, all, now)) fx.commit(d);

  const inMonth = all.filter((t) => t.kind === kind && kstDay(t2ms(t.startedAt)).slice(0, 7) === month);
  const cancelled = inMonth.filter(isCancelled).length;
  const active = inMonth.filter((t) => !isCancelled(t));
  const inProgress = active.filter(isOpen).length;
  const done = active.length - inProgress;
  const nonCancelledAll = all.filter((t) => !isCancelled(t));

  const waitingList = active.filter((t) => !isOpen(t) && t.reviewStatus !== 'confirmed' && (t.level === 'mismatch' || t.level === 'check'));
  const mismatch = waitingList.filter((t) => t.level === 'mismatch').length;
  const check = waitingList.filter((t) => t.level === 'check').length;

  const byKind: Partial<Record<RecordRequestKind, number>> = {};
  const targetPeople = new Set<string>();
  let targetCount = 0;
  for (const t of active) {
    const reqKind = classifyRequestTarget(t, d.reservations, now);
    if (!reqKind) continue;
    targetCount += 1;
    targetPeople.add(t.employeeId);
    byKind[reqKind] = (byKind[reqKind] ?? 0) + 1;
  }

  let gapCount = 0;
  let gapKm = 0;
  for (const t of active) {
    if (!t.checks.some((c) => c.code === 'ODO_GAP')) continue;
    gapCount += 1;
    const prev = previousTrip(t, nonCancelledAll);
    if (prev && prev.endOdo != null && t.startOdo != null && t.startOdo > prev.endOdo) {
      gapKm += t.startOdo - prev.endOdo;
    }
  }

  const overdueReturns: OverviewOverdueReturn[] = d.reservations
    .filter((r) => r.status === 'in_use' && !Number.isNaN(t2ms(r.endAt)) && now >= t2ms(r.endAt) + RULES.returnGraceMs)
    .sort((a, b) => t2ms(a.endAt) - t2ms(b.endAt))
    .map((r) => ({
      reservationId: r.id,
      tripId: r.tripId,
      plate: r.plateNo,
      model: r.model,
      employeeName: r.employeeName,
      department: r.department,
      endAt: r.endAt,
      minutesLate: Math.max(1, Math.floor((now - t2ms(r.endAt)) / 60_000)),
    }));

  const outNow: OverviewOutNow[] = all
    .filter((t) => !isCancelled(t) && isOpen(t) && t.kind === 'corporate')
    .map((t) => {
      const sch = checkReturn(t, d.reservations, now);
      const returnDue = sch?.plannedEndAt ?? null;
      const overdue = Boolean(sch?.overdue) || t.checks.some((c) => c.code === 'OPEN_TOO_LONG');
      return {
        tripId: t.id,
        plate: t.plateNo,
        model: t.model,
        employeeName: t.employeeName,
        department: t.department,
        startAt: t.startedAt,
        destination: trimmed(t.destination) || trimmed(t.suggestedDestination) || '',
        returnDue,
        overdue,
      };
    })
    .sort((a, b) => Number(!!b.overdue) - Number(!!a.overdue) || t2ms(a.startAt) - t2ms(b.startAt));

  const vehicles: OverviewVehicleRow[] = d.vehicles
    .filter((v) => v.kind === 'corporate' && !v.deletedAt)
    .map((v) => {
      const vTrips = active.filter((t) => t.vehicleId === v.id);
      const vReady = vTrips.filter((t) => companyReady('logbook', t));
      return {
        vehicleId: v.id,
        plate: v.plateNo,
        model: v.model,
        trips: vReady.length,
        km: vReady.reduce((s, t) => s + Math.max(0, t.distanceKm ?? 0), 0),
        waiting: vTrips.filter((t) => !isOpen(t) && t.reviewStatus !== 'confirmed' && (t.level === 'mismatch' || t.level === 'check')).length,
        gaps: vTrips.filter((t) => t.checks.some((c) => c.code === 'ODO_GAP')).length,
      };
    });

  const byPerson = new Map<string, Trip[]>();
  for (const t of active) {
    const list = byPerson.get(t.employeeId) ?? [];
    list.push(t);
    byPerson.set(t.employeeId, list);
  }
  const people: OverviewPersonRow[] = [...byPerson.entries()]
    .map(([employeeId, pTrips]) => {
      const emp = d.employees.find((e) => e.id === employeeId);
      const pReady = pTrips.filter((t) => (t.kind === 'personal' ? companyReady('personal', t) : companyReady('logbook', t)));
      return {
        employeeId,
        name: emp?.name ?? pTrips[0].employeeName,
        department: emp?.department ?? pTrips[0].department,
        trips: pReady.length,
        km: pReady.reduce((s, t) => s + Math.max(0, t.distanceKm ?? 0), 0),
        waiting: pTrips.filter((t) => !isOpen(t) && t.reviewStatus !== 'confirmed' && (t.level === 'mismatch' || t.level === 'check')).length,
        requestTargets: pTrips.filter((t) => classifyRequestTarget(t, d.reservations, now) != null).length,
      };
    })
    .sort((a, b) => b.requestTargets - a.requestTargets || b.waiting - a.waiting || b.km - a.km);

  return {
    month,
    basis: '출발일 기준 · 취소 제외',
    trips: {
      total: active.length,
      done,
      inProgress,
      cancelled,
    },
    review: {
      waiting: waitingList.length,
      mismatch,
      check,
    },
    requestTargets: {
      count: targetCount,
      people: targetPeople.size,
      byKind,
    },
    gaps: {
      count: gapCount,
      km: gapKm,
    },
    overdueReturns,
    outNow,
    vehicles,
    people,
  };
}

// ───────────────────────── 배차 현황 & 차량별 보기(17-final-scope.md 2.2·2.3) ─────────────────────────

function plannedEndForTrip(t: Trip, reservations: Reservation[]): string | null {
  if (t.reservationId) {
    const r = reservations.find((x) => x.id === t.reservationId && x.status !== 'cancelled' && x.status !== 'cancelled_by_admin');
    if (r?.endAt) return r.endAt;
  }
  const rDay = returnDay(t, reservations);
  return rDay ? `${rDay}T18:00:00+09:00` : null;
}

function openRequestTimeByTrip(d: FixtureDb): Map<string, string> {
  const map = new Map<string, string>();
  for (const req of d.recordRequests ?? []) {
    if (req.resolvedAt) continue;
    for (const id of req.tripIds) {
      if (!map.has(id)) map.set(id, req.createdAt);
    }
  }
  return map;
}

/** GET /api/admin/dispatch?date=YYYY-MM-DD (17-final-scope.md 2.2) */
export function getAdminDispatch(dateArg?: string): AdminDispatch {
  if (fx.mockMode() === 'dispatch-fail') throw new ApiError(500, 'INTERNAL', '배차 현황 실패(가짜 응답)');
  const now = clock();
  const today = kstDay(now);
  const date = trimmed(dateArg) || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badField('date', 'date는 YYYY-MM-DD 형식');

  const dayStart = Date.parse(`${date}T00:00:00+09:00`);
  const dayEnd = dayStart + DAY;
  const allTrips = fx.liveTrips();
  const d = fx.db();
  if (syncRecordRequests(d, allTrips, now)) fx.commit(d);
  const reqMap = openRequestTimeByTrip(d);
  const rsvReqMap = openRequestTimeByReservation(d);

  const corpVehicles = d.vehicles.filter((v) => v.kind === 'corporate' && !v.deletedAt);
  const legalAlerts = fixtureLegalAlertsSync(corpVehicles, today);
  const alertByVehicle = new Map<string, DispatchLegalAlert>();
  for (const a of legalAlerts) {
    const level: 'overdue' | 'due' = a.level === 'mismatch' ? 'overdue' : 'due';
    const cur = alertByVehicle.get(a.vehicleId);
    if (!cur || (cur.level === 'due' && level === 'overdue')) {
      alertByVehicle.set(a.vehicleId, {
        level,
        label: a.kind === 'inspection' ? '정기검사' : '의무보험',
        date: a.dueAt ?? today,
      });
    }
  }

  const summary = { late: 0, notStarted: 0, inUse: 0, scheduled: 0, returned: 0 };
  const todos: DispatchTodo[] = [];
  const vehicles: DispatchVehicleRow[] = [];

  for (const v of corpVehicles) {
    const vTrips = allTrips
      .filter((t) => t.vehicleId === v.id && !isCancelled(t) && !isRouteTrip(t))
      .sort((a, b) => t2ms(a.startedAt) - t2ms(b.startedAt));
    const linkedRsvIds = new Set<string>();
    for (const t of vTrips) if (t.reservationId) linkedRsvIds.add(t.reservationId);

    const vReservations = d.reservations
      .filter((r) => r.vehicleId === v.id && r.status !== 'cancelled' && r.status !== 'cancelled_by_admin')
      .sort((a, b) => t2ms(a.startAt) - t2ms(b.startAt));

    const barEntries: { bar: DispatchBar; startMs: number; endMs: number }[] = [];

    for (const t of vTrips) {
      const sMs = t2ms(t.startedAt);
      if (Number.isNaN(sMs)) continue;
      const sch = checkReturn(t, d.reservations, now);
      const plannedEndAt = sch?.plannedEndAt ?? plannedEndForTrip(t, d.reservations);
      let state: DispatchBarState;
      let eMs: number;
      if (isOpen(t)) {
        const isLate = Boolean(sch?.overdue) || t.checks.some((c) => c.code === 'OPEN_TOO_LONG');
        state = isLate ? 'late' : 'in_use';
        eMs = Math.max(sMs + 60_000, now);
      } else {
        const untidy = !trimmed(t.destination) || t.startOdo == null || t.endOdo == null;
        state = untidy ? 'returned_untidy' : 'returned';
        eMs = Math.max(sMs + 60_000, t2ms(t.endedAt));
      }
      if (sMs < dayEnd && eMs > dayStart) {
        const rsvDest = t.reservationId ? trimmed(vReservations.find((r) => r.id === t.reservationId)?.destination) : '';
        barEntries.push({
          startMs: sMs,
          endMs: eMs,
          bar: {
            id: t.id,
            tripId: t.id,
            reservationId: t.reservationId,
            state,
            startAt: t.startedAt,
            endAt: t.endedAt,
            plannedEndAt,
            employeeId: t.employeeId,
            employeeName: t.employeeName,
            department: t.department,
            destination: trimmed(t.destination) || trimmed(t.suggestedDestination) || rsvDest,
            overlap: false,
          },
        });
      }
    }

    for (const r of vReservations) {
      if (r.tripId || linkedRsvIds.has(r.id)) continue;
      const sMs = t2ms(r.startAt);
      const eMs = t2ms(r.endAt);
      if (Number.isNaN(sMs) || Number.isNaN(eMs)) continue;
      if (sMs < dayEnd && eMs > dayStart) {
        let state: DispatchBarState = 'scheduled';
        if (r.status === 'returned') state = 'returned';
        else if (now > sMs + 30 * 60_000) state = 'not_started';
        barEntries.push({
          startMs: sMs,
          endMs: Math.max(sMs + 60_000, eMs),
          bar: {
            id: r.id,
            tripId: null,
            reservationId: r.id,
            state,
            startAt: r.startAt,
            endAt: r.endAt,
            plannedEndAt: r.endAt,
            employeeId: r.employeeId,
            employeeName: r.employeeName,
            department: r.department,
            destination: trimmed(r.destination),
            overlap: false,
          },
        });
      }
    }

    barEntries.sort((a, b) => a.startMs - b.startMs);
    for (let i = 0; i < barEntries.length; i += 1) {
      for (let j = i + 1; j < barEntries.length; j += 1) {
        if (barEntries[i].startMs < barEntries[j].endMs && barEntries[j].startMs < barEntries[i].endMs) {
          barEntries[i].bar.overlap = true;
          barEntries[j].bar.overlap = true;
        }
      }
    }

    const bars = barEntries.map((x) => x.bar);
    for (const b of bars) {
      if (b.state === 'late') summary.late += 1;
      else if (b.state === 'not_started') summary.notStarted += 1;
      else if (b.state === 'in_use') summary.inUse += 1;
      else if (b.state === 'scheduled') summary.scheduled += 1;
      else if (b.state === 'returned' || b.state === 'returned_untidy') summary.returned += 1;
    }

    // 그 날의 기록 없는 구간(5km 초과만, 17-final-scope §3.2)
    const gaps: DispatchGap[] = [];
    for (const t of vTrips) {
      if (kstDay(t2ms(t.startedAt)) !== date) continue;
      const prev = previousTrip(t, vTrips);
      if (prev && prev.endOdo != null && t.startOdo != null && t.startOdo - prev.endOdo > RULES.gapMinKm) {
        const ackKey = `${v.id}:${prev.id}:${t.id}`;
        if (!d.ledgerGapAcks?.[ackKey]) {
          gaps.push({ afterTripId: prev.id, beforeTripId: t.id, km: t.startOdo - prev.endOdo, at: t.startedAt });
        }
      }
    }

    // 오른쪽 "지금" 상태 칸: 선택한 날과 무관하게 지금(now) 기준 가장 급한 것 하나
    const openT = vTrips.find(isOpen) ?? null;
    const openSch = openT ? checkReturn(openT, d.reservations, now) : null;
    const openPlanned = openSch?.plannedEndAt ?? (openT ? plannedEndForTrip(openT, d.reservations) : null);
    const openLate =
      openT != null &&
      (Boolean(openSch?.overdue) || openT.checks.some((c) => c.code === 'OPEN_TOO_LONG'));
    const nextUpcomingRsv =
      vReservations.find((r) => !r.tripId && !linkedRsvIds.has(r.id) && r.status === 'active' && t2ms(r.startAt) > now - 30 * 60_000) ?? null;

    // 오늘(또는 선택한 날) 미출발 예약
    const notStartedRsv =
      vReservations.find(
        (r) =>
          !r.tripId &&
          !linkedRsvIds.has(r.id) &&
          r.status === 'active' &&
          kstDay(t2ms(r.startAt)) === date &&
          now > t2ms(r.startAt) + 30 * 60_000,
      ) ?? null;

    // 도착 기록 없음(끝났는데 도착 누적거리가 없고 판독 대기 아님)
    const noArrivalTrip =
      [...vTrips].reverse().find((t) => !isOpen(t) && t.endOdo == null && t.endReading !== 'pending') ?? null;

    const endedTrips = vTrips.filter((t) => !isOpen(t) && t.endedAt != null).sort((a, b) => t2ms(b.endedAt) - t2ms(a.endedAt));
    const returnedTodayTrip = endedTrips.find((t) => kstDay(t2ms(t.endedAt)) === today) ?? null;
    const lastEndedTrip = endedTrips[0] ?? null;

    let status: DispatchVehicleStatus;
    if (v.status === 'maintenance') {
      status = { kind: 'maintenance', at: v.maintenanceUntil ?? null };
    } else if (openT && openLate) {
      const baseAt = openPlanned ?? openT.startedAt;
      const lateMinutes = Math.max(1, Math.floor((now - t2ms(baseAt)) / 60_000));
      const rsvDest = openT.reservationId ? trimmed(vReservations.find((r) => r.id === openT.reservationId)?.destination) : '';
      status = {
        kind: 'late',
        at: baseAt,
        employeeName: openT.employeeName,
        lateMinutes,
        tripId: openT.id,
        reservationId: openT.reservationId,
        next: nextUpcomingRsv ? { startAt: nextUpcomingRsv.startAt, employeeName: nextUpcomingRsv.employeeName } : null,
        requestedAt: reqMap.get(openT.id) ?? null,
      };
      todos.push({
        kind: 'late',
        at: baseAt,
        lateMinutes,
        vehicleId: v.id,
        model: v.model,
        plateNo: v.plateNo,
        employeeId: openT.employeeId,
        employeeName: openT.employeeName,
        department: openT.department,
        place: trimmed(openT.destination) || trimmed(openT.suggestedDestination) || rsvDest,
        tripId: openT.id,
        reservationId: openT.reservationId,
        requestedAt: reqMap.get(openT.id) ?? null,
      });
    } else if (notStartedRsv) {
      const lateMinutes = Math.max(1, Math.floor((now - t2ms(notStartedRsv.startAt)) / 60_000));
      status = {
        kind: 'not_started',
        at: notStartedRsv.startAt,
        employeeName: notStartedRsv.employeeName,
        lateMinutes,
        tripId: null,
        reservationId: notStartedRsv.id,
        requestedAt: rsvReqMap.get(notStartedRsv.id) ?? null,
      };
      todos.push({
        kind: 'not_started',
        at: notStartedRsv.startAt,
        lateMinutes,
        vehicleId: v.id,
        model: v.model,
        plateNo: v.plateNo,
        employeeId: notStartedRsv.employeeId,
        employeeName: notStartedRsv.employeeName,
        department: notStartedRsv.department,
        place: trimmed(notStartedRsv.destination),
        tripId: null,
        reservationId: notStartedRsv.id,
        requestedAt: rsvReqMap.get(notStartedRsv.id) ?? null,
      });
    } else if (noArrivalTrip) {
      const baseAt = noArrivalTrip.endedAt ?? noArrivalTrip.startedAt;
      status = {
        kind: 'no_arrival',
        at: baseAt,
        employeeName: noArrivalTrip.employeeName,
        tripId: noArrivalTrip.id,
        reservationId: noArrivalTrip.reservationId,
        requestedAt: reqMap.get(noArrivalTrip.id) ?? null,
      };
      todos.push({
        kind: 'no_arrival',
        at: baseAt,
        vehicleId: v.id,
        model: v.model,
        plateNo: v.plateNo,
        employeeId: noArrivalTrip.employeeId,
        employeeName: noArrivalTrip.employeeName,
        department: noArrivalTrip.department,
        place: trimmed(noArrivalTrip.destination),
        tripId: noArrivalTrip.id,
        reservationId: noArrivalTrip.reservationId,
        requestedAt: reqMap.get(noArrivalTrip.id) ?? null,
      });
    } else if (openT) {
      status = {
        kind: 'in_use',
        at: openT.startedAt,
        employeeName: openT.employeeName,
        tripId: openT.id,
        reservationId: openT.reservationId,
        next: openPlanned ? { startAt: openPlanned, employeeName: openT.employeeName } : null,
        requestedAt: reqMap.get(openT.id) ?? null,
      };
    } else if (returnedTodayTrip) {
      const untidy = !trimmed(returnedTodayTrip.destination);
      status = {
        kind: untidy ? 'returned_untidy' : 'returned',
        at: returnedTodayTrip.endedAt,
        employeeName: returnedTodayTrip.employeeName,
        tripId: returnedTodayTrip.id,
        requestedAt: reqMap.get(returnedTodayTrip.id) ?? null,
      };
    } else if (lastEndedTrip) {
      status = {
        kind: 'last_return',
        at: lastEndedTrip.endedAt,
        employeeName: lastEndedTrip.employeeName,
        tripId: lastEndedTrip.id,
      };
    } else {
      status = { kind: 'none', at: null };
    }

    vehicles.push({
      vehicleId: v.id,
      model: v.model,
      plateNo: v.plateNo,
      legalAlert: alertByVehicle.get(v.id) ?? null,
      maintenance: v.status === 'maintenance',
      bars,
      gaps,
      status,
    });
  }

  const todoRank: Record<DispatchTodo['kind'], number> = { late: 0, not_started: 1, no_arrival: 2 };
  todos.sort((a, b) => todoRank[a.kind] - todoRank[b.kind] || (b.lateMinutes ?? 0) - (a.lateMinutes ?? 0) || t2ms(a.at) - t2ms(b.at));

  return {
    date,
    now: iso(now),
    summary,
    vehicles,
    todos: todos.slice(0, 20),
  };
}

function buildOneVehicleLedger(
  d: FixtureDb,
  allTrips: Trip[],
  vehicleId: string,
  month: string,
): VehicleLedger {
  const v = d.vehicles.find((x) => x.id === vehicleId && x.kind === 'corporate' && !x.deletedAt);
  if (!v) throw notFound('법인차량', vehicleId);

  const allVTrips = allTrips
    .filter((t) => t.vehicleId === v.id && !isCancelled(t) && !isRouteTrip(t))
    .sort((a, b) => t2ms(a.startedAt) - t2ms(b.startedAt));
  const monthTrips = allVTrips.filter((t) => kstDay(t2ms(t.startedAt)).slice(0, 7) === month);
  const reqMap = openRequestTimeByTrip(d);

  const rows: LedgerRow[] = [];
  const gapRows: LedgerRowGap[] = [];

  for (const t of monthTrips) {
    const prev = previousTrip(t, allVTrips);
    if (prev && prev.endOdo != null && t.startOdo != null && t.startOdo - prev.endOdo > RULES.gapMinKm) {
      const gapRow = gapRowOf(d, v.id, prev, t, reqMap);
      rows.push(gapRow);
      gapRows.push(gapRow);
    }

    rows.push({
      type: 'trip',
      trip: {
        id: t.id,
        startedAt: t.startedAt,
        endedAt: t.endedAt,
        status: t.status ?? (t.endedAt ? 'completed' : 'in_use'),
        employeeName: t.employeeName,
        department: t.department,
        origin: t.origin,
        destination: t.destination,
        usage: t.usage,
        prevEndOdo: prev?.endOdo ?? null,
        startOdo: t.startOdo,
        endOdo: t.endOdo,
        distanceKm: t.distanceKm,
        usualDistanceKm: t.usualDistanceKm ?? null,
        verdict: t.level,
        reasonWord: t.reasonWord ?? '',
        reasonMore: t.reasonMore ?? 0,
        reviewStatus: t.reviewStatus,
      },
    });
  }

  const inUseCount = monthTrips.filter(isOpen).length;
  const mismatchCount = monthTrips.filter((t) => !isOpen(t) && t.reviewStatus !== 'confirmed' && t.level === 'mismatch').length;
  const waitingCount = monthTrips.filter((t) => !isOpen(t) && t.reviewStatus !== 'confirmed' && (t.level === 'mismatch' || t.level === 'check')).length;
  const unackedGapCount = gapRows.filter((g) => !g.ack).length;
  const missingCount = monthTrips.filter((t) => !isOpen(t) && (t.startOdo == null || t.endOdo == null || !trimmed(t.destination))).length;

  const remaining: LedgerRemaining = {
    waiting: waitingCount,
    mismatch: mismatchCount,
    gaps: unackedGapCount,
    missing: missingCount,
    inUse: inUseCount,
  };

  let state: LedgerVehicleState;
  if (monthTrips.length === 0) {
    state = 'empty';
  } else if (waitingCount === 0 && inUseCount === 0 && missingCount === 0 && unackedGapCount === 0) {
    state = 'done';
  } else {
    state = 'todo';
  }

  const endedInMonth = monthTrips.filter((t) => !isOpen(t));
  const readyInMonth = monthTrips.filter((t) => companyReady('logbook', t));
  let lastOdo: number | null = null;
  for (let i = monthTrips.length - 1; i >= 0; i -= 1) {
    if (monthTrips[i].endOdo != null) {
      lastOdo = monthTrips[i].endOdo;
      break;
    }
  }

  return {
    vehicleId: v.id,
    model: v.model,
    plateNo: v.plateNo,
    month,
    state,
    remaining,
    summary: {
      doneTrips: endedInMonth.length,
      km: readyInMonth.reduce((s, t) => s + Math.max(0, t.distanceKm ?? 0), 0),
      confirmed: endedInMonth.filter((t) => t.reviewStatus === 'confirmed').length,
      gapCount: unackedGapCount,
      gapKm: gapRows.filter((g) => !g.ack).reduce((s, g) => s + g.km, 0),
      lastOdo,
    },
    rows,
  };
}

/** 17-final-scope §2.3: GET /api/admin/ledger?month=YYYY-MM */
export function getLedgerList(monthArg?: string): LedgerListResponse {
  const now = clock();
  const month = trimmed(monthArg) || kstDay(now).slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw badField('month', 'month는 YYYY-MM 형식');

  const allTrips = fx.liveTrips();
  const d = fx.db();
  if (syncRecordRequests(d, allTrips, now)) fx.commit(d);

  const corpVehicles = d.vehicles.filter((v) => v.kind === 'corporate' && !v.deletedAt);
  const stateRank: Record<LedgerVehicleState, number> = { todo: 0, done: 1, empty: 2 };

  const items: (LedgerVehicleItem & { fixedIndex: number })[] = corpVehicles.map((v, fixedIndex) => {
    const ledger = buildOneVehicleLedger(d, allTrips, v.id, month);
    const tripCount = ledger.rows.filter((r) => r.type === 'trip').length;
    const waiting = ledger.remaining.waiting;
    const gaps = ledger.rows.filter((r) => r.type === 'gap' && !r.ack).length;
    return {
      vehicleId: v.id,
      model: v.model,
      plateNo: v.plateNo,
      tripCount,
      confirmed: ledger.summary.confirmed,
      waiting,
      gaps,
      state: ledger.state,
      fixedIndex,
    };
  });

  items.sort((a, b) => stateRank[a.state] - stateRank[b.state] || a.fixedIndex - b.fixedIndex);
  const vehicles: LedgerVehicleItem[] = items.map(({ fixedIndex: _idx, ...rest }) => rest);
  const totalCount = vehicles.filter((v) => v.state !== 'empty').length;
  const doneCount = vehicles.filter((v) => v.state === 'done').length;

  return {
    month,
    doneCount,
    totalCount,
    vehicles,
  };
}

/** 17-final-scope §2.3: GET /api/admin/ledger/{vehicleId}?month=YYYY-MM */
export function getVehicleLedger(vehicleId: string, monthArg?: string): VehicleLedger {
  const now = clock();
  const month = trimmed(monthArg) || kstDay(now).slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw badField('month', 'month는 YYYY-MM 형식');
  const allTrips = fx.liveTrips();
  const d = fx.db();
  if (syncRecordRequests(d, allTrips, now)) fx.commit(d);
  return buildOneVehicleLedger(d, allTrips, trimmed(vehicleId), month);
}

/** 17-final-scope §2.3: POST /api/admin/ledger/{vehicleId}/gaps/ack (reason 선택) */
export function ackLedgerGap(vehicleId: string, input: LedgerGapAckInput): VehicleLedger {
  const now = clock();
  const month = trimmed(input.month);
  if (!/^\d{4}-\d{2}$/.test(month)) throw badField('month', 'month는 YYYY-MM 형식');
  const reason = trimmed(input.reason);
  const afterId = trimmed(input.afterTripId);
  const beforeId = trimmed(input.beforeTripId);
  if (!afterId) throw badField('afterTripId', '앞 운행이 필요합니다');
  if (!beforeId) throw badField('beforeTripId', '다음 운행이 필요합니다');
  const vid = trimmed(vehicleId);
  const d = fx.db();
  const v = d.vehicles.find((x) => x.id === vid && x.kind === 'corporate' && !x.deletedAt);
  if (!v) throw notFound('법인차량', vid);
  const empId = trimmed(input.employeeId);
  const byName = (empId ? d.employees.find((e) => e.id === empId)?.name : undefined) ?? '관리자';
  d.ledgerGapAcks ??= {};
  d.ledgerGapAcks[`${vid}:${afterId}:${beforeId}`] = {
    reason,
    byName,
    at: iso(now),
  };
  // 서버와 같음: 이상 없음은 구간만 기다리던 뒤 운행을 확인 완료로 둔다
  const liveBefore = fx.liveTrips().find((x) => x.id === beforeId);
  const raw = d.trips.find((x) => x.id === beforeId);
  if (liveBefore && raw && raw.endedAt && !isCancelled(raw) && raw.reviewStatus !== 'confirmed') {
    const flagged = liveBefore.checks.filter((c) => c.level === 'check' || c.level === 'mismatch');
    if (flagged.length > 0 && flagged.every((c) => c.code === 'ODO_GAP')) {
      raw.reviewStatus = 'confirmed';
      raw.confirmedBy = empId || null;
      raw.confirmedAt = iso(now);
    }
  }
  fx.commit(d);
  return buildOneVehicleLedger(d, fx.liveTrips(), vid, month);
}
