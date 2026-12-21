import type { Ref } from 'react';
import { MSG } from '../../messages';
import './flow.css';

/** 숫자만 남기고 앞의 0을 뺀다(7자리까지). odoRead.digits와 같다 */
export const odoDigits = (v: string) => v.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '').slice(0, 7);

/** 칸에 보일 글자(쉼표). 빈 값이면 '' */
export const odoText = (digits: string) => (digits === '' ? '' : Number(digits).toLocaleString('ko-KR'));

/** 칸 값(숫자 글자)을 숫자로. 빈 값이면 null */
export const odoNumber = (digits: string) => (digits === '' ? null : Number(digits));

/**
 * 기준값 줄(HINT-02, HINT-01).
 *   baselineLine({ start: 51728, end: 51860 }) → "출발 51,728km · 이번 +132km"
 *   baselineLine({ start: 51728, end: null })  → "출발 51,728km"   (읽는 중·빈 칸)
 *   baselineLine({ prevEnd: 51728 })            → "직전 도착 51,728km" (출발 계기판)
 */
export function baselineLine(b: { start?: number | null; end?: number | null; prevEnd?: number | null }): string {
  if (b.start != null) return MSG.HINT_02(b.start, b.end != null ? b.end - b.start : null);
  if (b.prevEnd != null) return MSG.HINT_01(b.prevEnd);
  return '';
}

export interface OdoFieldProps {
  id: string;
  label: string;
  /** 숫자 글자(쉼표 없음). 화면 상태는 odoDigits로 만든 글자를 둔다 */
  value: string;
  onChange: (digits: string) => void;
  /** 읽는 중: 칸 자리에 스피너 + "읽는 중"(CAP-04). 이때 입력은 받지 않는다(직접 입력을 열면 pending을 끈다) */
  pending?: boolean;
  /** 칸 아래 기본 줄(baselineLine 결과나 V2-19 같은 도움말) */
  hint?: string;
  /** 확인 요청(V2-08, V2-36, CAP-11 …). hint보다 앞선다 */
  warn?: string;
  /** 오류(VAL-01, FLD-01 …). warn보다 앞서고 칸을 aria-invalid로 */
  error?: string;
  /** 칸 아래 줄 오른쪽 글자 버튼(예: "출발값 고치기") */
  action?: { label: string; onClick: () => void; disabled?: boolean };
  /** 큰 숫자 칸(계기판 화면). 정리하기 카드처럼 좁은 곳은 false */
  large?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  /** 사용자가 칸을 건드렸을 때(늦게 온 판독이 덮어쓰지 않게 화면이 기억) */
  onTyped?: () => void;
  inputRef?: Ref<HTMLInputElement>;
}

/**
 * 누적 주행거리 큰 숫자 칸 + 그 아래 한 줄(목업 05b, 05e, 05d, 09). 한 칸에 한 줄만 보인다(오류 > 확인 요청 > 도움말).
 * 라벨·칸·줄은 aria-describedby로 이어진다. 줄 id는 `${id}-line`.
 */
export function OdoField({ id, label, value, onChange, pending = false, hint, warn, error, action, large = true, readOnly, disabled, onTyped, inputRef }: OdoFieldProps) {
  const lineId = `${id}-line`;
  const labelId = `${id}-label`;
  const line = error ? { cls: 'field-error', text: error } : warn ? { cls: 'field-warn', text: warn } : hint ? { cls: 'field-hint', text: hint } : null;
  return (
    <div className="odo-field">
      <div className="field">
        {pending ? (
          <span className="field-label" id={labelId}>
            {label}
          </span>
        ) : (
          <label htmlFor={id} id={labelId}>
            {label}
          </label>
        )}
        {pending ? (
          <div className="input input-reading input-pending" id={id} role="status" aria-busy="true" aria-labelledby={labelId} aria-describedby={line ? lineId : undefined}>
            <span className="spinner" aria-hidden="true" />
            {MSG.CAP_04}
          </div>
        ) : (
          <div className={`input-unit${large ? ' input-unit-lg' : ''}`}>
            <input
              ref={inputRef}
              id={id}
              className={`input${large ? ' input-reading' : ''} num`}
              inputMode="numeric"
              autoComplete="off"
              enterKeyHint="done"
              value={odoText(value)}
              readOnly={readOnly}
              disabled={disabled}
              onChange={(e) => {
                onTyped?.();
                onChange(odoDigits(e.target.value));
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={line ? lineId : undefined}
            />
            <span aria-hidden="true">km</span>
          </div>
        )}
      </div>
      {(line || action) && (
        <div className="hint-row">
          {line ? (
            <p className={line.cls} id={lineId} aria-live="polite">
              {line.text}
            </p>
          ) : (
            <p aria-hidden="true" />
          )}
          {action && (
            <button type="button" className="btn-link" onClick={action.onClick} disabled={action.disabled}>
              {action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
