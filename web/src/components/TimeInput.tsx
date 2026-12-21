import type { Ref } from 'react';
import { hm, kstDay, t2ms } from '../api/rules';

/** 24시간 "HH:MM"(U-06) */
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 서버 FutureSlack(10분)과 같은 미래 시각 허용 여유 */
export const FUTURE_SLACK_MS = 10 * 60_000;

/** ISO 시각을 KST 날짜(YYYY-MM-DD)와 시각(HH:MM)으로 나눈다 */
export function splitIsoDayTime(iso: string | null | undefined): { day: string; time: string } {
  const msv = t2ms(iso);
  if (Number.isNaN(msv)) return { day: '', time: '' };
  return { day: kstDay(msv), time: hm(msv) };
}

/** KST 날짜(YYYY-MM-DD)와 시각(HH:MM)을 밀리초 시각으로 합친다. 형식이 틀리면 NaN */
export function joinDayTimeMs(day: string, time: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !TIME_RE.test(time)) return Number.NaN;
  return Date.parse(`${day}T${time}:00+09:00`);
}

/** 친 글자를 "HH:MM" 쪽으로: 숫자만 치면 콜론을 넣고, "9:30"처럼 치면 그대로 둔다 */
function typedTime(raw: string): string {
  if (raw.includes(':')) {
    const [h, m = ''] = raw.split(':');
    const hh = h.replace(/\D/g, '').slice(-2);
    const mm = m.replace(/\D/g, '').slice(0, 2);
    return mm || raw.endsWith(':') ? `${hh}:${mm}` : hh;
  }
  const d = raw.replace(/\D/g, '').slice(0, 4);
  return d.length <= 2 ? d : `${d.slice(0, 2)}:${d.slice(2)}`;
}

/** 칸을 떠날 때 한 자리 시를 채운다(9:30 → 09:30, 930 → 09:30) */
function paddedTime(v: string): string {
  if (/^\d:\d\d$/.test(v)) return `0${v}`;
  if (/^\d{3}$/.test(v)) return `0${v[0]}:${v.slice(1)}`;
  if (/^\d{1,2}$/.test(v) && Number(v) < 24) return `${v.padStart(2, '0')}:00`;
  return v;
}

/**
 * 시각 칸(24시간 글자). 브라우저 time 칸은 언어 설정에 따라 "09:00 AM"으로 보여서(U-06) 글자 칸으로 둔다.
 * 맞는 값인지는 부르는 쪽이 TIME_RE로 본다.
 */
export function TimeInput({
  id,
  value,
  onChange,
  onBlur,
  invalid,
  describedBy,
  label,
  disabled,
  inputRef,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  describedBy?: string;
  /** label 요소가 없을 때 읽어 줄 이름 */
  label?: string;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <input
      id={id}
      ref={inputRef}
      className="input num"
      inputMode="numeric"
      autoComplete="off"
      placeholder="09:00"
      maxLength={5}
      value={value}
      disabled={disabled}
      aria-label={label}
      onChange={(e) => onChange(typedTime(e.target.value))}
      onBlur={() => {
        const p = paddedTime(value);
        if (p !== value) onChange(p);
        onBlur?.();
      }}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedBy}
    />
  );
}
