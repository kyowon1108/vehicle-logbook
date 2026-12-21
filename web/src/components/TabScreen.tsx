// 탭 화면(홈 · 예약 · 내 기록) 공통 뼈대. 규격은 docs/ui-conventions.md 10.5.
// 다른 것은 내용뿐이고, 상단 바 · 머리 블록 · 묶음(제목 줄 + 패널 하나)의 자리와 크기는 세 화면이 같다.
import type { ReactNode } from 'react';
import { DriverShell } from './DriverShell';

/**
 * 탭 화면 틀: 운전자 화면 틀(상단 메뉴 640px 이상) + 휴대폰 아래 탭 + 상단 바.
 * title은 휴대폰 상단 바 가운데 제목, action은 오른쪽 끝 보조 동작 하나(아이콘+짧은 글자).
 */
export function TabScreen({ title, action, className = '', children }: { title: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <DriverShell className={`tab-screen ${className}`.trim()} tabs>
      <TabTopBar title={title} action={action} />
      {children}
    </DriverShell>
  );
}

/**
 * 상단 바 56px + 안전 영역. 휴대폰: 가운데 제목 16/24 600, 뒤로 버튼 없음, 오른쪽 보조 동작 하나.
 * 640px 이상: 상단 메뉴가 화면 이름을 보여 주므로 제목은 숨기고 보조 동작만 오른쪽에 둔다.
 */
export function TabTopBar({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <header className="tab-topbar">
      <h1 className="tab-topbar-title">{title}</h1>
      {action && <div className="tab-topbar-action">{action}</div>}
    </header>
  );
}

/**
 * 머리 블록: 그 화면의 가장 중요한 한 가지(가운데 정렬).
 * label 14/20 흐림 → value 24/32 600(핵심 숫자·문장) → sub 14/20. children은 그 아래(마스코트·버튼 등).
 */
export function HeadBlock({
  label,
  value,
  sub,
  badge,
  media,
  className = '',
  children,
}: {
  label?: ReactNode;
  value?: ReactNode;
  /** 값 바로 아래 상태 한 줄(남은 시간 등, 6.1) */
  badge?: ReactNode;
  sub?: ReactNode;
  /** 맨 위 그림(마스코트 9.2) */
  media?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={`tab-head ${className}`.trim()}>
      {media}
      {label != null && <p className="tab-head-label">{label}</p>}
      {value != null && <p className="tab-head-value">{value}</p>}
      {badge != null && <p className="tab-head-badge">{badge}</p>}
      {/* 보조 줄은 비어도 자리를 지켜, 탭·필터를 바꿀 때 아래 내용이 위아래로 움직이지 않게 한다(10.5) */}
      {(value != null || sub != null) && <p className="tab-head-sub" aria-hidden={sub == null || undefined}>{sub ?? '\u00a0'}</p>}
      {children}
    </section>
  );
}

/**
 * 묶음: 제목 줄(18/26 600 왼쪽 + 오른쪽 링크·개수) 위에 패널 하나. 목록은 패널 안 8.1 행(ListPanel className="lpanel-flush").
 * panel=false면 제목 줄만(필터 줄처럼 패널이 필요 없을 때). toolbar는 제목 줄 아래 한 줄(필터).
 */
export function Section({
  title,
  aside,
  toolbar,
  panel = true,
  className = '',
  label,
  children,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  toolbar?: ReactNode;
  panel?: boolean;
  className?: string;
  /** 제목이 없을 때 스크린리더 이름 */
  label?: string;
  children?: ReactNode;
}) {
  return (
    <section className={`tab-section ${className}`.trim()} aria-label={title ? undefined : label}>
      {(title != null || aside != null) && (
        <div className="tab-section-head">
          {title != null && <h2 className="tab-section-title">{title}</h2>}
          {aside != null && <div className="tab-section-aside">{aside}</div>}
        </div>
      )}
      {toolbar != null && <div className="tab-toolbar">{toolbar}</div>}
      {children != null && (panel ? <div className="panel tab-panel">{children}</div> : children)}
    </section>
  );
}

/** 패널 안 빈 상태: 마스코트(88) + 한 줄 + 보조 버튼 하나 */
export function PanelEmpty({ media, text, action }: { media?: ReactNode; text: ReactNode; action?: ReactNode }) {
  return (
    <div className="tab-empty">
      {media}
      <p>{text}</p>
      {action}
    </div>
  );
}
