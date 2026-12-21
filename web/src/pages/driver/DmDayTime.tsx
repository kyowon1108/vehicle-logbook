// 날짜 + 시각(24시간 글자) 한 줄. 도착 일시(도착 1단계)·기록 없는 구간 운행 추가에서 쓴다.
import { useId, type ReactNode } from 'react';
import { hm, kstDay, t2ms } from '../../api/rules';
import { DateInput } from '../../components/DateInput';
import { TIME_RE } from '../../components/TimeInput';

/** ISO·밀리초 → { day: YYYY-MM-DD, time: HH:MM } (KST) */
export function dayTimeOf(v: string | number): { day: string; time: string } {
  const msv = typeof v === 'number' ? v : t2ms(v);
  if (Number.isNaN(msv)) return { day: '', time: '' };
  return { day: kstDay(msv), time: hm(msv) };
}

/** KST 날짜·시각 → 밀리초. 형식이 틀리면 NaN */
export function dayTimeMs(day: string, time: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !TIME_RE.test(time)) return Number.NaN;
  return Date.parse(`${day}T${time}:00+09:00`);
}

function typed(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 4);
  if (raw.includes(':')) {
    const [h, m = ''] = raw.split(':');
    return `${h.replace(/\D/g, '').slice(-2)}:${m.replace(/\D/g, '').slice(0, 2)}`;
  }
  return d.length <= 2 ? d : `${d.slice(0, 2)}:${d.slice(2)}`;
}

export function DmDayTime({
  label,
  day,
  time,
  onChange,
  tone,
  help,
  disabled,
}: {
  label: string;
  day: string;
  time: string;
  onChange: (day: string, time: string) => void;
  /** warn: 눈에 띄게(반납 예정이 지남), err: 막음 */
  tone?: 'warn' | 'err';
  help?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className={`dm-field dm-daytime${tone ? ` is-${tone}` : ''}`}>
      <label htmlFor={id}>{label}</label>
      <div className="dm-daytime-row">
        {/* 앱 날짜 칸(언제나 YYYY-MM-DD). 브라우저 date 칸은 영어 설정에서 12/16/2026으로 보인다 */}
        <DateInput id={id} className="dm-daytime-day" value={day} onChange={(v) => onChange(v, time)} ariaLabel={label} disabled={disabled} invalid={tone === 'err'} />
        <div className="dm-input-wrap dm-daytime-time">
          <input
            inputMode="numeric"
            autoComplete="off"
            placeholder="09:00"
            maxLength={5}
            aria-label={`${label} 시각`}
            value={time}
            disabled={disabled}
            aria-invalid={tone === 'err' || undefined}
            onChange={(e) => onChange(day, typed(e.target.value))}
            onBlur={() => {
              if (/^\d:\d\d$/.test(time)) onChange(day, `0${time}`);
            }}
          />
        </div>
      </div>
      {help && <p className={`dm-help${tone ? ` ${tone}` : ''}`}>{help}</p>}
    </div>
  );
}
