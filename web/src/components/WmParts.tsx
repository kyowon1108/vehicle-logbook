// 직원 목업 화면(내 기록 · 예약 · 개인차량)이 같이 쓰는 작은 조각. CSS는 EmployeeShell.css(wm-).
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { MSG } from '../messages';
import { useMedia } from './useMedia';

/** 사원용 PC 폭(목업 w1~w3). 이 폭부터 엑셀식 표와 왼쪽 메뉴 */
export const useIsWide = () => useMedia('(min-width: 1024px)');

/** 차량 낱말: 차종 굵게 + 번호 흐리게 */
export function WmCarName({ model, plate }: { model: string; plate: string }) {
  return (
    <span className="wm-car">
      <b>{model}</b> <span className="wm-plate">{plate}</span>
    </span>
  );
}

/** [법인 | 개인] 같은 두 칸 고르기. pc면 표 화면의 작은 탭 */
export function WmSeg<T extends string>({ value, options, onChange, label, pc = false }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string; pc?: boolean }) {
  return (
    <div className={pc ? 'wm-tabs' : 'wm-seg'} role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** YYYY-MM 한 달 앞뒤 */
export function shiftMonth(ym: string, delta: number): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7)) - 1 + delta;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** 이번 달(KST) YYYY-MM */
export function thisMonth(): string {
  const kst = new Date(Date.now() + 9 * 3600_000);
  return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** 그 달 첫날·끝날 YYYY-MM-DD */
export function monthBounds(ym: string): { from: string; to: string } {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` };
}

/** ‹ 2026년 12월 › (다음 달은 이번 달까지만). compact면 "12월"만 */
export function WmMonthNav({ month, onChange, compact = false, pc = false, max = thisMonth() }: { month: string; onChange: (ym: string) => void; compact?: boolean; pc?: boolean; max?: string }) {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const label = compact ? MSG.WM.monthShort(m) : MSG.WM.monthLabel(y, m);
  const atMax = month >= max;
  if (pc) {
    return (
      <span className="wm-mon">
        <button type="button" aria-label={MSG.WM.prevMonth} onClick={() => onChange(shiftMonth(month, -1))}>
          <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <span aria-live="polite">{label}</span>
        <button type="button" aria-label={MSG.WM.nextMonth} disabled={atMax} onClick={() => onChange(shiftMonth(month, 1))}>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </span>
    );
  }
  return (
    <div className={`wm-month${compact ? ' compact' : ''}`}>
      <button type="button" className="wm-icon-btn" aria-label={MSG.WM.prevMonth} onClick={() => onChange(shiftMonth(month, -1))}>
        <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <span className="wm-month-label" aria-live="polite">
        {label}
      </span>
      <button type="button" className="wm-icon-btn" aria-label={MSG.WM.nextMonth} disabled={atMax} onClick={() => onChange(shiftMonth(month, 1))}>
        <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
}

/** "2026.12.01 ~ 2026.12.31" */
export function periodText(ym: string): string {
  const { from, to } = monthBounds(ym);
  return MSG.WM.period(from.replace(/-/g, '.'), to.replace(/-/g, '.'));
}

/** 작업 화면 머리: 뒤로 + 제목 */
export function WmAppBar({ title, onBack, aside }: { title: string; onBack?: () => void; aside?: ReactNode }) {
  const navigate = useNavigate();
  return (
    <header className="wm-appbar">
      <button type="button" className="wm-icon-btn" aria-label={MSG.WM.back} onClick={onBack ?? (() => navigate(-1))}>
        <ChevronLeft size={24} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <h1>{title}</h1>
      {aside}
    </header>
  );
}

/**
 * 표 칸(.wm-grid-wrap)이 보이는 높이만큼만 빈 줄을 채운다(페이지가 길어지지 않게, 표 안에서 스크롤).
 * ref를 표를 감싼 칸에 붙이고, 돌려준 수만큼 FillRows를 그린다.
 */
export function useFitRows<T extends HTMLElement>(dataRows: number) {
  const ref = useRef<T>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const head = el.querySelector('thead')?.getBoundingClientRect().height ?? 0;
      const foot = el.querySelector('tfoot')?.getBoundingClientRect().height ?? 0;
      const row = el.querySelector('tbody tr')?.getBoundingClientRect().height || 36;
      const free = el.clientHeight - head - foot;
      setCount(Math.max(0, Math.floor(free / row) - dataRows));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [dataRows]);
  return [ref, count] as const;
}

/** 표 아래 빈 줄(엑셀처럼 칸을 채움) */
export function FillRows({ count, cols }: { count: number; cols: number }) {
  if (count <= 0) return null;
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <tr key={`fill-${i}`} className="fill" aria-hidden="true">
          {Array.from({ length: cols }, (_, j) => (
            <td key={j} />
          ))}
        </tr>
      ))}
    </>
  );
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'] as const;
const kst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000);

/** KST 날짜 YYYY-MM-DD */
export const kstDayOf = (iso: string) => kst(iso).toISOString().slice(0, 10);
/** HH:mm(KST) */
export const hmOf = (iso: string) => kst(iso).toISOString().slice(11, 16);
/** "12.20(일)" */
export function mdDayOf(iso: string): string {
  const d = kst(iso);
  return `${d.getUTCMonth() + 1}.${String(d.getUTCDate()).padStart(2, '0')}(${WEEK[d.getUTCDay()]})`;
}
/** 날짜 머리 "12월 20일 일요일" */
export function dayHeadOf(iso: string): string {
  const d = kst(iso);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${WEEK[d.getUTCDay()]}요일`;
}
/** 시간 범위 "07:30~19:50", 끝이 다른 날이면 "07:30~12.16(수) 19:50", 끝이 없으면 "08:00~" */
export function hmRange(startIso: string, endIso: string | null, sep = '~'): string {
  if (!endIso) return `${hmOf(startIso)}${sep}`;
  return kstDayOf(startIso) === kstDayOf(endIso) ? `${hmOf(startIso)}${sep}${hmOf(endIso)}` : `${hmOf(startIso)}${sep}${mdDayOf(endIso)} ${hmOf(endIso)}`;
}
