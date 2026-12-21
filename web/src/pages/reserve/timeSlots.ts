// 예약 시간표 계산(07:00~24:00, 30분 칸 34개). 화면 없이 숫자만 다룬다.
import type { Reservation, Vehicle } from '../../api/types';
import { addDays, combineDateTime, toDateStr, toTimeStr } from './reserveHelpers';

export const DAY_START_MIN = 7 * 60;
export const DAY_END_MIN = 24 * 60;
export const SLOT_MIN = 30;
export const SLOTS = (DAY_END_MIN - DAY_START_MIN) / SLOT_MIN; // 34

/** 고른 시간: 칸 번호 s(포함) ~ e(제외). 0 = 07:00, 34 = 24:00 */
export interface SlotRange {
  s: number;
  e: number;
}

export interface BusyBlock {
  r: Reservation;
  /** 칸 단위(소수 가능), 08~20 안으로 자름 */
  s: number;
  e: number;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

/** 칸 경계 번호 → "HH:MM" */
export function slotLabel(i: number): string {
  const m = DAY_START_MIN + i * SLOT_MIN;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

/** 칸 경계 → ISO. 24:00은 다음 날 00:00 */
export function slotIso(dateStr: string, i: number): string | null {
  const m = DAY_START_MIN + i * SLOT_MIN;
  if (m >= 1440) return combineDateTime(addDays(dateStr, 1), `${pad2(Math.floor((m - 1440) / 60))}:${pad2(m % 60)}`);
  return combineDateTime(dateStr, slotLabel(i));
}

/** 그 날 시간표 범위(07:00 ~ 다음 날 00:00) */
export function gridBoundsIso(dateStr: string): { from: string; to: string } {
  return { from: slotIso(dateStr, 0) ?? `${dateStr}T07:00:00+09:00`, to: slotIso(dateStr, SLOTS) ?? `${dateStr}T23:59:00+09:00` };
}

/** "HH:MM" → 칸 경계 번호(30분 단위가 아니면 내림) */
export function slotOfTime(t: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  if (!m) return 0;
  const min = Number(m[1]) * 60 + Number(m[2]);
  return Math.max(0, Math.min(SLOTS, Math.floor((min - DAY_START_MIN) / SLOT_MIN)));
}

/** 그 날 KST 0시부터의 분 */
function minutesInDay(iso: string, dateStr: string): number {
  return (Date.parse(iso) - Date.parse(`${dateStr}T00:00:00+09:00`)) / 60_000;
}

export function busyBlocks(list: Reservation[], dateStr: string, excludeId?: string): BusyBlock[] {
  return list
    .filter((r) => r.id !== excludeId)
    .map((r) => {
      const s = (minutesInDay(r.startAt, dateStr) - DAY_START_MIN) / SLOT_MIN;
      const e = (minutesInDay(r.endAt, dateStr) - DAY_START_MIN) / SLOT_MIN;
      return { r, s: Math.max(0, Math.min(SLOTS, s)), e: Math.max(0, Math.min(SLOTS, e)) };
    })
    .filter((b) => b.e > b.s)
    .sort((a, b) => a.s - b.s);
}

/** 오늘이면 지금(KST) 이후 첫 30분 칸, 지난 날이면 34(모두 지남), 앞날이면 0 */
export function firstOpenSlot(dateStr: string, now = new Date()): number {
  const today = toDateStr(now);
  if (dateStr < today) return SLOTS;
  if (dateStr > today) return 0;
  const [hh, mm] = toTimeStr(now).split(':').map(Number);
  const nowMin = (hh || 0) * 60 + (mm || 0);
  return Math.max(0, Math.min(SLOTS, Math.ceil((nowMin - DAY_START_MIN) / SLOT_MIN)));
}

export function overlapOf(range: SlotRange, blocks: BusyBlock[]): BusyBlock | null {
  return blocks.find((b) => b.s < range.e && b.e > range.s) ?? null;
}

/** "2시간", "1시간 30분", "30분" */
export function durationLabel(range: SlotRange): string {
  const min = (range.e - range.s) * SLOT_MIN;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h && m) return `${h}시간 ${m}분`;
  return h ? `${h}시간` : `${m}분`;
}

/** "12.19(토)" */
export function dayLabel(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const u = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${u.getUTCMonth() + 1}.${u.getUTCDate()}(${WEEK[u.getUTCDay()]})`;
}

/** "오늘 12.19(토)" · "내일 12.20(일)" · "12.21(월)" */
export function relativeDayLabel(dateStr: string, now = new Date()): string {
  const today = toDateStr(now);
  if (dateStr === today) return `오늘 ${dayLabel(dateStr)}`;
  if (dateStr === addDays(today, 1)) return `내일 ${dayLabel(dateStr)}`;
  return dayLabel(dateStr);
}

export interface CarDaySummary {
  /** 고를 수 없으면 이유 */
  disabledReason: string | null;
  body: string;
  meta: string | null;
  value: string | null;
  freeSlots: number;
}

/** 차량 고르기 목록 한 줄: 그 날 비어 있는 정도 */
export function summarizeCarDay(v: Vehicle, blocks: BusyBlock[], dateStr: string, now = new Date()): CarDaySummary {
  const isToday = dateStr === toDateStr(now);
  const first = firstOpenSlot(dateStr, now);
  const meta = blocks.length
    ? blocks.map((b) => `${slotLabel(Math.floor(b.s))}~${slotLabel(Math.ceil(b.e))} ${b.r.employeeName}`).join(' · ')
    : null;
  if (v.status === 'maintenance') {
    return { disabledReason: '정비 중', body: '정비 중이라 예약할 수 없습니다', meta: null, value: null, freeSlots: 0 };
  }
  let free = 0;
  for (let i = first; i < SLOTS; i += 1) {
    if (!blocks.some((b) => b.s < i + 1 && b.e > i)) free += 1;
  }
  if (free === 0) {
    return {
      disabledReason: '빈 시간 없음',
      body: first >= SLOTS ? '예약할 수 있는 시간이 지났습니다' : '남은 시간이 모두 예약되어 있습니다',
      meta,
      value: null,
      freeSlots: 0,
    };
  }
  const current = isToday ? blocks.find((b) => b.s <= first && b.e > first) : undefined;
  let body: string;
  if (current) {
    // 이어 붙은 예약(14~16, 16~18)은 한 덩어리로 보고 끝나는 시각을 찾는다
    let end = current.e;
    for (let grew = true; grew; ) {
      grew = false;
      for (const b of blocks) {
        if (b.s <= end && b.e > end) {
          end = b.e;
          grew = true;
        }
      }
    }
    body = `${slotLabel(Math.ceil(end))}까지 사용 중`;
  } else if (blocks.length === 0) {
    body = isToday ? (v.status === 'in_use' ? '지금 운행 중 · 예약 없음' : '지금부터 비어 있음') : '종일 비어 있음';
  } else {
    body = `${isToday ? '오늘' : '이날'} 예약 ${blocks.length}건`;
  }
  const allFree = free === SLOTS - first;
  const hours = (free * SLOT_MIN) / 60;
  const value = allFree && first === 0 ? '종일 가능' : `빈 시간 ${Number.isInteger(hours) ? hours : hours.toFixed(1)}시간`;
  return { disabledReason: null, body, meta, value, freeSlots: free };
}

/** 분 → "15시간", "1일 3시간", "1시간 30분" */
export function minutesLabel(min: number): string {
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  const parts = [d ? `${d}일` : '', h ? `${h}시간` : '', m ? `${m}분` : ''].filter(Boolean);
  return parts.join(' ') || '0분';
}

/** 하루 30분 단위 시각 목록 00:00 ~ 23:30 */
export const ALL_TIMES = Array.from({ length: 48 }, (_, k) => `${pad2(Math.floor(k / 2))}:${k % 2 ? '30' : '00'}`);

export function busyAt(blocks: BusyBlock[], i: number): BusyBlock | undefined {
  return blocks.find((b) => b.s < i + 1 && b.e > i);
}

/** 빈 칸 s가 들어 있는 빈 구간 [lo, hi). next는 hi에서 시작하는 예약 */
export function freeWindow(blocks: BusyBlock[], s: number, firstSlot: number): { lo: number; hi: number; next: BusyBlock | null } {
  let lo = firstSlot;
  let hi = SLOTS;
  let next: BusyBlock | null = null;
  for (const b of blocks) {
    const bs = Math.floor(b.s);
    const be = Math.ceil(b.e);
    if (be <= s) lo = Math.max(lo, be);
    else if (bs > s && bs < hi) {
      hi = bs;
      next = b;
    }
  }
  return { lo, hi, next };
}

/** from 이후 len칸이 비어 있는 첫 시작 칸(없으면 null) */
export function nextFreeStart(blocks: BusyBlock[], from: number, len: number): number | null {
  for (let s = from; s + len <= SLOTS; s += 1) {
    let ok = true;
    for (let i = s; i < s + len; i += 1) if (busyAt(blocks, i)) ok = false;
    if (ok) return s;
  }
  return null;
}
