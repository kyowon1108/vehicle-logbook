// 직원 모바일 화면(dm)의 작은 부품. 모양은 mockups/work-site-m/m.css를 dm.css로 옮긴 것.
import { ChevronLeft, X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { DriverShell } from '../../components/DriverShell';
import { CarImg } from '../../components/CarImg';
import { MSG } from '../../messages';
import './dm.css';

const M = MSG.DM;

/** 화면 틀. bar: 아래 고정 버튼이 있는 작업 화면, tabs: 아래 탭(홈) */
export function DmShell({ children, bar = false, tabs = false }: { children: ReactNode; bar?: boolean; tabs?: boolean }) {
  return (
    <DriverShell className={`dm${bar ? ' dm-has-bar' : ''}`} tabs={tabs}>
      {children}
    </DriverShell>
  );
}

/** "12.20(일) 08:00 ~ 12.22(화) 18:00": 좁은 폭에서는 "~" 뒤에서만 줄을 바꾼다 */
export function DmRange({ text }: { text: string }) {
  const parts = text.split(' ~ ');
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          <span className="dm-nowrap">{i < parts.length - 1 ? `${p} ~` : p}</span>
          {i < parts.length - 1 ? ' ' : ''}
        </span>
      ))}
    </>
  );
}

/** 차종(굵게) + 번호(흐림) 한 줄 */
export function DmCarName({ model, plate }: { model: string; plate: string }) {
  return (
    <span className="dm-car">
      <b>{model}</b> <span className="dm-plate">{plate}</span>
    </span>
  );
}

/** 차 머리: 그림 + 차종 / 번호 두 줄 (+ 오른쪽 링크) */
export function DmCarHead({ model, plate, size = 'md', side }: { model: string; plate: string; size?: 'md' | 'lg'; side?: ReactNode }) {
  return (
    <div className="dm-car-head">
      <CarImg model={model} size={size === 'lg' ? 'lg' : 'sm'} />
      <p className="dm-name">
        {model}
        <span className="dm-plate">{plate}</span>
      </p>
      {side && <span className="dm-side-link">{side}</span>}
    </div>
  );
}

/** 작업 화면 머리: 뒤로(<) 또는 닫기(X) + 제목 + 단계 번호 */
export function DmAppBar({ title, onBack, close = false, step }: { title: string; onBack?: () => void; close?: boolean; step?: string }) {
  return (
    <header className="dm-appbar">
      {onBack && (
        <button type="button" className="dm-icon-btn" onClick={onBack} aria-label={close ? M.close : M.back}>
          {close ? <X size={24} strokeWidth={1.75} aria-hidden="true" /> : <ChevronLeft size={24} strokeWidth={1.75} aria-hidden="true" />}
        </button>
      )}
      <h1>{title}</h1>
      {step && <span className="dm-step-no">{step}</span>}
    </header>
  );
}

/** 단계 막대(1/3) */
export function DmSteps({ at, of }: { at: number; of: number }) {
  return (
    <div className="dm-steps" aria-hidden="true">
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={i < at ? 'on' : undefined} />
      ))}
    </div>
  );
}

/** 아래 고정 버튼 영역. kind: one(한 개), two(보조 1 : 주요 2), even(반반) */
export function DmBar({ kind = 'one', note, children }: { kind?: 'one' | 'two' | 'even'; note?: string; children: ReactNode }) {
  return (
    <div className="dm-bar">
      {note && (
        <p className="dm-bar-note" role="alert">
          {note}
        </p>
      )}
      <div className={`dm-bar-inner ${kind}`}>{children}</div>
    </div>
  );
}

/** 탭 묶음 [A | B] */
export function DmSeg<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="dm-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)} disabled={disabled}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 이름 + 입력칸(한 줄 글자) */
export function DmTextField({
  label,
  value,
  onChange,
  placeholder,
  unit,
  inputMode,
  disabled,
  autoFocus,
  error,
  trailing,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  unit?: string;
  inputMode?: 'numeric' | 'decimal' | 'text';
  disabled?: boolean;
  autoFocus?: boolean;
  error?: string;
  trailing?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="dm-field">
      <label htmlFor={id}>{label}</label>
      <div className={trailing ? 'dm-via' : undefined}>
        <div className="dm-input-wrap">
          <input
            id={id}
            value={value}
            placeholder={placeholder}
            inputMode={inputMode}
            disabled={disabled}
            autoFocus={autoFocus}
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            onChange={(e) => onChange(e.target.value)}
          />
          {unit && <span className="dm-unit">{unit}</span>}
        </div>
        {trailing}
      </div>
      {error && <p className="dm-field-error">{error}</p>}
    </div>
  );
}

/** 아래에서 올라오는 시트. Escape·바깥 누르면 닫힘 */
export function DmSheet({ title, onClose, children, busy = false }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('button, input, [href]');
    first?.focus();
    return () => prev?.focus?.();
  }, []);
  return (
    <>
      <div className="dm-dim" onClick={() => !busy && onClose()} aria-hidden="true" />
      <div
        ref={ref}
        className="dm-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) onClose();
        }}
      >
        <div className="dm-grip" />
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </>
  );
}

/** 띠 한 줄(+ 다시 시도) */
export function DmBand({ tone, text, onRetry }: { tone: 'danger' | 'warning' | 'info'; text: string; onRetry?: () => void }) {
  return (
    <div className={`dm-band ${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <span>{text}</span>
      {onRetry && (
        <button type="button" className="dm-btn dm-btn-sec dm-btn-sm" onClick={onRetry}>
          {M.retry}
        </button>
      )}
    </div>
  );
}

export function DmLoading() {
  return (
    <p className="dm-loading" role="status">
      <span className="dm-spin" aria-hidden="true" />
      {M.loading}
    </p>
  );
}
