import { createContext, Fragment, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import {
  CalendarClock,
  Car,
  ChartColumn,
  ChevronDown as LucideChevronDown,
  FileSpreadsheet,
  ListChecks,
  Menu,
  RotateCw,
  Search,
  Settings,
  X,
  type LucideIcon,
} from 'lucide-react';
import { clearAdmin, currentAdmin, onTripsChanged } from '../../api/client';
import { getAdminDispatch, getAdminOverview, kstDay } from '../../api/flow';
import { alertGroupOf, getMaintenanceAlerts, onMaintenanceChanged } from '../../api/ops';
import { BrandMark } from '../../components/BrandMark';
import { Sheet } from '../../components/Sheet';
import { fmtFullDateTime, fmtKmText, fmtTimeOnly, fmtYmd } from '../../format';
import { MSG } from '../../messages';
import { SettingsModal } from './SettingsModal';
import { WhoDroveModal } from './WhoDroveModal';
import './admin-shell.css';

const N = MSG.V2A_NAV;

const WhoDroveContext = createContext<(() => void) | null>(null);

/** 어느 관리자 화면에서든 [운전자 찾기] 창을 여는 도우미 */
export function useOpenWhoDrove(): () => void {
  const fn = useContext(WhoDroveContext);
  return fn ?? (() => {});
}

/** 관리자로 들어가는 로그인 화면 주소(?mock 유지) */
function adminLoginPath() {
  const mock = new URLSearchParams(window.location.search).get('mock');
  return `/login?as=admin${mock ? `&mock=${encodeURIComponent(mock)}` : ''}`;
}

/** 17-final-scope §2.1 메뉴 5개: 배차 현황 · 운행 기록 · 엑셀 받기 · 차량·정비 · 통계 */
const NAV_ITEMS: {
  to: string;
  label: string;
  short: string;
  Icon: LucideIcon;
  badge?: 'dispatch' | 'trips' | 'vehicles';
  match: (p: string) => boolean;
}[] = [
  { to: '/admin', label: N.dispatch, short: '배차', Icon: CalendarClock, badge: 'dispatch', match: (p) => p === '/admin' },
  { to: '/admin/trips', label: N.trips, short: '기록', Icon: ListChecks, badge: 'trips', match: (p) => p.startsWith('/admin/trips') },
  { to: '/admin/export', label: N.export, short: '엑셀', Icon: FileSpreadsheet, match: (p) => p.startsWith('/admin/export') },
  {
    to: '/admin/vehicles',
    label: N.vehicles,
    short: '차량',
    Icon: Car,
    badge: 'vehicles',
    match: (p) => p.startsWith('/admin/vehicles') || p.startsWith('/admin/maintenance'),
  },
  { to: '/admin/stats', label: N.stats, short: '통계', Icon: ChartColumn, match: (p) => p.startsWith('/admin/stats') },
];

/** 배차 현황 옆 숫자 = 오늘 지연 대수 */
function useDispatchBadge(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      getAdminDispatch()
        .then((res) => alive && setCount(res.summary.late ?? 0))
        .catch(() => alive && setCount(0));
    load();
    const off = onTripsChanged(load);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return count;
}

/** 차량·정비 옆 숫자 = 법정(검사·보험) 지남·임박 */
function useLegalBadge(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      getMaintenanceAlerts()
        .then((list) => {
          if (!alive) return;
          setCount(list.filter((a) => alertGroupOf(a) === 'legal' && (a.level === 'mismatch' || a.level === 'check')).length);
        })
        .catch(() => alive && setCount(0));
    load();
    const off = onMaintenanceChanged(load);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return count;
}

/** 운행 기록 옆 숫자 = 이번 달 법인 확인 대기 */
function useWaitingBadge(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const month = kstDay(Date.now()).slice(0, 7);
    const load = () =>
      getAdminOverview(month, 'corporate')
        .then((ov) => alive && setCount(ov.review.waiting))
        .catch(() => alive && setCount(0));
    load();
    const off = onTripsChanged(load);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return count;
}

type Badges = Record<'dispatch' | 'trips' | 'vehicles', number>;

const BADGE_SR: Record<keyof Badges, string> = { dispatch: '반납 지연', trips: '확인 대기', vehicles: '법정 만료·임박' };

function SideNav({
  pathname,
  badges,
  onOpenWhoDrove,
  onOpenSettings,
  onNavigate,
}: {
  pathname: string;
  badges: Badges;
  onOpenWhoDrove: () => void;
  onOpenSettings: () => void;
  onNavigate?: () => void;
}) {
  const admin = currentAdmin();
  return (
    <>
      <nav className="side-nav" aria-label={N.mainMenu}>
        {NAV_ITEMS.map((item) => {
          const active = item.match(pathname);
          const n = item.badge ? badges[item.badge] : 0;
          const Icon = item.Icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className={`side-link${active ? ' active' : ''}`}
              aria-current={active ? 'page' : undefined}
              title={item.label}
              onClick={onNavigate}
            >
              <Icon size={18} strokeWidth={1.75} className="side-icon" aria-hidden="true" />
              <span className="side-label">{item.label}</span>
              <span className="side-short" aria-hidden="true">
                {item.short}
              </span>
              {n > 0 && item.badge && (
                <>
                  <span className="side-count" aria-hidden="true">
                    {n}
                  </span>
                  <span className="sr-only">{`, ${BADGE_SR[item.badge]} ${n}건`}</span>
                </>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="side-util" aria-label={N.utilityMenu}>
        <button
          type="button"
          className="side-link side-btn"
          title={N.whoDrove}
          onClick={() => {
            onNavigate?.();
            onOpenWhoDrove();
          }}
        >
          <Search size={18} strokeWidth={1.75} className="side-icon" aria-hidden="true" />
          <span className="side-label">{N.whoDrove}</span>
          <span className="side-short" aria-hidden="true">
            조회
          </span>
        </button>
        <button
          type="button"
          className="side-link side-btn"
          title={N.settings}
          onClick={() => {
            onNavigate?.();
            onOpenSettings();
          }}
        >
          <Settings size={18} strokeWidth={1.75} className="side-icon" aria-hidden="true" />
          <span className="side-label">{N.settings}</span>
          <span className="side-short" aria-hidden="true">
            설정
          </span>
        </button>
      </div>

      <div className="side-foot">
        <span className="side-user">
          <span className="side-user-name">{admin?.name || N.adminFallback}</span>
          {admin?.department && <span className="side-user-team">{admin.department}</span>}
        </span>
        <Link
          to={adminLoginPath()}
          className="side-out"
          onClick={() => {
            clearAdmin();
            onNavigate?.();
          }}
        >
          {MSG.WS_SHELL.logout}
        </Link>
      </div>
    </>
  );
}

export function AdminLayout({ children, toast, fill = true }: { children: ReactNode; toast?: string | null; fill?: boolean }) {
  const { pathname, search } = useLocation();
  const dispatchN = useDispatchBadge();
  const waitingN = useWaitingBadge();
  const legalN = useLegalBadge();
  const badges: Badges = { dispatch: dispatchN, trips: waitingN, vehicles: legalN };
  const [menuOpen, setMenuOpen] = useState(false);
  const [whoOpen, setWhoOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(() => new URLSearchParams(search).get('settings') === '1');
  const [layoutToast, setLayoutToast] = useState<string | null>(null);
  const admin = currentAdmin();

  useEffect(() => {
    if (!layoutToast) return;
    const t = window.setTimeout(() => setLayoutToast(null), 2400);
    return () => window.clearTimeout(t);
  }, [layoutToast]);

  const openWhoDrove = () => setWhoOpen(true);

  // 로그인 화면에서 관리자로 들어온 사람이 없으면 돌려보낸다
  if (!admin) return <Navigate to={adminLoginPath()} replace />;

  const shownToast = toast || layoutToast;

  return (
    <WhoDroveContext.Provider value={openWhoDrove}>
      <div className="admin-shell ws-shell">
        <aside className="admin-side" aria-label="관리자">
          <Link to="/admin" className="side-brand" title={MSG.V2A_BRAND}>
            <BrandMark role="admin" />
          </Link>
          <SideNav pathname={pathname} badges={badges} onOpenWhoDrove={openWhoDrove} onOpenSettings={() => setSettingsOpen(true)} />
        </aside>
        <header className="admin-topbar">
          <button
            type="button"
            className="icon-btn"
            aria-label="메뉴 열기"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <Menu size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <Link to="/admin" className="brand-name">
            <BrandMark role="admin" compact />
          </Link>
          <span />
        </header>
        <main className={`page admin-main${fill ? ' admin-fill' : ''}`}>{children}</main>
        {menuOpen && (
          <Sheet title={N.mainMenu} onClose={() => setMenuOpen(false)}>
            <div className="admin-sheet-nav">
              <SideNav
                pathname={pathname}
                badges={badges}
                onOpenWhoDrove={openWhoDrove}
                onOpenSettings={() => setSettingsOpen(true)}
                onNavigate={() => setMenuOpen(false)}
              />
            </div>
          </Sheet>
        )}
        {whoOpen && <WhoDroveModal vehicles={[]} onClose={() => setWhoOpen(false)} />}
        {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} onSaved={(m) => setLayoutToast(m)} />}
        {shownToast && (
          <div className="toast toast-web" role="status" aria-live="polite">
            {shownToast}
          </div>
        )}
      </div>
    </WhoDroveContext.Provider>
  );
}

/** 셀렉트 화살표 아이콘 (lucide-react) */
export function ChevronDown() {
  return <LucideChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />;
}

/** 닫기 X 아이콘 (lucide-react) */
export function CloseIcon() {
  return <X size={20} strokeWidth={1.75} aria-hidden="true" />;
}

/** 회전 아이콘 (lucide-react) */
export function RotateIcon() {
  return <RotateCw size={16} strokeWidth={1.75} aria-hidden="true" />;
}

/** 접근성 모달: 열릴 때 포커스 진입, Esc 닫기, 닫힐 때 원래 요소로 포커스 복원 */
export function Modal({
  title,
  subtitle,
  onClose,
  size,
  showCloseIcon = false,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  size?: 'wide' | 'photo' | 'who';
  showCloseIcon?: boolean;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = `modal-${title.replace(/\s+/g, '-')}`;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus();
    };
  }, []);

  const cls =
    size === 'who'
      ? 'modal modal-who'
      : size === 'wide'
        ? 'modal modal-wide'
        : size === 'photo'
          ? 'modal modal-photo'
          : 'modal';

  return (
    <div
      className="backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={cls}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="modal-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p className="field-hint">{subtitle}</p>}
          </div>
          {showCloseIcon && (
            <button type="button" className="icon-btn" aria-label="닫기" onClick={onClose}>
              <CloseIcon />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

/** 오른쪽 슬라이드 상세 패널(드로어) */
export function AdminDrawer({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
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
      className="admin-drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={ref}
        className="admin-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
      >
        {children}
      </aside>
    </div>
  );
}

/** 상세용 한국식 일시 표기(DSP-123): 2026-12-19 09:10 */
export const fullDateTime = fmtFullDateTime;

/** 시각만 표기(DSP-122): 11:00 */
export const timeOnly = fmtTimeOnly;

/** ISO 문자열에서 YYYY-MM-DD 추출(DSP-124) */
export function isoDateOnly(iso: string) {
  const ymd = fmtYmd(iso);
  return ymd === '-' ? '' : ymd;
}

/** 음수 주행거리 기호(−)와 함께 표기(DSP-141). 빈 값은 "-" */
export const signedKm = fmtKmText;

/** 판정 이유 문장 본문은 400으로 두고 핵심 숫자 1곳만 600(고정폭)으로 강조한다 */
export function renderHighlightedReason(code: string, reason: string): ReactNode {
  const matches = Array.from(reason.matchAll(/\d[\d,]*km|(?:\d{1,2}\/\d{1,2} )?\d{2}:\d{2}/g));
  if (matches.length === 0) return reason;
  const pickLast = code === 'ODO_GAP' || code === 'AI_EDITED';
  const target = pickLast ? matches[matches.length - 1] : matches[0];
  if (target.index == null) return reason;
  const before = reason.slice(0, target.index);
  const value = target[0];
  const after = reason.slice(target.index + value.length);
  return (
    <Fragment>
      {before}
      <strong className="num-em tnum">{value}</strong>
      {after}
    </Fragment>
  );
}
