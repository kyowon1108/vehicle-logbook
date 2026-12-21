import { ChevronLeft } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CheckLevel, Level } from '../api/types';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger';
  block?: boolean;
};

export function Button({ variant = 'secondary', block, className = '', type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={`btn btn-${variant} ${block ? 'btn-block' : ''} ${className}`} {...rest} />;
}

export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}>{children}</section>;
}

type Tone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

const LEVEL: Record<Level | CheckLevel, { tone: Tone; label: string }> = {
  ok: { tone: 'success', label: '정상' },
  info: { tone: 'neutral', label: '알림' },
  check: { tone: 'warning', label: '확인 필요' },
  mismatch: { tone: 'danger', label: '불일치' },
};

export function LevelBadge({ level }: { level: Level | CheckLevel }) {
  return <Badge tone={LEVEL[level].tone}>{LEVEL[level].label}</Badge>;
}

/** 모바일 상단 바. 뒤로 가기는 이전 화면으로 돌아간다. */
export function AppBar({ title, back = true }: { title: string; back?: boolean }) {
  const navigate = useNavigate();
  return (
    <header className="appbar">
      {back && (
        <button type="button" className="appbar-back" aria-label="뒤로" onClick={() => navigate(-1)}>
          <ChevronLeft size={24} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
      <h1>{title}</h1>
    </header>
  );
}

/** 모바일 아래쪽 고정 버튼 영역 */
export function ActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="action-bar">
      <div className="action-bar-inner">{children}</div>
    </div>
  );
}

/** 저장이 막혔을 때 첫 오류 칸으로 옮겨 간다(edge-case-review #1). 렌더가 끝난 뒤 찾는다. */
export function focusFirstError() {
  window.setTimeout(() => {
    const el = document.querySelector<HTMLElement>('[aria-invalid="true"], .field-error, .notice-danger');
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (el.matches('input, select, textarea, button')) el.focus({ preventScroll: true });
  }, 0);
}

/**
 * 운행 한 건의 상태 배지(13:10 결정 6·8): 취소됨 → "취소"(neutral), 운행 중 → "운행 중"(info),
 * 끝난 운행 → 판정 배지(정상·확인 필요·불일치).
 */
export function TripStateBadge({ trip }: { trip: { level: Level; endedAt: string | null; status?: 'in_use' | 'completed' | 'cancelled' } }) {
  const status = trip.status ?? (trip.endedAt ? 'completed' : 'in_use');
  if (status === 'cancelled') return <Badge tone="neutral">취소</Badge>;
  if (status === 'in_use') return <Badge tone="info">운행 중</Badge>;
  return <LevelBadge level={trip.level} />;
}
