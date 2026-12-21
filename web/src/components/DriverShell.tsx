import { Calendar, FileText, House } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { lastEmployee, loadDraft } from '../api/draft';
import { MSG } from '../messages';
import './EmployeeShell.css';

/**
 * 운전자 화면 틀(ui-conventions 10장). 640px 미만은 휴대폰 한 열 + 아래 탭, 640~1023px은 상단 메뉴.
 * 1024px 이상은 사원용 PC(목업 work-site-m w1~w3): 왼쪽 메뉴(홈 · 예약 · 내 기록, 브랜드 아래 "직원") + 오른쪽 내용.
 */
const NAV = [
  { to: '/', label: '홈', tab: '홈', match: (p: string) => p === '/' || p.startsWith('/driver') },
  { to: '/reserve', label: '예약', tab: '예약', match: (p: string) => p.startsWith('/reserve') },
  { to: '/my', label: '내 기록', tab: '내 기록', match: (p: string) => p.startsWith('/my') },
];

/**
 * tabs: 휴대폰(640px 미만)에서 아래 탭(홈 · 예약 · 내 기록)을 보인다. 아래 고정 버튼이 있는 화면(출발·도착)에는 쓰지 않는다.
 */
export function DriverShell({ children, className = '', tabs = false }: { children: ReactNode; className?: string; tabs?: boolean }) {
  const who = loadDraft()?.employee ?? lastEmployee();
  const { pathname } = useLocation();
  return (
    <div className="drv-shell">
      <EmployeeSide who={who} pathname={pathname} />
      <header className="topbar drv-topbar">
        <div className="drv-topbar-left">
          <Link to="/" className="drv-brand">
            법인차량 운행일지
          </Link>
          <nav className="nav" aria-label="주 메뉴">
            {NAV.map((n) => {
              const active = n.match(pathname);
              return (
                <Link key={n.to} to={n.to} className={active ? 'active' : undefined} aria-current={active ? 'page' : undefined}>
                  {n.label}
                </Link>
              );
            })}
          </nav>
        </div>
        {/* 이름은 여기 한 곳(홈 머리 이름 줄은 640px 이상에서 숨김) */}
        <span className="drv-topbar-user">
          {who && (
            <span>
              {who.name} · {who.department}
            </span>
          )}
          <Link to="/login" className="drv-topbar-out">
            {MSG.WM.logout}
          </Link>
        </span>
      </header>
      <main className={`mobile drv ${tabs ? 'has-tabs ' : ''}${className}`}>{children}</main>
      {tabs && <BottomTabs />}
    </div>
  );
}

const SIDE_ICON = { 홈: House, 예약: Calendar, '내 기록': FileText } as const;

/** 사원용 PC 왼쪽 메뉴(1024px 이상에서만 보임). 관리자 왼쪽 메뉴와 같은 자리·크기 */
function EmployeeSide({ who, pathname }: { who: { name: string; department: string } | null; pathname: string }) {
  return (
    <aside className="wm-side" aria-label={MSG.WM.employee}>
      <Link to="/" className="wm-side-brand">
        <img src="/brand/mark.png" alt="" />
        <span>
          <b>{MSG.V2C_LABEL.appTitle}</b>
          <small>{MSG.WM.employee}</small>
        </span>
      </Link>
      <nav className="wm-side-nav" aria-label="주 메뉴">
        {NAV.map((n) => {
          const active = n.match(pathname);
          const Icon = SIDE_ICON[n.tab as keyof typeof SIDE_ICON];
          return (
            <Link key={n.to} to={n.to} className={active ? 'on' : undefined} aria-current={active ? 'page' : undefined}>
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              {n.tab}
            </Link>
          );
        })}
      </nav>
      <div className="wm-side-grow" />
      <div className="wm-side-me">
        {who && (
          <span>
            {who.name}
            <small>{who.department}</small>
          </span>
        )}
        <Link to="/login">{MSG.WM.logout}</Link>
      </div>
    </aside>
  );
}

/** 휴대폰 아래 탭(홈 · 예약 · 내 기록). 640px 이상에서는 숨고 상단 메뉴가 대신한다. 쓰는 화면의 main에 has-tabs를 붙인다 */
export function BottomTabs() {
  const { pathname } = useLocation();
  return (
    <nav className="tabbar drv-only-mobile" aria-label="아래 메뉴">
      {NAV.filter((n) => n.tab).map((n) => (
        <NavLink key={n.to} to={n.to} end={n.to === '/'} className={() => (n.match(pathname) ? 'active' : '')} aria-current={n.match(pathname) ? 'page' : undefined}>
          <TabIcon name={n.tab} />
          <span>{n.tab}</span>
        </NavLink>
      ))}
    </nav>
  );
}

function TabIcon({ name }: { name: string }) {
  if (name === '예약') return <Calendar size={24} strokeWidth={1.75} aria-hidden="true" />;
  if (name === '내 기록') return <FileText size={24} strokeWidth={1.75} aria-hidden="true" />;
  return <House size={24} strokeWidth={1.75} aria-hidden="true" />;
}
