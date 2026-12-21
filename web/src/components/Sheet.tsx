import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/**
 * 휴대폰 아래 시트(ui-conventions 10.2): 위쪽 모서리 18, 손잡이 막대, 덮개를 누르거나 Esc로 닫힘.
 * full이면 화면 높이 가득(사용자·프로젝트 고르기처럼 검색 + 긴 결과).
 * 열리면 포커스가 안으로 들어가고, 닫히면 연 요소로 돌아간다(11장).
 */
export function Sheet({ title, onClose, full = false, children }: { title: string; onClose: () => void; full?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    // 뒤 화면은 스크롤하지 않는다(화면 하나에 스크롤 하나)
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`sheet${full ? ' sheet-full' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-head">
          <h2 className="t-section">{title}</h2>
          <button type="button" className="icon-btn" aria-label="닫기" onClick={onClose}>
            <X size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}
