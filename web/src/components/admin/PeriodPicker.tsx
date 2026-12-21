/*
 * 쓰는 법: 기간 고르기. <PeriodPicker from="2026-12-01" to="2026-12-31" onChange={(from, to) => ...} />.
 * 왼쪽 [‹ 2026년 12월 ›]은 한 달씩 옮기고(그 달 1일~말일로), 오른쪽 "2026.12.01 ~ 2026.12.31"은 날짜를 직접 고친다.
 * step="year"면 [‹ 2026년 ›]으로 한 해씩 옮긴다. 날짜는 YYYY-MM-DD로 주고받는다. 고친 칸은 칸을 벗어나거나 Enter를 누를 때 반영한다.
 */
import { useEffect, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { MSG } from '../../messages';
import './GridTable.css';

const G = MSG.WS_GRID;
const p2 = (n: number) => String(n).padStart(2, '0');

/** 그 달 1일~말일 */
export function monthRangeOf(ym: string): { from: string; to: string } {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${p2(m)}-01`, to: `${y}-${p2(m)}-${p2(last)}` };
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}`;
}

const dotted = (ymd: string) => ymd.replace(/-/g, '.');

function parseDotted(text: string): string | null {
  const m = text.trim().match(/^(\d{4})[.\-/ ]?(\d{1,2})[.\-/ ]?(\d{1,2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${p2(mo)}-${p2(d)}`;
}

function DateText({ value, label, onCommit }: { value: string; label: string; onCommit: (ymd: string) => void }) {
  const [text, setText] = useState(dotted(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(dotted(value));
    setBad(false);
  }, [value]);
  const commit = () => {
    const ymd = parseDotted(text);
    if (!ymd) {
      setBad(true);
      return;
    }
    setBad(false);
    if (ymd !== value) onCommit(ymd);
    else setText(dotted(value));
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      aria-invalid={bad || undefined}
      value={text}
      maxLength={10}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          setText(dotted(value));
          setBad(false);
        }
      }}
    />
  );
}

export function PeriodPicker({
  from,
  to,
  onChange,
  step = 'month',
}: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  /** year면 [‹ 2026년 ›]으로 한 해씩(1월 1일~12월 31일) */
  step?: 'month' | 'year';
}) {
  const ym = from.slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const go = (delta: number) => {
    if (step === 'year') {
      onChange(`${y + delta}-01-01`, `${y + delta}-12-31`);
      return;
    }
    const r = monthRangeOf(shiftMonth(ym, delta));
    onChange(r.from, r.to);
  };
  return (
    <span className="pp">
      <span className="pp-mon">
        <button type="button" aria-label={step === 'year' ? G.prevYear : G.prevMonth} onClick={() => go(-1)}>
          <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <span aria-live="polite">{step === 'year' ? G.yearLabel(y) : G.monthLabel(y, m)}</span>
        <button type="button" aria-label={step === 'year' ? G.nextYear : G.nextMonth} onClick={() => go(1)}>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </span>
      <span className="pp-range">
        <DateText value={from} label={G.rangeFrom} onCommit={(v) => onChange(v, v > to ? v : to)} />
        <span aria-hidden="true">~</span>
        <DateText value={to} label={G.rangeTo} onCommit={(v) => onChange(v < from ? v : from, v)} />
      </span>
    </span>
  );
}
