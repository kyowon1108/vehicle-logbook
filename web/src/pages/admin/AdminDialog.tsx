// 관리자 창(목업 a7·a8): 화면 위쪽 96px에 뜨는 고정 폭 창. 열면 창으로 포커스, Esc·바깥 누름으로 닫고, 닫으면 원래 자리로 포커스를 돌린다.
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import './ws-dialogs.css';

export function AdminDialog({
  title,
  width,
  onClose,
  children,
}: {
  title: string;
  width: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus();
    };
  }, []);

  return (
    <div
      className="wsd-dim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        className="wsd"
        style={{ width }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="wsd-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="wsd-x" aria-label="닫기" onClick={onClose}>
            <X size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
