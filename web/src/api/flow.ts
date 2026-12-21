// v2 화면이 부르는 API(docs/plan/09-api.md). 기존 함수(startTrip, endTrip, listTrips …)는 client.ts에 있고
// v2 필드와 동작이 이미 들어가 있다. 이 파일은 v2에서 새로 생긴 엔드포인트와 오류 도우미를 모은다.
// 모든 함수는 가짜 데이터 모드(USE_FIXTURES)에서도 서버와 같은 뜻으로 동작한다(fxv2.ts).
import { useMemo, useRef } from 'react';
import { adminEmployeeId, getJson, jsonInit, newRequestId, notifyTripsChanged, qs, send, stateCodeMessage, tripStatus, USE_FIXTURES } from './client';
import { ApiError, isApiError } from './errors';
import * as fxv2 from './flowFixtures';
import { readExifTakenAt, sha256Hex } from './exif';
import { resizePhoto, thumbDataUrl, type Rotation } from './resizePhoto';
import { mdHm } from './rules';
import { MSG } from '../messages';
import type {
  AdminCloseInput,
  AdminDispatch,
  AdminOverview,
  LedgerGapAckInput,
  LedgerListResponse,
  LedgerRowGap,
  LedgerVehicleState,
  OdoAi,
  OpenTrip,
  OrganizeItem,
  OrganizeList,
  OrganizeSaveResponse,
  PhotoReading,
  PhotoSide,
  QuickTripInput,
  ReadingCancelResult,
  ReadingConfig,
  RecordRequest,
  RecordRequestCreateInput,
  RecordRequestListResponse,
  StartCheck,
  SupplementInput,
  Trip,
  TripDriverPatch,
  VehicleKind,
  VehicleLedger,
  WhoDroveResult,
} from './types';

export {
  // 운행 읽기 도우미(서버 domain.Trip 메서드와 같은 뜻). 예전 운행에도 값이 나온다
  startSource,
  endSource,
  stopList,
  fuelList,
  policyOf,
  tripDays,
  returnDay,
  settingsWithDefaults,
  SETTINGS_DEFAULTS,
  kstDay,
  mdHm,
} from './rules';

export {
  RECORD_REQUEST_KIND_LABEL,
  classifyRequestTarget,
  requestKindForSelectedTrip,
  formatRequestItemLabel,
} from './flowFixtures';

const wait = (n: number) => new Promise((resolve) => setTimeout(resolve, n));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const enc = encodeURIComponent;

// ───────────────────────── 요청 ID(NFR-405) ─────────────────────────

/**
 * 저장 버튼 하나에 요청 ID 하나. 다시 시도할 때는 같은 ID(서버가 첫 응답을 그대로 돌려줌),
 * 저장이 끝났거나 보낼 내용이 바뀌면 renew()로 새 ID.
 *
 *   const rid = useRequestId();
 *   await createQuickTrip(input, rid.id); rid.renew();
 */
export function useRequestId(): { readonly id: string; renew: () => void } {
  const ref = useRef<string>('');
  if (!ref.current) ref.current = newRequestId();
  return useMemo(
    () => ({
      get id() {
        return ref.current;
      },
      renew: () => {
        ref.current = newRequestId();
      },
    }),
    [],
  );
}

// ───────────────────────── 출발 사진 판단 ─────────────────────────

/** GET /api/vehicles/{id}/start-check. at(ISO)을 주면 그 시각 기준(다녀온 기록) */
export async function getStartCheck(vehicleId: string, opts: { employeeId?: string; at?: string } = {}): Promise<StartCheck> {
  if (USE_FIXTURES) {
    await wait(150);
    return fxv2.getStartCheck(vehicleId, opts.employeeId ?? '', opts.at);
  }
  return getJson(`/api/vehicles/${enc(vehicleId)}/start-check${qs({ employeeId: opts.employeeId, at: opts.at })}`);
}

// ───────────────────────── 다녀온 기록·운행 중 수정 ─────────────────────────

/** POST /api/trips (다녀온 기록, 09-api 4.4). 출발값이 없고 조건에 걸리면 409 START_ODO_REQUIRED */
export async function createQuickTrip(input: QuickTripInput, requestId: string): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(450);
    return clone(fxv2.createQuickTrip(input, requestId));
  }
  return getJson('/api/trips', jsonInit('POST', input, requestId));
}

/** PATCH /api/trips/{id} (운행 중 들른 곳·주유·돌아오는 날). 보낸 칸만 바뀐다 */
export async function patchTripDriver(id: string, patch: TripDriverPatch): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(200);
    return clone(fxv2.patchTripDriver(id, patch));
  }
  return getJson(`/api/trips/${enc(id)}`, jsonInit('PATCH', patch));
}

// ───────────────────────── 정리하기·보완·담당자 닫기 ─────────────────────────

/** GET /api/trips/organize */
export async function listOrganize(employeeId: string): Promise<OrganizeList> {
  if (USE_FIXTURES) {
    await wait(200);
    return clone(fxv2.listOrganize(employeeId));
  }
  return getJson(`/api/trips/organize${qs({ employeeId })}`);
}

/**
 * POST /api/trips/organize. 늘 200이고 건마다 ok/error가 온다(failed ≥ 1이면 V2-44).
 * 같은 요청 ID로 다시 보내면 서버는 첫 응답(실패 포함)을 그대로 돌려준다. 실패한 카드만 다시 보낼 때는 새 요청 ID를 쓴다.
 */
export async function saveOrganize(employeeId: string, items: OrganizeItem[], requestId: string): Promise<OrganizeSaveResponse> {
  if (USE_FIXTURES) {
    await wait(500);
    return clone(fxv2.saveOrganize({ employeeId, items }, requestId));
  }
  return getJson('/api/trips/organize', jsonInit('POST', { employeeId, items }, requestId));
}

/** POST /api/trips/{id}/supplement (FR-112). 도착값은 바꿀 수 없다 */
export async function supplementTrip(id: string, input: SupplementInput): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(300);
    return clone(fxv2.supplementTrip(id, input));
  }
  return getJson(`/api/trips/${enc(id)}/supplement`, jsonInit('POST', input));
}

/** POST /api/admin/trips/{id}/close (FR-113). 그사이 바뀌었으면 409 TRIP_CHANGED(err.trip에 최신 운행) */
export async function adminCloseTrip(id: string, input: AdminCloseInput): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(300);
    const out = clone(fxv2.adminCloseTrip(id, input));
    notifyTripsChanged();
    return out;
  }
  const out = await getJson<Trip>(`/api/admin/trips/${enc(id)}/close`, jsonInit('POST', input));
  notifyTripsChanged();
  return out;
}

// ───────────────────────── 사진 판독(NFR-407) ─────────────────────────
// 화면은 보통 이 함수들을 직접 부르지 않고 reading.ts의 useOdoReading을 쓴다.

const EMPTY_AI: OdoAi = { value: null, confidence: 'low', displayRead: 'NONE', rawText: '' };

/** 서버 응답을 화면이 쓰기 좋게: 읽는 중이면 odoAi = null */
function normalizeReading(r: PhotoReading & { odoAi: OdoAi | null }): PhotoReading {
  const status = r.readStatus ?? 'done';
  if (status === 'pending') return { ...r, readStatus: status, odoAi: null };
  return { ...r, readStatus: status, odoAi: r.odoAi ?? EMPTY_AI, retakeReason: r.retakeReason ?? '' };
}

export interface UploadOdoOptions {
  vehicleId: string;
  side: PhotoSide;
  /** 줄이기 전 원본의 EXIF 촬영 시각(readExifTakenAt) */
  takenAt?: string | null;
  /** 같은 칸에서 다시 찍기 전 사진 ID. 그 사진의 판독을 멈춘다(운행에 붙은 사진이면 멈추지 않음) */
  replaces?: string | null;
  /** 화면이 포기하면 요청을 끊는다 */
  signal?: AbortSignal;
}

/** POST /api/odometer/extract wait=false. 판독을 기다리지 않고 photoId와 readStatus(pending)를 바로 받는다 */
export async function uploadOdoPhoto(file: File, opts: UploadOdoOptions): Promise<PhotoReading> {
  if (USE_FIXTURES) {
    await wait(250);
    if (opts.signal?.aborted) throw new ApiError(0, 'ABORTED', '요청을 끊었습니다');
    return clone(
      fxv2.uploadOdo({
        url: await thumbDataUrl(file),
        hash: await sha256Hex(file),
        takenAt: opts.takenAt ?? null,
        vehicleId: opts.vehicleId,
        side: opts.side,
        replaces: opts.replaces ?? null,
        skip: /hei[cf]/i.test(file.type),
      }),
    );
  }
  const body = new FormData();
  body.append('photo', file);
  body.append('vehicleId', opts.vehicleId);
  body.append('side', opts.side);
  body.append('wait', 'false');
  if (opts.takenAt) body.append('takenAt', opts.takenAt);
  if (opts.replaces) body.append('replaces', opts.replaces);
  const cfg = await getReadingConfig();
  const r = await getJson<PhotoReading>('/api/odometer/extract', { method: 'POST', body }, cfg.requestTimeoutMs, opts.signal);
  return normalizeReading(r);
}

/** 원본 사진을 줄여서(EXIF 시각은 원본에서) 기다리지 않고 올린다 */
export async function uploadOriginalOdoPhoto(original: File, opts: Omit<UploadOdoOptions, 'takenAt'> & { rotation?: Rotation }): Promise<PhotoReading> {
  const takenAt = await readExifTakenAt(original);
  const resized = /hei[cf]/i.test(original.type) ? original : await resizePhoto(original, opts.rotation ?? 0);
  return uploadOdoPhoto(resized, { ...opts, takenAt });
}

/** GET /api/photos/{id}/reading */
export async function getPhotoReading(photoId: string, signal?: AbortSignal): Promise<PhotoReading> {
  if (USE_FIXTURES) {
    await wait(60);
    if (signal?.aborted) throw new ApiError(0, 'ABORTED', '요청을 끊었습니다');
    return clone(fxv2.getReading(photoId));
  }
  const cfg = await getReadingConfig();
  const r = await getJson<PhotoReading>(`/api/photos/${enc(photoId)}/reading`, undefined, cfg.requestTimeoutMs, signal);
  return normalizeReading(r);
}

/** POST /api/photos/{id}/reading/cancel. kept: true면 사진이 운행에 붙어 있어 판독이 계속된다 */
export async function cancelPhotoReading(photoId: string): Promise<ReadingCancelResult> {
  if (USE_FIXTURES) {
    await wait(60);
    return clone(fxv2.cancelReading(photoId));
  }
  return getJson(`/api/photos/${enc(photoId)}/reading/cancel`, { method: 'POST' });
}

/** 서버가 답하지 않을 때 쓰는 기본값(서버 photos.go readingConfig와 같은 값) */
export const READING_DEFAULTS: ReadingConfig = { ...fxv2.READING_CONFIG };

let readingConfig: Promise<ReadingConfig> | null = null;

/** GET /api/config/reading. 한 번 받으면 다시 묻지 않는다. 실패하면 기본값(다음에 다시 물음) */
export function getReadingConfig(): Promise<ReadingConfig> {
  if (USE_FIXTURES) return Promise.resolve({ ...fxv2.READING_CONFIG });
  if (!readingConfig) {
    readingConfig = getJson<Partial<ReadingConfig>>('/api/config/reading', undefined, 5000)
      .then((c) => ({ ...READING_DEFAULTS, ...pickNumbers(c) }))
      .catch(() => {
        readingConfig = null;
        return { ...READING_DEFAULTS };
      });
  }
  return readingConfig;
}

function pickNumbers(c: Partial<ReadingConfig> | null | undefined): Partial<ReadingConfig> {
  const out: Partial<ReadingConfig> = {};
  for (const k of Object.keys(READING_DEFAULTS) as (keyof ReadingConfig)[]) {
    const v = c?.[k];
    if (typeof v === 'number' && v > 0) out[k] = v;
  }
  return out;
}

// ───────────────────────── v2 오류 도우미 ─────────────────────────

/** 409 PREV_TRIP_OPEN / START_ODO_REQUIRED의 앞 열린 운행 */
export function prevTripOf(err: unknown): OpenTrip | null {
  return err instanceof ApiError ? err.prevTrip : null;
}

/** 409 TRIP_CHANGED의 최신 운행(V2-48) */
export function changedTripOf(err: unknown): Trip | null {
  return err instanceof ApiError ? err.trip : null;
}

/** 출발 사진 흐름(SCR-D03)으로 바꿔야 하는 오류인가(이어받기 출발의 409 재검사) */
export const needsStartPhoto = (err: unknown) => isApiError(err, 'PREV_TRIP_OPEN', 'START_PHOTO_REQUIRED');

/**
 * v2 오류 코드의 화면 문구. 해당이 없으면 null(그때는 client.errorMessage를 쓴다).
 * nextStartAt: END_AFTER_NEXT_START 문구(V2-61)에 넣을 다음 운행 출발 시각.
 */
export function v2ErrorMessage(err: unknown, opts: { nextStartAt?: string } = {}): string | null {
  if (!(err instanceof ApiError)) return null;
  const p = err.prevTrip;
  switch (err.code) {
    case 'PREV_TRIP_OPEN':
      return p ? MSG.V2_02(p.employeeName, mdHm(p.startedAt)) : err.conditions[0]?.message ?? MSG.V2_03;
    case 'START_PHOTO_REQUIRED':
      // 조건 문구는 서버가 06-screens의 문구(V2-03·04·27·28·02, prev_end_missing)로 채워 보낸다
      return err.conditions[0]?.message ?? MSG.V2_03;
    case 'START_ODO_REQUIRED':
      return p?.open ? MSG.V2_31(p.employeeName, mdHm(p.startedAt)) : MSG.V2_32;
    case 'TRIP_CHANGED':
      return MSG.V2_48;
    case 'STOPS_LIMIT':
      return MSG.V2_30;
    case 'END_AFTER_NEXT_START':
      return opts.nextStartAt ? MSG.V2_61(mdHm(opts.nextStartAt)) : MSG.V2_68;
    case 'RETURN_DATE_PAST':
      return MSG.FLD_01('오늘이나 그 뒤의 돌아오는 날을');
    default:
      if (err.status === 400 && err.field && ['startPhotoPolicy', 'conditionalHours', 'longTripDailyKm', 'longTripKm', 'organizeDays'].includes(err.field)) {
        return err.message; // 서버가 V2-52 꼴로 보낸다(범위가 서버에 있음)
      }
      return stateCodeMessage(err.code);
  }
}

// ───────────────────────── 엑셀 받기(17-final-scope.md 2.4) ─────────────────────────
// GET /api/trips/export(파일)와 /api/trips/export/preview(미리 보기 JSON). 같은 쿼리를 쓴다.
// 여러 개 고르기(차량·사람·부서)는 쉼표로 이어 보낸다. 고른 것이 없으면 칸을 보내지 않는다(전체).

/** logbook: 법인차량 운행기록부 · personal: 개인차량 경비 정산서 · review: 검토용 목록 */
export type ExportForm = 'logbook' | 'personal' | 'review';

export interface ExportQueryV2 {
  form: ExportForm;
  /** YYYY-MM-DD. 출발일 기준 */
  from: string;
  to: string;
  vehicleIds?: string[];
  employeeIds?: string[];
  departments?: string[];
  confirmedOnly?: boolean;
  /** 미리 볼 시트 이름(없으면 첫 시트) */
  sheet?: string;
}

export interface ExportSheet {
  name: string;
  rows: number;
  note?: string;
  vehicleId?: string;
  employeeId?: string;
  waiting?: number;
  /** 운행기록부 시트 상태(서버 SheetSummary): done · todo · in_use · late · empty */
  state?: 'done' | 'todo' | 'in_use' | 'late' | 'empty';
  inUse?: number;
  late?: number;
}

/** 고른 시트를 실제로 쓴 파일에서 다시 읽은 칸(server/internal/excel/grid.go). 행·열 번호는 1부터 */
export interface ExportGrid {
  sheet: string;
  cols: number;
  /** 엑셀 열 너비(글자 수) */
  widths: number[];
  rows: string[][];
  merges: { row: number; col: number; rows: number; cols: number }[];
  title: number[];
  head: number[];
  sum: number[];
  dataFrom: number;
  /** 화면 px(100%) 열 너비·행 높이 */
  colPx: number[];
  rowPx: number[];
  /** 칸 모양 목록(0 = 기본)과 칸마다 그 번호. 합친 칸은 왼쪽 위 칸에 영역 전체의 테두리 */
  styles: ExportGridStyle[];
  style: number[][];
}

/** 칸 테두리 한 변: 굵기 px, 선 모양, 색(없으면 검정) */
export interface ExportGridLine {
  w: number;
  s: 'solid' | 'dashed' | 'dotted' | 'double';
  c?: string;
}

/** 칸 모양(server/internal/excel GridStyle). sz는 pt, h가 없으면 일반(숫자 오른쪽·글자 왼쪽), v가 없으면 아래 */
export interface ExportGridStyle {
  b?: boolean;
  i?: boolean;
  sz?: number;
  fc?: string;
  bg?: string;
  h?: 'left' | 'center' | 'right';
  v?: 'top' | 'center';
  wrap?: boolean;
  n?: boolean;
  l?: ExportGridLine;
  r?: ExportGridLine;
  t?: ExportGridLine;
  bt?: ExportGridLine;
}

export interface ExportTableColumn {
  key: string;
  label: string;
  align: 'left' | 'right';
}

export interface ExportPreviewTable {
  sheet?: string;
  totalRows?: number;
  truncated?: boolean;
  columns: ExportTableColumn[];
  rows: string[][];
  totals?: string[];
}

export type ExportWarningCode = 'waiting' | 'no_destination' | 'gap';

export interface ExportWarning {
  code: ExportWarningCode;
  count: number;
  kind: VehicleKind | string;
  /** 하위 호환(예전 서버 응답) */
  label?: string;
  filter?: string | Record<string, string | undefined>;
}

/** GET /api/admin/export/preview 응답 */
export interface ExportPreview {
  form: ExportForm;
  from: string;
  to: string;
  /** 집계 기준 문구 */
  basis?: string;
  /** 파일에 들어가는 운행 수 */
  count: number;
  totalKm: number;
  /** 들어가는 운행 중 확인하지 않은 전체 건수 */
  unconfirmed: number;
  /** 들어가는 운행 중 도착지가 빈 건(V2-47) */
  emptyDestination: number;
  /** 며칠에 걸친 운행(V2-16) */
  multiDay: number;
  /** 회사 양식에서 빠지는 건: 끝나지 않았거나 도착값이 없음(V2-45). 검토용 목록은 0 */
  excluded: number;
  /** 확인 대기·확인 완료 요약(17-final-scope 3.1: info 제외) */
  review?: { waiting: number; confirmed?: number };
  fileName?: string;
  sheets: ExportSheet[];
  /** 첫 시트의 첫 다섯 줄(하위 호환) */
  head?: { sheet: string; columns: string[]; rows: string[][] };
  /** 선택한 시트의 실제 표 미리 보기(처음 50행 + 합계 줄) */
  table?: ExportPreviewTable;
  /** 회사 양식(운행기록부·정산서)의 고른 시트 그대로 */
  grid?: ExportGrid;
  /** 점검 주의 목록 */
  warnings?: ExportWarning[];
}

/** 운행 기록 '확인할 것'·확인 대기 공통 기준(17-final-scope 3.1: check·mismatch, 확인 전, 끝난 운행만; info·정상·운행 중·취소 제외) */
export function isWaitingTrip(t: Trip): boolean {
  if (tripStatus(t) !== 'completed') return false;
  if (t.reviewStatus === 'confirmed') return false;
  return t.level === 'mismatch' || t.level === 'check';
}

/** 엑셀 받기 표 위 경고에 쓸 양식별 확인 대기 건수(17-final-scope 2.4·3.1: info·정상 미확인은 제외) */
export function exportWaitingCount(preview: ExportPreview | null | undefined, kind: VehicleKind): number {
  if (!preview) return 0;
  const fromWarn = preview.warnings?.find(
    (w) => w.code === 'waiting' && (!w.kind || w.kind === kind || w.kind === 'waiting'),
  );
  if (fromWarn) return fromWarn.count;
  if (preview.review && typeof preview.review.waiting === 'number') return preview.review.waiting;
  return 0;
}

const joinIds = (v?: string[]) => (v && v.length > 0 ? v.join(',') : undefined);

function exportQs(q: ExportQueryV2): string {
  return qs({
    form: q.form,
    from: q.from,
    to: q.to,
    vehicleIds: joinIds(q.vehicleIds),
    employeeIds: joinIds(q.employeeIds),
    departments: joinIds(q.departments),
    confirmedOnly: q.confirmedOnly ? 'true' : undefined,
    sheet: q.sheet,
  });
}

/** Content-Disposition의 filename*=UTF-8''… (없으면 filename="…", 그것도 없으면 fallback) */
function exportFileName(disposition: string | null, fallback: string): string {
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

function saveExportBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** GET /api/admin/export/preview (17-final-scope.md 2.4; 구형 /api/trips/export/preview 호환). 범위가 틀리면 400 */
export async function previewExport(q: ExportQueryV2): Promise<ExportPreview> {
  if (USE_FIXTURES) {
    await wait(250);
    return clone(fxv2.exportPreview(q));
  }
  const query = exportQs(q);
  try {
    return await getJson(`/api/admin/export/preview${query}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404 && err.message.startsWith('no route ')) {
      return getJson(`/api/trips/export/preview${query}`);
    }
    throw err;
  }
}

/**
 * GET /api/trips/export → 파일 저장. 파일 이름은 응답의 Content-Disposition, 없으면 fallbackName(미리 보기의 fileName).
 * 회사 양식에 sheet를 주면 그 시트 한 장만 담은 파일(엑셀 받기의 [내려받기]).
 * 가짜 데이터 모드에는 xlsx를 만들 서버가 없어 같은 열의 CSV를 내려받는다(client.ts downloadExport와 같은 방식).
 * 실패하면 ApiError(화면은 ERR-03). 돌려주는 값은 저장한 파일 이름.
 */
export async function downloadExport(q: ExportQueryV2, fallbackName = ''): Promise<string> {
  if (USE_FIXTURES) {
    await wait(300);
    const file = fxv2.exportFile(q);
    saveExportBlob(new Blob([file.body], { type: file.type }), file.name);
    return file.name;
  }
  const res = await send(`/api/trips/export${exportQs(q)}`, {}, 60_000);
  const blob = await res.blob();
  const name = exportFileName(res.headers.get('Content-Disposition'), fallbackName || `${q.form}_${q.from.replace(/-/g, '')}_${q.to.replace(/-/g, '')}.xlsx`);
  saveExportBlob(blob, name);
  return name;
}

/**
 * GET /api/admin/export/zip?form&from&to → 고른 양식의 모든 시트를 시트마다 xlsx 하나로 담은 zip 저장.
 * 운행기록부는 법인차마다(운행 없는 차 포함) 운행기록부_{차종}_{차량번호}_{기간}.xlsx, 정산서는 사람마다 개인차량정산서_{이름}_{기간}.xlsx.
 * 검토용 목록은 zip이 없다(400). 가짜 데이터 모드는 같은 이름의 CSV를 담은 zip. 돌려주는 값은 저장한 파일 이름.
 */
export async function downloadExportZip(q: { form: 'logbook' | 'personal'; from: string; to: string }): Promise<string> {
  const title = q.form === 'logbook' ? '운행기록부' : '개인차량정산서';
  const fallback = `${title}_${q.from.replace(/-/g, '')}_${q.to.replace(/-/g, '')}.zip`;
  if (USE_FIXTURES) {
    await wait(300);
    const file = fxv2.exportZip(q);
    saveExportBlob(new Blob([file.body], { type: 'application/zip' }), file.name);
    return file.name;
  }
  const res = await send(`/api/admin/export/zip${qs({ form: q.form, from: q.from, to: q.to })}`, {}, 60_000);
  const name = exportFileName(res.headers.get('Content-Disposition'), fallback);
  saveExportBlob(await res.blob(), name);
  return name;
}

// ───────────────────────── 개인차량 구간 거리(FR-131~134, POL-206, route-contract) ─────────────────────────
// 구간 목록은 사람별로 서버에 둔다. 구간 거리 운행은 누적 주행거리를 남기지 않는다(startOdo·endOdo = null, 출처 "route").
import type { PersonalRoute, RouteInput, RouteTripInput } from './types';
export type { PersonalRoute, RouteInput, RouteTripInput };

/** GET /api/employees/{employeeId}/routes → 최근에 쓴 순 */
export async function listRoutes(employeeId: string): Promise<PersonalRoute[]> {
  if (USE_FIXTURES) {
    await wait(200);
    return clone(fxv2.listRoutes(employeeId));
  }
  const r = await getJson<{ routes: PersonalRoute[] | null }>(`/api/employees/${enc(employeeId)}/routes`);
  return r.routes ?? [];
}

/** POST /api/employees/{employeeId}/routes. 같은 출발지·도착지가 있으면 그 구간의 편도 거리를 바꾼다. 400: from|to 빈 값, oneWayKm 범위 밖 */
export async function saveRoute(employeeId: string, input: RouteInput): Promise<PersonalRoute> {
  if (USE_FIXTURES) {
    await wait(300);
    return clone(fxv2.saveRoute(employeeId, input));
  }
  return getJson<PersonalRoute>(`/api/employees/${enc(employeeId)}/routes`, jsonInit('POST', input));
}

/** DELETE /api/employees/{employeeId}/routes/{routeId} → 204. 이미 만든 운행은 그대로 */
export async function deleteRoute(employeeId: string, routeId: string): Promise<void> {
  if (USE_FIXTURES) {
    await wait(200);
    fxv2.deleteRoute(employeeId, routeId);
    return;
  }
  await send(`/api/employees/${enc(employeeId)}/routes/${enc(routeId)}`, { method: 'DELETE' });
}

/**
 * POST /api/trips + route: 구간 거리 운행 한 건. 하루에 한 번씩, 날마다 다른 요청 ID로 부른다(NFR-405).
 * 400 ROUTE_PERSONAL_ONLY(법인차량), 400 ROUTE_NO_ODO(누적 주행거리·사진·사유를 함께 보냄)
 */
export async function createRouteTrip(input: RouteTripInput, requestId: string): Promise<Trip> {
  if (USE_FIXTURES) {
    await wait(350);
    return clone(fxv2.createRouteTrip(input, requestId));
  }
  return getJson<Trip>('/api/trips', jsonInit('POST', input, requestId));
}

// ───────────────────────── 관리자 업무 API(17-final-scope.md 2장) ─────────────────────────

/** GET /api/admin/who-drove?plate=&at= */
export async function getWhoDrove(query: { plate?: string; at: string }): Promise<WhoDroveResult> {
  if (USE_FIXTURES) {
    await wait(160);
    return clone(fxv2.whoDrove(query));
  }
  return getJson<WhoDroveResult>(`/api/admin/who-drove${qs({ plate: query.plate?.trim() || undefined, at: query.at })}`);
}

/** POST /api/admin/record-requests */
export async function createRecordRequests(input: RecordRequestCreateInput): Promise<RecordRequestListResponse> {
  if (USE_FIXTURES) {
    await wait(200);
    const out = clone(fxv2.createRecordRequests(input));
    notifyTripsChanged();
    return out;
  }
  const out = await getJson<RecordRequestListResponse>('/api/admin/record-requests', jsonInit('POST', input));
  notifyTripsChanged();
  return out;
}

/** POST /api/admin/reservations/{id}/check-request — 출발 전 예약의 예약자에게 확인 요청(직원 홈 "담당자 요청"에 뜸) */
export async function requestReservationCheck(reservationId: string, note = ''): Promise<{ request: RecordRequest }> {
  if (USE_FIXTURES) {
    await wait(200);
    return clone(fxv2.createReservationCheckRequest(reservationId, note));
  }
  return getJson<{ request: RecordRequest }>(`/api/admin/reservations/${enc(reservationId)}/check-request`, jsonInit('POST', { note }));
}

/** GET /api/record-requests?employeeId= (직원의 열린 기록 요청) */
export async function listRecordRequests(employeeId: string): Promise<RecordRequestListResponse> {
  if (USE_FIXTURES) {
    await wait(120);
    return clone(fxv2.listRecordRequests(employeeId));
  }
  return getJson<RecordRequestListResponse>(`/api/record-requests${qs({ employeeId })}`);
}

/** GET /api/admin/record-requests?month= */
export async function listAdminRecordRequests(month?: string): Promise<RecordRequestListResponse> {
  if (USE_FIXTURES) {
    await wait(120);
    return clone(fxv2.listAdminRecordRequests(month));
  }
  return getJson<RecordRequestListResponse>(`/api/admin/record-requests${qs({ month })}`);
}

/** GET /api/admin/overview?month=YYYY-MM&kind=corporate|personal (기본 corporate) */
export async function getAdminOverview(month?: string, kind: VehicleKind = 'corporate'): Promise<AdminOverview> {
  if (USE_FIXTURES) {
    await wait(150);
    return clone(fxv2.getAdminOverview(month, kind));
  }
  return getJson<AdminOverview>(`/api/admin/overview${qs({ month, kind })}`);
}

// ───────────────────────── 배차 현황 & 운행 기록(차량별) ─────────────────────────

function normalizeLedgerState(raw: unknown): LedgerVehicleState {
  if (raw === 'empty') return 'empty';
  if (raw === 'done' || raw === 'closable' || raw === 'closed') return 'done';
  return 'todo';
}

/** 17-final-scope §2.2: GET /api/admin/dispatch?date=YYYY-MM-DD */
export async function getAdminDispatch(date?: string): Promise<AdminDispatch> {
  if (USE_FIXTURES) {
    await wait(150);
    return clone(fxv2.getAdminDispatch(date));
  }
  return getJson<AdminDispatch>(`/api/admin/dispatch${qs({ date })}`);
}

/** 17-final-scope §2.3: GET /api/admin/ledger?month=YYYY-MM */
export async function getLedgerList(month?: string): Promise<LedgerListResponse> {
  if (USE_FIXTURES) {
    await wait(150);
    return clone(fxv2.getLedgerList(month));
  }
  const raw = await getJson<LedgerListResponse & { vehicles: (LedgerListResponse['vehicles'][number] & { state: string })[] }>(
    `/api/admin/ledger${qs({ month })}`,
  );
  const vehicles = (raw.vehicles ?? []).map((v) => ({ ...v, state: normalizeLedgerState(v.state) }));
  return {
    ...raw,
    vehicles,
    totalCount: raw.totalCount ?? vehicles.filter((v) => v.state !== 'empty').length,
    doneCount: raw.doneCount ?? vehicles.filter((v) => v.state === 'done').length,
  };
}

/** 17-final-scope §2.3: GET /api/admin/ledger/{vehicleId}?month=YYYY-MM */
export async function getVehicleLedger(vehicleId: string, month?: string): Promise<VehicleLedger> {
  if (USE_FIXTURES) {
    await wait(150);
    return clone(fxv2.getVehicleLedger(vehicleId, month));
  }
  const raw = await getJson<VehicleLedger & { state: string }>(`/api/admin/ledger/${enc(vehicleId)}${qs({ month })}`);
  return {
    ...raw,
    state: normalizeLedgerState(raw.state),
    remaining: raw.remaining ?? { waiting: 0, mismatch: 0, gaps: 0, missing: 0, inUse: 0 },
  };
}

/** GET /api/admin/trips/{id}/gap — 이 운행 바로 앞의 기록 없는 구간(없으면 null). 요청 받을 사람 후보 포함 */
export async function getTripGap(tripId: string): Promise<LedgerRowGap | null> {
  try {
    if (USE_FIXTURES) {
      await wait(120);
      return clone(fxv2.getTripGap(tripId));
    }
    return await getJson<LedgerRowGap>(`/api/admin/trips/${enc(tripId)}/gap`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

/** 17-final-scope §2.3: POST /api/admin/ledger/{vehicleId}/gaps/ack (reason 선택) */
export async function ackLedgerGap(vehicleId: string, input: LedgerGapAckInput): Promise<VehicleLedger> {
  const payload: LedgerGapAckInput = {
    ...input,
    employeeId: input.employeeId ?? (adminEmployeeId() || undefined),
  };
  if (USE_FIXTURES) {
    await wait(200);
    const out = clone(fxv2.ackLedgerGap(vehicleId, payload));
    notifyTripsChanged();
    return out;
  }
  const raw = await getJson<VehicleLedger & { state: string }>(`/api/admin/ledger/${enc(vehicleId)}/gaps/ack`, jsonInit('POST', payload));
  notifyTripsChanged();
  return {
    ...raw,
    state: normalizeLedgerState(raw.state),
    remaining: raw.remaining ?? { waiting: 0, mismatch: 0, gaps: 0, missing: 0, inUse: 0 },
  };
}
