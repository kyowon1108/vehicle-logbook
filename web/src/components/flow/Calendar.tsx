// 달력(목업 v2-driver-more 04c 돌아오는 날, 07 개인차량 여러 날). 날짜는 모두 KST 'YYYY-MM-DD' 글자로 주고받는다.
//
// 접근성(목업 README "달력 표시"):
// - 고른 날은 칸을 칠하고(모양) aria-pressed="true". 라벨에 "고름"을 넣지 않는다(aria-pressed와 겹쳐 두 번 읽힘)
// - 기록이 있는 날은 숫자 아래 점(모양) + 라벨 끝 "기록 있음"
// - 오늘은 테두리(모양) + 라벨 끝 "오늘"
// - 고를 수 없는 날은 흐리게 + disabled
// - 요일 줄과 범례는 aria-hidden(각 칸 라벨에 요일과 뜻이 이미 들어 있음)
// - 화살표로 하루·한 주, Home/End로 주의 처음·끝, PageUp/PageDown으로 달을 옮긴다. Tab으로는 달력에 한 번만 들어온다
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { kstDay } from '../../api/rules';
import { Sheet } from '../Sheet';
import './flow.css';

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

function parts(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return { y, m, d };
}
const p2 = (n: number) => String(n).padStart(2, '0');
const dayOf = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${dt.getUTCFullYear()}-${p2(dt.getUTCMonth() + 1)}-${p2(dt.getUTCDate())}`;
};
const weekdayOf = (day: string) => {
  const { y, m, d } = parts(day);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};
const addDays = (day: string, n: number) => {
  const { y, m, d } = parts(day);
  return dayOf(y, m, d + n);
};
const monthKey = (day: string) => day.slice(0, 7);
const addMonths = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${dt.getUTCFullYear()}-${p2(dt.getUTCMonth() + 1)}`;
};
const daysIn = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** 오늘(KST) */
export const todayKst = () => kstDay(Date.now());

/** "12월 18일 금요일" */
export function dayLabel(day: string): string {
  const { m, d } = parts(day);
  return `${m}월 ${d}일 ${WEEK[weekdayOf(day)]}요일`;
}

/** "12.18(금)" */
export function dayShort(day: string): string {
  const { m, d } = parts(day);
  return `${m}.${d}(${WEEK[weekdayOf(day)]})`;
}

export interface CalendarProps {
  /** 고르는 방식: 한 날(돌아오는 날) 또는 여러 날(개인차량 기록) */
  mode: 'single' | 'multiple';
  /** 고른 날들 */
  value: string[];
  onChange: (days: string[]) => void;
  /** 고를 수 있는 처음·끝 날(포함). 바깥은 disabled */
  min?: string;
  max?: string;
  /** 이미 기록이 있는 날(점) */
  marked?: string[];
  /** 그룹 라벨(스크린리더): "돌아오는 날 고르기" */
  label: string;
  /** 처음 보일 달. 없으면 고른 첫 날, 없으면 오늘 */
  initialMonth?: string;
  /** 오늘(시험용) */
  today?: string;
  /** 범례에 보일 항목(색이 아닌 모양을 글자로 풀어 줌) */
  legend?: ('picked' | 'today' | 'marked')[];
}

/** 화면 안에 놓는 달력(07처럼). 시트로 띄우려면 DateSheet */
export function Calendar({ mode, value, onChange, min, max, marked = [], label, initialMonth, today = todayKst(), legend }: CalendarProps) {
  const [month, setMonth] = useState(() => initialMonth ?? monthKey(value[0] ?? today));
  const picked = useMemo(() => new Set(value), [value]);
  const markedSet = useMemo(() => new Set(marked), [marked]);
  const [focusDay, setFocusDay] = useState<string>(() => value[0] ?? (min && today < min ? min : today));
  const gridRef = useRef<HTMLDivElement>(null);
  const wantFocus = useRef(false);

  const inRange = (day: string) => (!min || day >= min) && (!max || day <= max);
  const first = `${month}-01`;
  const lead = weekdayOf(first);
  const n = daysIn(month);
  const days = Array.from({ length: n }, (_, i) => `${month}-${p2(i + 1)}`);
  const tail = (7 - ((lead + n) % 7)) % 7;
  const canPrev = !min || addMonths(month, -1) >= monthKey(min);
  const canNext = !max || addMonths(month, 1) <= monthKey(max);

  // Tab이 들어올 칸: 이 달 안의 focusDay, 없으면 이 달의 고를 수 있는 첫 날
  const tabDay = monthKey(focusDay) === month && inRange(focusDay) ? focusDay : days.find(inRange) ?? days[0];

  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`)?.focus();
  }, [focusDay, month]);

  const toggle = (day: string) => {
    if (!inRange(day)) return;
    setFocusDay(day);
    if (mode === 'single') onChange([day]);
    else onChange(picked.has(day) ? value.filter((v) => v !== day) : [...value, day].sort());
  };

  const move = (to: string) => {
    if (min && to < min) to = min;
    if (max && to > max) to = max;
    wantFocus.current = true;
    setFocusDay(to);
    if (monthKey(to) !== month) setMonth(monthKey(to));
  };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, day: string) => {
    const wd = weekdayOf(day);
    const k = e.key;
    let to: string | null = null;
    if (k === 'ArrowLeft') to = addDays(day, -1);
    else if (k === 'ArrowRight') to = addDays(day, 1);
    else if (k === 'ArrowUp') to = addDays(day, -7);
    else if (k === 'ArrowDown') to = addDays(day, 7);
    else if (k === 'Home') to = addDays(day, -wd);
    else if (k === 'End') to = addDays(day, 6 - wd);
    else if (k === 'PageUp' || k === 'PageDown') {
      const { d } = parts(day);
      const m2 = addMonths(monthKey(day), k === 'PageUp' ? -1 : 1);
      to = `${m2}-${p2(Math.min(d, daysIn(m2)))}`;
    }
    if (to) {
      e.preventDefault();
      move(to);
    }
  };

  const [y, m] = month.split('-').map(Number);
  return (
    <div className="cal">
      <div className="cal-head">
        <button type="button" className="icon-btn" aria-label="이전 달" disabled={!canPrev} onClick={() => setMonth(addMonths(month, -1))}>
          <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <strong className="cal-month" aria-live="polite">
          {y}년 {m}월
        </strong>
        <button type="button" className="icon-btn" aria-label="다음 달" disabled={!canNext} onClick={() => setMonth(addMonths(month, 1))}>
          <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      <div className="cal-week" aria-hidden="true">
        {WEEK.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="cal-grid" role="group" aria-label={label} ref={gridRef}>
        {Array.from({ length: lead }, (_, i) => (
          <span key={`l${i}`} aria-hidden="true" />
        ))}
        {days.map((day) => {
          const ok = inRange(day);
          const isToday = day === today;
          const rec = markedSet.has(day);
          const extra = [isToday ? '오늘' : '', rec ? '기록 있음' : ''].filter(Boolean).join(', ');
          return (
            <button
              key={day}
              type="button"
              data-day={day}
              className={`cal-day${isToday ? ' is-today' : ''}${rec ? ' has-rec' : ''}`}
              disabled={!ok}
              aria-pressed={ok ? picked.has(day) : undefined}
              aria-label={extra ? `${dayLabel(day)}, ${extra}` : dayLabel(day)}
              tabIndex={day === tabDay ? 0 : -1}
              onClick={() => toggle(day)}
              onKeyDown={(e) => onKey(e, day)}
            >
              {parts(day).d}
            </button>
          );
        })}
        {Array.from({ length: tail }, (_, i) => (
          <span key={`t${i}`} aria-hidden="true" />
        ))}
      </div>
      {legend && legend.length > 0 && (
        <p className="cal-legend" aria-hidden="true">
          {legend.includes('picked') && (
            <span>
              <i className="lg-picked" />
              고른 날
            </span>
          )}
          {legend.includes('marked') && (
            <span>
              <i className="lg-rec" />
              기록 있음
            </span>
          )}
          {legend.includes('today') && (
            <span>
              <i className="lg-today" />
              오늘
            </span>
          )}
        </p>
      )}
    </div>
  );
}

export interface DateSheetProps extends Omit<CalendarProps, 'value' | 'onChange' | 'label'> {
  title: string;
  /** 제목 아래 한 줄(예: "지금 12/18(금)") */
  sub?: string;
  /** 처음 고른 날들 */
  initial: string[];
  /** 아래 주요 버튼 글자. 고른 날 수에 따라 바꾸려면 함수(예: n => `${n}일 고르기`) */
  confirmLabel: string | ((days: string[]) => string);
  /** 고른 날을 검사해 버튼 위에 보일 오류(예: 31일 초과 V2-42). 오류가 있으면 버튼이 꺼진다 */
  validate?: (days: string[]) => string;
  /** 오류는 아니지만 알려 줄 한 줄(예: V2-13) */
  note?: (days: string[]) => string;
  onConfirm: (days: string[]) => void;
  onClose: () => void;
}

/**
 * 달력 시트. 한 날 고르기(돌아오는 날, 04c)와 여러 날 고르기 둘 다.
 *   <DateSheet title="돌아오는 날" sub={`지금 ${dayShort(todayKst())}`} mode="single" min={todayKst()}
 *              initial={[trip.returnDate]} confirmLabel="이 날로 바꾸기" legend={['picked','today']}
 *              onConfirm={([d]) => save(d)} onClose={close} />
 */
export function DateSheet({ title, sub, initial, confirmLabel, validate, note, onConfirm, onClose, mode, ...cal }: DateSheetProps) {
  const [days, setDays] = useState<string[]>(initial.filter(Boolean));
  const error = validate?.(days) ?? '';
  const info = note?.(days) ?? '';
  const label = typeof confirmLabel === 'function' ? confirmLabel(days) : confirmLabel;
  const lineId = 'date-sheet-line';
  return (
    <Sheet title={title} onClose={onClose}>
      {sub && <p className="date-sheet-sub">{sub}</p>}
      <Calendar {...cal} mode={mode} value={days} onChange={setDays} label={`${title} 고르기`} />
      <div className="date-sheet-foot">
        {error ? (
          <p className="field-error" id={lineId} role="alert">
            {error}
          </p>
        ) : info ? (
          <p className="field-hint" id={lineId} aria-live="polite">
            {info}
          </p>
        ) : null}
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled={days.length === 0 || !!error}
          aria-describedby={error || info ? lineId : undefined}
          onClick={() => onConfirm(days)}
        >
          {label}
        </button>
      </div>
    </Sheet>
  );
}
