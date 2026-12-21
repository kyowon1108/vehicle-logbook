// 목록 행 공용 부품. 규격은 docs/ui-conventions.md 8.1(차량 그림 · 차종·번호 · 내용 · 오른쪽 값).
import type { ReactNode } from 'react';

export type RowTone = 'mismatch' | 'check' | 'info' | 'ok' | undefined;

interface ListRowProps {
  /** 왼쪽 그림(차량 그림 img 또는 20px 아이콘). 묶음 안 항목 행은 비워 두고 indent를 켠다. */
  media?: ReactNode;
  /** 첫 줄 굵은 글자(차종 또는 할 일) */
  title: ReactNode;
  /** 첫 줄 뒤 회색 글자(차량 번호). 고정폭 숫자 */
  sub?: ReactNode;
  /** 둘째 줄 내용 */
  body?: ReactNode;
  /** 셋째 줄 보조 정보 */
  meta?: ReactNode;
  /** 오른쪽 가장 중요한 값 하나 */
  value?: ReactNode;
  /** 값 글자 색(판정 단계) */
  tone?: RowTone;
  /** 오른쪽 아래 배지 또는 버튼 하나 */
  trailing?: ReactNode;
  /** 묶음 안 항목: 그림 칸만큼 들여 씀 */
  indent?: boolean;
  /** 누르면 상세로 가는 행: 오른쪽 화살표 */
  onClick?: () => void;
  selected?: boolean;
  /** 고를 수 없는 행(정비 중인 차 등). 흐리게 + 이유는 meta에 */
  disabled?: boolean;
  className?: string;
}

export function ListRow({ media, title, sub, body, meta, value, tone, trailing, indent, onClick, selected, disabled, className }: ListRowProps) {
  const cls = ['lrow', indent ? 'lrow-indent' : '', onClick ? 'lrow-link' : '', selected ? 'is-selected' : '', className ?? ''].filter(Boolean).join(' ');
  const inner = (
    <>
      {!indent && <div className="lrow-media">{media}</div>}
      <div className="lrow-main">
        <div className="lrow-title">
          <span className="lrow-name">{title}</span>
          {sub != null && <span className="lrow-sub">{sub}</span>}
        </div>
        {body != null && <div className="lrow-body">{body}</div>}
        {meta != null && <div className="lrow-meta">{meta}</div>}
      </div>
      {(value != null || trailing != null) && (
        <div className="lrow-end">
          {value != null && <div className={`lrow-value${tone ? ` tone-${tone}` : ''}`}>{value}</div>}
          {trailing != null && <div className="lrow-trailing">{trailing}</div>}
        </div>
      )}
      {/* 화살표는 상세로 가는 행에만. 고르는 행(selected를 넘김)은 화살표 없이 고른 표시만 */}
      {onClick && selected === undefined && <span className="lrow-chevron" aria-hidden="true">›</span>}
    </>
  );
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-pressed={selected === undefined ? undefined : selected}>{inner}</button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

/** 같은 차의 항목 여러 개를 묶는 머리 행 + 항목들 */
export function ListGroup({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <div className="lgroup">
      {header}
      {children}
    </div>
  );
}

/** 행 묶음 패널(행마다 카드로 감싸지 않음) */
export function ListPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`lpanel${className ? ` ${className}` : ''}`}>{children}</div>;
}

/**
 * 같은 차의 항목을 묶는다(8.1 "같은 차의 항목이 여러 개일 때"). 처음 나온 순서를 지킨다.
 * 항목이 하나뿐인 차도 묶음 하나로 돌려주니, 화면에서 items.length === 1이면 한 행으로 쓴다.
 */
export function groupByKey<T>(list: T[], key: (item: T) => string): { key: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    const arr = map.get(k);
    if (arr) arr.push(item);
    else map.set(k, [item]);
  }
  return [...map.entries()].map(([k, items]) => ({ key: k, items }));
}
