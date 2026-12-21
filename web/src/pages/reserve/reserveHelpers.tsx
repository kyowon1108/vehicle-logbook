import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { USE_FIXTURES } from '../../api/client';
import { lastEmployee, loadDraft } from '../../api/draft';
import type { Employee, Reservation, ReservationStatus, ReservationUsage, Vehicle } from '../../api/types';
import { isOverdue } from '../../format';
import { MSG } from '../../messages';

export type BadgeTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

export const STATUS_META: Record<ReservationStatus, { label: string; tone: BadgeTone }> = {
  active: { label: '예약됨', tone: 'neutral' },
  in_use: { label: '운행 중', tone: 'info' },
  returned: { label: '반납 완료', tone: 'success' },
  cancelled: { label: '취소', tone: 'neutral' },
  cancelled_by_admin: { label: '관리자 취소', tone: 'warning' },
};

/** 가짜 데이터 모드에서 주소 뒤 ?mock= 갈래를 다음 화면에도 이어 준다 */
export function withMock(path: string): string {
  if (!USE_FIXTURES || typeof window === 'undefined') return path;
  const m = new URLSearchParams(window.location.search).get('mock');
  if (!m) return path;
  return `${path}${path.includes('?') ? '&' : '?'}mock=${encodeURIComponent(m)}`;
}

/** 상태 배지. "반납 지연"은 저장하지 않고 화면이 계산(in_use + 반납 예정 + 30분) */
export function statusMetaOf(r: Pick<Reservation, 'status' | 'endAt'>): { label: string; tone: BadgeTone } {
  if (isOverdue(r)) return { label: '반납 지연', tone: 'warning' };
  return STATUS_META[r.status];
}

export const USAGE_LABEL: Record<ReservationUsage, string> = {
  general: '일반업무',
  commute: '출퇴근',
};

/**
 * 예약 화면의 "나". 로그인이 없어서 운전자 흐름에서 마지막으로 고른 사용자(기기에 기억)를 쓴다.
 * 아무도 고른 적 없으면 null. 가짜 사원으로 채우지 않는다(ERP 연결 시 엉뚱한 이름으로 저장되던 문제).
 */
export function currentEmployee(): Employee | null {
  return loadDraft().employee ?? lastEmployee() ?? null;
}

export function fallbackVehicle(r: Reservation): Vehicle {
  return {
    id: r.vehicleId,
    model: r.model || '법인차량',
    plateNo: r.plateNo ?? '',
    kind: 'corporate',
    category: '승용',
    status: 'available',
    ownerEmployeeId: null,
    lastOdo: null,
    lastDestination: null,
    deletedAt: null,
  };
}

const KST_OFFSET_MS = 9 * 3600_000;
const pad2 = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD (KST 날짜) */
export function toDateStr(d: Date): string {
  const kst = new Date(d.getTime() + KST_OFFSET_MS);
  return `${kst.getUTCFullYear()}-${pad2(kst.getUTCMonth() + 1)}-${pad2(kst.getUTCDate())}`;
}

/** HH:mm (KST 시각) */
export function toTimeStr(d: Date): string {
  const kst = new Date(d.getTime() + KST_OFFSET_MS);
  return `${pad2(kst.getUTCHours())}:${pad2(kst.getUTCMinutes())}`;
}

/** YYYY-MM-DD HH:mm (상세용, ui-conventions 3장) */
export function formatFullDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return `${toDateStr(d)} ${toTimeStr(d)}`;
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'] as const;

/** 12.19(토) 09:00~12:00 또는 날짜가 다르면 12.19(토) 09:00~12.20(일) 12:00 */
export function formatPeriod(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '-';
  const sDate = formatShortDate(toDateStr(s));
  const eDate = formatShortDate(toDateStr(e));
  if (sDate === eDate) {
    return `${sDate} ${toTimeStr(s)}~${toTimeStr(e)}`;
  }
  return `${sDate} ${toTimeStr(s)}~${eDate} ${toTimeStr(e)}`;
}

/** 09:00~11:00 (같은 날 시간만) */
export function formatTimeRange(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '-';
  return `${toTimeStr(s)}~${toTimeStr(e)}`;
}

/** YYYY-MM-DD + HH:mm -> KST(+09:00) 고정 ISO 문자열 */
export function combineDateTime(dateStr: string, timeStr: string): string | null {
  if (!dateStr || !timeStr) return null;
  const mDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const mTime = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!mDate || !mTime) return null;
  const y = Number(mDate[1]);
  const mo = Number(mDate[2]);
  const day = Number(mDate[3]);
  const h = Number(mTime[1]);
  const mi = Number(mTime[2]);
  if (h > 23 || mi > 59 || mo < 1 || mo > 12 || day < 1 || day > 31) return null;
  const u = new Date(Date.UTC(y, mo - 1, day));
  if (u.getUTCFullYear() !== y || u.getUTCMonth() !== mo - 1 || u.getUTCDate() !== day) return null;
  return `${y}-${pad2(mo)}-${pad2(day)}T${pad2(h)}:${pad2(mi)}:00+09:00`;
}

export function addDays(dateStr: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return addDays(toDateStr(new Date()), delta);
  const u = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta));
  return `${u.getUTCFullYear()}-${pad2(u.getUTCMonth() + 1)}-${pad2(u.getUTCDate())}`;
}

export function formatShortDate(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const u = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${u.getUTCMonth() + 1}.${u.getUTCDate()}(${WEEK[u.getUTCDay()]})`;
}

export function dayBoundsIso(dateStr: string): { from: string; to: string } {
  const from = combineDateTime(dateStr, '08:00') ?? `${dateStr}T08:00:00+09:00`;
  const to = combineDateTime(dateStr, '20:00') ?? `${dateStr}T20:00:00+09:00`;
  return { from, to };
}

/** 데스크톱 상단 공통 바 */
export function ReserveTopbar({ employee }: { employee: Employee | null }) {
  return (
    <div className="topbar rsv-topbar">
      <Link to={withMock('/')} className="rsv-brand">
        {MSG.V2C_LABEL.appTitle}
      </Link>
      <nav className="nav" aria-label="주 메뉴">
        <Link to={withMock('/')}>운행 기록</Link>
        <Link to={withMock('/reserve')} className="active" aria-current="page">
          예약
        </Link>
        <Link to={withMock('/my')}>내 기록</Link>
      </nav>
      <div className="rsv-topbar-right">
        {employee && (
          <span className="rsv-topbar-user">
            {employee.name} · {employee.department}
          </span>
        )}
      </div>
    </div>
  );
}

export function BackArrowIcon() {
  return <ChevronLeft size={24} strokeWidth={1.75} aria-hidden="true" />;
}

export function ChevronRightIcon() {
  return <ChevronRight size={24} strokeWidth={1.75} aria-hidden="true" />;
}

export function ChevronDownIcon() {
  return <ChevronDown size={20} strokeWidth={1.75} aria-hidden="true" />;
}

export function CloseIcon() {
  return <X size={24} strokeWidth={1.75} aria-hidden="true" />;
}

/** 미디어 쿼리 값. 화면 폭이 바뀌면 다시 그린다 */
export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}
