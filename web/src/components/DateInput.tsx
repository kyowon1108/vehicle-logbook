// 한국식 날짜 입력 칸 (YYYY-MM-DD 고정 표기).
// 브라우저 언어 설정에 따라 mm/dd/yyyy가 나오는 기본 <input type="date">를 쓰지 않고,
// 늘 "YYYY-MM-DD"로 보여 주며 숫자 직접 입력과 달력 선택(데스크톱 팝오버 / 모바일 시트)을 지원한다.
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { Calendar as CalendarIcon } from 'lucide-react';
import { Calendar, todayKst } from './flow/Calendar';
import { Sheet } from './Sheet';
import { MSG } from '../messages';

export interface DateInputProps {
  id?: string;
  /** 'YYYY-MM-DD' 또는 '' */
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  allowClear?: boolean;
  className?: string;
}

export function isValidYmd(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

/** 숫자만 쳐도 2026-12-18 꼴로 하이픈을 맞춰 준다 */
function formatDraftYmd(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{0,2}(-\d{0,2})?$/.test(trimmed)) return trimmed.slice(0, 10);
  const digits = trimmed.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

export function DateInput({
  id,
  value,
  onChange,
  min,
  max,
  placeholder = 'YYYY-MM-DD',
  ariaLabel,
  disabled = false,
  required = false,
  invalid = false,
  allowClear = false,
  className = '',
}: DateInputProps) {
  const [draft, setDraft] = useState(value);
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const inRange = (ymd: string) => (!min || ymd >= min) && (!max || ymd <= max);

  const commitDraft = (text: string) => {
    const clean = text.trim();
    if (!clean) {
      if (allowClear || !required) {
        onChange('');
        setDraft('');
      } else {
        setDraft(value);
      }
      return;
    }
    if (isValidYmd(clean) && inRange(clean)) {
      onChange(clean);
      setDraft(clean);
    } else {
      setDraft(value);
    }
  };

  const handleInput = (e: ChangeEvent<HTMLInputElement>) => {
    const formatted = formatDraftYmd(e.target.value);
    setDraft(formatted);
    if (formatted === '' && (allowClear || !required)) {
      onChange('');
    } else if (isValidYmd(formatted) && inRange(formatted)) {
      onChange(formatted);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      commitDraft(draft);
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setOpen(false);
    }
  };

  const toggleOpen = () => {
    if (disabled) return;
    if (!open && wrapRef.current && typeof window !== 'undefined') {
      const rect = wrapRef.current.getBoundingClientRect();
      setAlignRight(rect.left + 328 > window.innerWidth - 12);
      setOpenUp(rect.bottom + 380 > window.innerHeight - 12 && rect.top > 380);
    }
    setOpen((o) => !o);
  };

  useEffect(() => {
    if (!open) return;
    const isMobile = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches;
    if (isMobile) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const today = todayKst();
  const canPickToday = inRange(today);
  const pickDay = (days: string[]) => {
    const picked = days[0];
    if (picked && inRange(picked)) {
      onChange(picked);
      setDraft(picked);
      setOpen(false);
    }
  };

  const isMobile = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches;

  const pickerBody = (
    <>
      <Calendar
        mode="single"
        value={isValidYmd(value) ? [value] : []}
        onChange={pickDay}
        min={min}
        max={max}
        initialMonth={isValidYmd(value) ? value.slice(0, 7) : undefined}
        label={ariaLabel ?? '날짜 고르기'}
      />
      <div className="date-popover-foot">
        {canPickToday && (
          <button
            type="button"
            className="btn-link"
            onClick={() => pickDay([today])}
          >
            {MSG.V2A_DATE.today}
          </button>
        )}
        {(allowClear || !required) && value && (
          <button
            type="button"
            className="btn-link"
            onClick={() => {
              onChange('');
              setDraft('');
              setOpen(false);
            }}
          >
            {MSG.V2A_DATE.clear}
          </button>
        )}
      </div>
    </>
  );

  return (
    <div className={`date-input-wrap ${className}`.trim()} ref={wrapRef}>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className="input date-input-field"
        value={draft}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        required={required}
        maxLength={10}
        onChange={handleInput}
        onBlur={() => commitDraft(draft)}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        className="date-input-btn"
        aria-label={MSG.V2A_DATE.openCalendar(ariaLabel)}
        aria-expanded={open}
        disabled={disabled}
        onClick={toggleOpen}
      >
        <CalendarIcon size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>

      {open && !isMobile && (
        <div
          className={`date-popover${alignRight ? ' is-right' : ''}${openUp ? ' is-up' : ''}`}
          role="dialog"
          aria-label={ariaLabel ?? '달력'}
        >
          {pickerBody}
        </div>
      )}

      {open && isMobile && (
        <Sheet title={ariaLabel ?? '날짜 선택'} onClose={() => setOpen(false)}>
          {pickerBody}
        </Sheet>
      )}
    </div>
  );
}
