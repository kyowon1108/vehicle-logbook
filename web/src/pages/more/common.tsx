// 운전자 보조 묶음(운행 중·다녀온 기록·개인차량 기록·내 기록)이 함께 쓰는 작은 부품과 도우미.
// 다른 묶음이 쓰지 않게 이 폴더 안에만 둔다. 공용 부품이 따로 생기면 그쪽으로 옮긴다.
import { ChevronDown as ChevronDownIcon, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { USE_FIXTURES } from '../../api/client';
import { lastEmployee, loadDraft } from '../../api/draft';
import { monthRange } from '../../api/ops';
import type { Employee, TripCheck } from '../../api/types';
import { Sheet } from '../../components/Sheet';
import { Button } from '../../components/ui';
import { MSG } from '../../messages';

export { FUTURE_SLACK_MS, TIME_RE, TimeInput, joinDayTimeMs, splitIsoDayTime } from '../../components/TimeInput';

/** 지금 이 기기의 사용자(운행 중이면 그 운행의 사용자, 아니면 마지막으로 고른 사용자) */
export function currentEmployee(): Employee | null {
  return loadDraft().employee ?? lastEmployee();
}

/** 가짜 데이터 모드에서 ?mock= 쿼리를 다음 화면으로 이어 붙인다(D4) */
export function withMock(path: string): string {
  if (!USE_FIXTURES || typeof window === 'undefined') return path;
  const mock = new URLSearchParams(window.location.search).get('mock');
  if (!mock) return path;
  return `${path}${path.includes('?') ? '&' : '?'}mock=${encodeURIComponent(mock)}`;
}

/** 운전자 본인 화면용 판정 이유: 담당자 말투를 본인 할 일로 바꾸고 내부 운행 ID(T07 등)는 숨긴다(D4, S8) */
export function ownReasonText(c: TripCheck): string {
  if (c.code === 'ORGANIZE_OVERDUE') return MSG.FLD_01('도착지를');
  let text = c.reason
    .replace(/운행\s+T\d+\(([^)]+)\)/g, '$1 운행')
    .replace(/\bT\d{2,}\b\s*/g, '')
    .replace(/사용자에게 도착 기록이나 취소를 요청해 주세요\.?/g, MSG.V2D.openTooLongOwn)
    .replace(/사용자에게 정리를 요청해 주세요\.?/g, MSG.FLD_01('도착지를'))
    .trim();
  if (!text) text = MSG.FLD_01('기록을');
  return text;
}

export const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`;

/** 금액 칸: 숫자만 */
export const digits = (v: string) => v.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '').slice(0, 9);

/** 주유량 칸: 숫자와 소수점 하나(소수 둘째 자리까지) */
export function decimal(v: string): string {
  const s = v.replace(/[^\d.]/g, '');
  const [a, ...rest] = s.split('.');
  if (rest.length === 0) return a.slice(0, 4);
  return `${a.slice(0, 4)}.${rest.join('').slice(0, 2)}`;
}

export const toNum = (s: string): number | null => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s));

/** 주유량 표기: 45 → "45.0", 40.12 → "40.12" */
export const litersText = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** 최근 12개월(YYYY-MM, 최근 순) */
export function recentMonths(): string[] {
  const out: string[] = [];
  for (let i = 0; i < 12; i += 1) out.push(monthRange(-i).from.slice(0, 7));
  return out;
}
export const monthLabel = (ym: string) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`;

/** 화살표 아래로(선택 상자) */
export function ChevronDown() {
  return <ChevronDownIcon size={16} strokeWidth={1.75} aria-hidden="true" />;
}

/** 줄 끝 삭제 버튼(R-09): 44×44, 이름 있는 버튼 */
export function DeleteButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="icon-btn mv-del" aria-label={label} onClick={onClick} disabled={disabled}>
      <X size={20} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

/** 불러오는 중(패널 안 한 줄) */
export function Loading() {
  return (
    <p className="field-hint row mv-loading" role="status">
      <span className="spinner" aria-hidden="true" />
      불러오는 중
    </p>
  );
}

/** 띠(오류) + 다시 시도. 입력한 값은 화면이 그대로 둔다 */
export function ErrorBand({ message, onRetry, busy }: { message: string; onRetry?: () => void; busy?: boolean }) {
  return (
    <div className="notice notice-danger notice-row" role="alert">
      <span>{message}</span>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry} disabled={busy}>
          다시 시도
        </Button>
      )}
    </div>
  );
}

/**
 * 확인 창(ui-conventions 4장·9장: 휴대폰은 아래 시트, 버튼 두 개 가로 반반).
 * 제목은 질문, 본문은 대상. 위험 동작이면 danger.
 */
export function ConfirmSheet({
  title,
  body,
  confirmLabel,
  cancelLabel = '돌아가기',
  danger = true,
  busy = false,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  error?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <Sheet title={title} onClose={busy ? () => undefined : onClose}>
      {body != null && <p className="mv-confirm-body">{body}</p>}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="mv-confirm-actions">
        <button ref={cancelRef} type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
          {cancelLabel}
        </button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
          {confirmLabel}
        </Button>
      </div>
    </Sheet>
  );
}

/** 패널 제목 줄: 제목 + 개수, 오른쪽 보조 버튼 하나 */
export function PanelHead({ id, title, count, action }: { id: string; title: string; count?: string; action?: ReactNode }) {
  return (
    <div className="mv-panel-head">
      <h2 className="mv-panel-title" id={id}>
        {title}
        {count && <span className="mv-count">{count}</span>}
      </h2>
      {action}
    </div>
  );
}
