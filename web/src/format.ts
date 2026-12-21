// docs/plan/13-display-rules.md (DSP-001 ~ DSP-164) 공통 표기 함수.
// 관리자 화면은 화면마다 문자열을 따로 조립하지 않고 이 파일의 함수를 쓴다.
// 운전자·예약·더보기 화면이 쓰는 기존 함수(km, dateTime, toLocalInput, ms, toKstIso, kstDate, isOverdue)도 그대로 유지한다.

const KST_OFFSET_MS = 9 * 3600_000;
const KO_DOW = ['일', '월', '화', '수', '목', '금', '토'] as const;
const p2 = (n: number) => String(n).padStart(2, '0');

/** DSP-161: 표 칸의 빈 값 */
export const EMPTY_CELL = '-';

/** DSP-164: 계산 중·판독 중 자리 표시 */
export const READING_TEXT = '읽는 중';

// ───────────────────────── 기존 공용 함수 (하위 호환 유지) ─────────────────────────

export const km = (n: number | null | undefined) => (n == null ? '-' : n.toLocaleString('ko-KR'));

export function dateTime(iso: string | null | undefined) {
  return fmtListDateTime(iso);
}

/** <input type="datetime-local"> 값 형식 */
export function toLocalInput(d: Date) {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** 시각 문자열을 비교용 밀리초로. 문자열끼리 비교하지 않는다(Z와 +09:00이 섞임). */
export const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : Number.NaN);

/** api-contract 0장: ISO 8601, 초까지, +09:00 (기기 시간대와 관계없이 KST) */
export function toKstIso(d: Date = new Date()) {
  const k = new Date(d.getTime() + KST_OFFSET_MS);
  return `${k.getUTCFullYear()}-${p2(k.getUTCMonth() + 1)}-${p2(k.getUTCDate())}T${p2(k.getUTCHours())}:${p2(k.getUTCMinutes())}:${p2(k.getUTCSeconds())}+09:00`;
}

/** KST 기준 YYYY-MM-DD */
export function kstDate(d: Date = new Date()) {
  return toKstIso(d).slice(0, 10);
}

/** 반납 유예(예약 종료 + 30분) 및 예약 없는 운행의 기본 반납 예정 시각(돌아오는 날 18:00 KST, 17-final-scope §3.2·§7) */
export const RESERVATION_GRACE_MS = 30 * 60_000;
export const DEFAULT_RETURN_HHMM = '18:00';

/** YYYY-MM-DD(또는 ISO 시각)의 돌아오는 날 18:00 KST 밀리초 */
export function returnDayDeadlineMs(ymdOrIso: string | null | undefined): number {
  const k = kstPartsOf(ymdOrIso);
  if (!k) return Number.NaN;
  return Date.parse(`${k.ymd}T${DEFAULT_RETURN_HHMM}:00+09:00`);
}

/** 예약이 없는 열린 운행의 반납 예정(돌아오는 날 18:00 KST) 경과 여부 */
export function isUnreservedReturnOverdue(returnDateOrStartIso: string | null | undefined, now = Date.now()): boolean {
  const due = returnDayDeadlineMs(returnDateOrStartIso);
  return !Number.isNaN(due) && now > due;
}

/** 화면이 계산하는 "반납 지연": in_use이고 반납 예정 + 30분이 지남 */
export function isOverdue(r: { status: string; endAt: string }, now = Date.now()) {
  const end = ms(r.endAt);
  return r.status === 'in_use' && !Number.isNaN(end) && now >= end + RESERVATION_GRACE_MS;
}

// ───────────────────────── KST 달력 분해 도우미 ─────────────────────────

export interface KstCalParts {
  y: number;
  m: number;
  d: number;
  dow: string;
  hh: number;
  mm: number;
  hhmm: string;
  ymd: string;
}

export function kstPartsOf(isoOrYmd: string | number | null | undefined): KstCalParts | null {
  if (isoOrYmd == null || isoOrYmd === '') return null;
  if (typeof isoOrYmd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoOrYmd)) {
    const [y, m, d] = isoOrYmd.split('-').map(Number);
    if (!y || !m || !d) return null;
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return { y, m, d, dow: KO_DOW[wd], hh: 0, mm: 0, hhmm: '00:00', ymd: isoOrYmd };
  }
  const t = typeof isoOrYmd === 'number' ? isoOrYmd : Date.parse(isoOrYmd);
  if (Number.isNaN(t)) return null;
  const k = new Date(t + KST_OFFSET_MS);
  const y = k.getUTCFullYear();
  const m = k.getUTCMonth() + 1;
  const d = k.getUTCDate();
  const hh = k.getUTCHours();
  const mm = k.getUTCMinutes();
  const wd = k.getUTCDay();
  return {
    y,
    m,
    d,
    dow: KO_DOW[wd],
    hh,
    mm,
    hhmm: `${p2(hh)}:${p2(mm)}`,
    ymd: `${y}-${p2(m)}-${p2(d)}`,
  };
}

// ───────────────────────── 2.7 & 2.8 빈 값 · 구분 기호 (DSP-002, DSP-161~162) ─────────────────────────

/** DSP-161: 표 칸 문자열. 값이 비면 "-" 하나 */
export function fmtCell(v: string | null | undefined): string {
  const s = v?.trim() ?? '';
  return s || EMPTY_CELL;
}

/**
 * DSP-002, DSP-162, 2.8절: 박스(막대·줄·칩) 안에서 서로 다른 정보를 " · "로 잇는다.
 * 빈 문자열이나 "-"만 들어온 조각은 자리와 구분점을 함께 지워 "· - ·"가 절대 생기지 않게 한다.
 * 한 박스에 가운뎃점은 최대 3번(조각 4개)까지만 허용한다.
 */
export function joinDots(parts: ReadonlyArray<string | null | undefined | false>, maxParts = 4): string {
  const clean: string[] = [];
  for (const p of parts) {
    if (!p) continue;
    const s = p.trim();
    if (!s || s === EMPTY_CELL) continue;
    clean.push(s);
    if (clean.length >= maxParts) break;
  }
  return clean.join(' · ');
}

// ───────────────────────── 2.1 사람 (DSP-101 ~ DSP-105) ─────────────────────────

export interface PersonParts {
  name: string;
  team: string;
}

/** DSP-101, DSP-105: 이름(강조)과 팀(보조) 분리. 이름이 없으면 null */
export function fmtPersonParts(name?: string | null, department?: string | null): PersonParts | null {
  const n = name?.trim() ?? '';
  if (!n) return null;
  return { name: n, team: department?.trim() ?? '' };
}

/** DSP-101, DSP-104: 문장·텍스트용 "이름 팀" (사이 공백 하나, 호칭 없음). 없으면 "" */
export function fmtPersonText(name?: string | null, department?: string | null): string {
  const p = fmtPersonParts(name, department);
  if (!p) return '';
  return p.team ? `${p.name} ${p.team}` : p.name;
}

/** DSP-105: 표 칸용 사람 표기. 없으면 "-" */
export function fmtPersonCell(name?: string | null, department?: string | null): string {
  return fmtPersonText(name, department) || EMPTY_CELL;
}

/** DSP-102, DSP-103: 좁은 자리(막대·칩)는 이름만, 동명이인이 있으면 팀을 함께 붙인다 */
export function fmtPersonShort(
  name?: string | null,
  department?: string | null,
  duplicateNames?: ReadonlySet<string>,
): string {
  const p = fmtPersonParts(name, department);
  if (!p) return '';
  if (duplicateNames?.has(p.name) && p.team) return `${p.name} ${p.team}`;
  return p.name;
}

/** 목록에서 동명이인 집합을 뽑는다 (DSP-103) */
export function findDuplicateNames(items: ReadonlyArray<{ employeeName?: string | null; name?: string | null }>): Set<string> {
  const counts = new Map<string, number>();
  for (const it of items) {
    const n = (it.employeeName ?? it.name ?? '').trim();
    if (!n) continue;
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const dups = new Set<string>();
  for (const [n, c] of counts) if (c > 1) dups.add(n);
  return dups;
}

// ───────────────────────── 2.2 차량 (DSP-111 ~ DSP-115) ─────────────────────────

/** DSP-115: 번호판은 공백·하이픈 없이 붙여 씀 */
export function fmtPlate(plateNo?: string | null): string {
  return (plateNo ?? '').replace(/[\s-]+/g, '').trim();
}

export interface VehicleParts {
  model: string;
  plate: string;
  personal: boolean;
}

/** DSP-111, DSP-114: 차종(강조) + 번호(보조·고정폭) + 개인 여부(법인은 표시 없음) */
export function fmtVehicleParts(
  model?: string | null,
  plateNo?: string | null,
  kind?: 'corporate' | 'personal' | null,
  showPersonalSuffix = false,
): VehicleParts | null {
  const m = model?.trim() ?? '';
  const p = fmtPlate(plateNo);
  if (!m && !p) return null;
  return {
    model: m,
    plate: p,
    personal: Boolean(showPersonalSuffix && kind === 'personal'),
  };
}

/** DSP-111, DSP-114: "카니발 34나5678" (가운뎃점 없음). 개인 표기가 필요할 때만 끝에 " 개인" */
export function fmtVehicleText(
  model?: string | null,
  plateNo?: string | null,
  kind?: 'corporate' | 'personal' | null,
  showPersonalSuffix = false,
): string {
  const v = fmtVehicleParts(model, plateNo, kind, showPersonalSuffix);
  if (!v) return '';
  const base = [v.model, v.plate].filter(Boolean).join(' ');
  return v.personal ? `${base} 개인` : base;
}

/** DSP-112: 좁은 자리용 차량 이름. 같은 차종이 두 대 이상이면 "차종 뒷4자리" */
export function fmtVehicleShort(
  model?: string | null,
  plateNo?: string | null,
  duplicateModels?: ReadonlySet<string>,
): string {
  const m = model?.trim() ?? '';
  const p = fmtPlate(plateNo);
  if (!m) return p;
  if (duplicateModels?.has(m) && p.length >= 4) {
    return `${m} ${p.slice(-4)}`;
  }
  return m;
}

// ───────────────────────── 2.3 일시 (DSP-121 ~ DSP-127) ─────────────────────────

/** DSP-124, DSP-126: 목록 날짜 "12.18(금)", 해가 다르면 "25.12.30(화)" */
export function fmtListDate(isoOrYmd: string | null | undefined, refYear?: number): string {
  const k = kstPartsOf(isoOrYmd);
  if (!k) return EMPTY_CELL;
  const curYear = refYear ?? kstPartsOf(Date.now())?.y ?? k.y;
  const prefix = k.y !== curYear ? `${String(k.y).slice(-2)}.` : '';
  return `${prefix}${k.m}.${k.d}(${k.dow})`;
}

/** DSP-121, DSP-126: 목록·표의 일시 "12.18(금) 13:00" */
export function fmtListDateTime(iso: string | null | undefined, refYear?: number): string {
  const k = kstPartsOf(iso);
  if (!k) return EMPTY_CELL;
  const curYear = refYear ?? kstPartsOf(Date.now())?.y ?? k.y;
  const prefix = k.y !== curYear ? `${String(k.y).slice(-2)}.` : '';
  return `${prefix}${k.m}.${k.d}(${k.dow}) ${k.hhmm}`;
}

/** DSP-122: 오늘 안의 시각 "13:00" */
export function fmtTimeOnly(iso: string | null | undefined): string {
  const k = kstPartsOf(iso);
  return k ? k.hhmm : EMPTY_CELL;
}

/** DSP-123: 상세·입력·엑셀 일시 "2026-12-18 13:00" */
export function fmtFullDateTime(iso: string | null | undefined): string {
  const k = kstPartsOf(iso);
  return k ? `${k.ymd} ${k.hhmm}` : EMPTY_CELL;
}

/** DSP-124(상세·입력): "2026-12-18" */
export function fmtYmd(isoOrYmd: string | null | undefined): string {
  const k = kstPartsOf(isoOrYmd);
  return k ? k.ymd : EMPTY_CELL;
}

/** 짧은 월.일: "12.18" (4.2 막대 끝 ~12.22, 4.3 마지막 반납, 4.12 기록 요청 줄) */
export function fmtShortMd(isoOrYmd: string | null | undefined): string {
  const k = kstPartsOf(isoOrYmd);
  return k ? `${k.m}.${k.d}` : EMPTY_CELL;
}

/** 짧은 월.일 시각: "12.18 09:15" (4.9 직전 도착 보조 줄) */
export function fmtShortDateTime(iso: string | null | undefined): string {
  const k = kstPartsOf(iso);
  return k ? `${k.m}.${k.d} ${k.hhmm}` : EMPTY_CELL;
}

/** DSP-125: 월 "2026년 12월" */
export function fmtMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return `${y}년 ${m}월`;
}

/** 배차 현황 머리 날짜: "2026.12.21(월)" */
export function fmtDispatchDateLabel(ymd: string): string {
  const k = kstPartsOf(ymd);
  if (!k) return ymd;
  return `${k.y}.${p2(k.m)}.${p2(k.d)}(${k.dow})`;
}

// ───────────────────────── 2.4 기간과 지난 시간 (DSP-131 ~ DSP-136) ─────────────────────────

/**
 * DSP-131 ~ DSP-133: 기간 표기
 * - 같은 날: "09:00~12:00" (withDate=true면 "12.18(금) 09:00~12:00", fullDate=true면 "2026-12-18 09:00~12:00")
 * - 여러 날: "12.19(토) 08:30 ~ 12.20(일) 09:00" (compact=true면 "12.19~12.22")
 * - 끝이 없음: "11:00~ 운행 중" (상태 낱말 생략 가능)
 */
export function fmtPeriod(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  opts: { withDate?: boolean; fullDate?: boolean; compact?: boolean; openLabel?: string; refYear?: number } = {},
): string {
  const s = kstPartsOf(startIso);
  if (!s) return EMPTY_CELL;
  const openSuffix = opts.openLabel !== undefined ? (opts.openLabel ? ` ${opts.openLabel}` : '') : ' 운행 중';
  if (!endIso) {
    if (opts.fullDate) return `${s.ymd} ${s.hhmm}~${openSuffix}`;
    if (opts.withDate) return `${fmtListDate(startIso, opts.refYear)} ${s.hhmm}~${openSuffix}`;
    return `${s.hhmm}~${openSuffix}`;
  }
  const e = kstPartsOf(endIso);
  if (!e) return `${s.hhmm}~${openSuffix}`;
  const sameDay = s.ymd === e.ymd;
  if (sameDay) {
    if (opts.fullDate) return `${s.ymd} ${s.hhmm}~${e.hhmm}`;
    if (opts.withDate) return `${fmtListDate(startIso, opts.refYear)} ${s.hhmm}~${e.hhmm}`;
    return `${s.hhmm}~${e.hhmm}`;
  }
  if (opts.compact) return `${s.m}.${s.d}~${e.m}.${e.d}`;
  if (opts.fullDate) return `${s.ymd} ${s.hhmm} ~ ${e.ymd} ${e.hhmm}`;
  return `${fmtListDateTime(startIso, opts.refYear)} ~ ${fmtListDateTime(endIso, opts.refYear)}`;
}

/** DSP-134: 지난 시간 조각 (60분 미만 "N분", 24시간 미만 "N시간" / "N시간 N분", 24시간 이상 "N일") */
export function fmtElapsedSpan(minutes: number): string {
  const m = Math.max(1, Math.floor(minutes));
  if (m < 60) return `${m}분`;
  if (m < 1440) {
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem === 0 ? `${h}시간` : `${h}시간 ${rem}분`;
  }
  return `${Math.floor(m / 1440)}일`;
}

/** DSP-134: 늦음 "{기준} {지난 시간} 지남" (예: "반납 2시간 10분 지남", "반납 1일 지남") */
export function fmtLate(basis: string, minutes: number): string {
  return `${basis} ${fmtElapsedSpan(minutes)} 지남`;
}

/** DSP-135: 남음 "{기준}까지 {남은 시간}" */
export function fmtRemaining(basis: string, minutes: number): string {
  return `${basis}까지 ${fmtElapsedSpan(minutes)}`;
}

/** DSP-136: 걸린 시간 "1시간 30분" */
export function fmtDuration(minutes: number): string {
  const m = Math.max(1, Math.floor(minutes));
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}시간` : `${h}시간 ${rem}분`;
}

// ───────────────────────── 2.5 거리·금액·수량 (DSP-141 ~ DSP-149) ─────────────────────────

/** DSP-141, DSP-143: 글 안의 거리·누적거리 ("132km", "40,064km", 음수는 "−10km", 빈 값은 "-") */
export function fmtKmText(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return EMPTY_CELL;
  const v = Math.trunc(n);
  if (v < 0) return `−${Math.abs(v).toLocaleString('ko-KR')}km`;
  return `${v.toLocaleString('ko-KR')}km`;
}

/** DSP-142, DSP-143, DSP-145(표 칸): 단위가 머리 칸에 있는 표 숫자 셀 ("132", 음수는 "−10", 빈 값은 "-") */
export function fmtNumCell(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return EMPTY_CELL;
  const v = Math.trunc(n);
  if (v < 0) return `−${Math.abs(v).toLocaleString('ko-KR')}`;
  return v.toLocaleString('ko-KR');
}

/** DSP-144: 구간(전→후), 화살표 앞뒤 공백 없음 ("40,050→40,064") */
export function fmtOdoRange(fromOdo: number | null | undefined, toOdo: number | null | undefined): string {
  if (fromOdo == null && toOdo == null) return EMPTY_CELL;
  return `${fmtNumCell(fromOdo)}→${fmtNumCell(toOdo)}`;
}

/** DSP-145: 글 안의 금액 ("33,600원", 빈 값은 "-") */
export function fmtWonText(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return EMPTY_CELL;
  return `${Math.trunc(n).toLocaleString('ko-KR')}원`;
}

/** DSP-146: 주유량 소수 한 자리 + L ("80.3L") */
export function fmtLitersText(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return EMPTY_CELL;
  return `${n.toFixed(1)}L`;
}

/** DSP-147: 건수·대수·명 ("14건", "12대", "2명") */
export function fmtCount(n: number, unit: '건' | '대' | '명' | '일' | '곳' = '건'): string {
  return `${Math.trunc(n).toLocaleString('ko-KR')}${unit}`;
}

/** DSP-148: 비율 정수 % ("20%") */
export function fmtPct(ratio: number): string {
  if (Number.isNaN(ratio)) return EMPTY_CELL;
  return `${Math.round(ratio * 100)}%`;
}

/** DSP-149: 어림값 ("약 46km") */
export function fmtApproxKm(n: number): string {
  return `약 ${Math.round(n).toLocaleString('ko-KR')}km`;
}

// ───────────────────────── 2.6 경로와 장소 (DSP-151 ~ DSP-155) ─────────────────────────

export interface RouteDisplay {
  text: string;
  /** DSP-154, DSP-163: 도착지가 비어 있어 경고 글자색으로 그려야 함 */
  missingDest: boolean;
  /** 장부 표에서 출퇴근 보조 표기 */
  isCommute: boolean;
}

/**
 * DSP-151 ~ DSP-155: 경로 표기.
 * - 도착지가 비어 있는 끝난 운행은 "본사 → -" 대신 경고 글자 "도착지 없음" 하나만 돌려준다(DSP-154).
 * - narrow=true(막대·처리할 일 줄)면 도착지만 돌려주고 비었으면 ""(자리를 지움, DSP-002·DSP-152).
 * - fullStops=true(상세 패널)면 경유지를 모두 펼쳐 "출발지 → 경유1 → 도착지"로 돌려준다.
 */
export function fmtRouteDisplay(
  origin?: string | null,
  destination?: string | null,
  stops?: ReadonlyArray<string> | null,
  opts: { narrow?: boolean; isOpen?: boolean; fullStops?: boolean; usage?: 'general' | 'commute' } = {},
): RouteDisplay {
  const o = (origin ?? '').trim();
  const d = (destination ?? '').trim();
  const cleanStops = (stops ?? []).map((s) => s.trim()).filter(Boolean);
  const isCommute = opts.usage === 'commute';

  if (opts.narrow) {
    return { text: d, missingDest: false, isCommute };
  }

  if (!d) {
    if (opts.isOpen) {
      if (cleanStops.length > 0) {
        const path = [o, ...cleanStops].filter(Boolean).join(' → ');
        return { text: path || EMPTY_CELL, missingDest: false, isCommute };
      }
      return { text: o || EMPTY_CELL, missingDest: false, isCommute };
    }
    return { text: '도착지 없음', missingDest: true, isCommute };
  }

  if (opts.fullStops && cleanStops.length > 0) {
    const chain = [o, ...cleanStops, d].filter(Boolean);
    return { text: chain.join(' → '), missingDest: false, isCommute };
  }

  if (cleanStops.length > 0) {
    const base = o ? `${o} → ${d}` : d;
    return { text: `${base} 외 ${cleanStops.length}곳`, missingDest: false, isCommute };
  }

  if (o && d) return { text: `${o} → ${d}`, missingDest: false, isCommute };
  return { text: d || o || EMPTY_CELL, missingDest: false, isCommute };
}
