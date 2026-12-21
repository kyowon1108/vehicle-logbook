// 관리자 화면들이 함께 쓰는 부품. 표기 문자열은 모두 src/format.ts(13-display-rules.md)에서 꺼낸다.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown as LucideChevronDown } from 'lucide-react';
import { tripStatus } from '../../api/client';
import type { Level, Trip } from '../../api/types';
import { Badge, LevelBadge } from '../../components/ui';
import {
  EMPTY_CELL,
  fmtListDateTime,
  fmtNumCell,
  fmtPeriod,
  fmtPersonParts,
  fmtRouteDisplay,
  fmtShortDateTime,
  fmtShortMd,
  fmtVehicleParts,
  fmtYmd,
} from '../../format';
import { MSG } from '../../messages';
import { CloseIcon } from './AdminLayout';

const L = MSG.V2A_LIST;
const R = MSG.V2A_REVIEW;

const p2 = (n: number) => String(n).padStart(2, '0');

/** DSP-121: 목록 일시 "12.18(금) 13:00" */
export const koListDateTime = (iso: string | null | undefined) => fmtListDateTime(iso);

/** 며칠짜리·구간 목록 일시 */
export function koListPeriod(startedAt: string, endedAt: string | null): { head: string; tail: string | null } {
  const head = fmtListDateTime(startedAt);
  if (head === EMPTY_CELL || !endedAt) return { head, tail: null };
  const sYmd = fmtYmd(startedAt);
  const eYmd = fmtYmd(endedAt);
  if (eYmd === EMPTY_CELL || sYmd === eYmd) return { head, tail: null };
  return { head, tail: `~ ${fmtListDateTime(endedAt)}` };
}

/** DSP-124 짧은 월.일: "12.18" */
export const koShortMd = fmtShortMd;

/** 짧은 월.일 시각: "12.18 09:15" */
export const koShortDateTime = fmtShortDateTime;

/** YYYY-MM-DD(KST) */
export const koYmd = fmtYmd;

/** DSP-142: 표 숫자 칸 */
export const numCell = fmtNumCell;

/** 장부 표 일시(같은 날 "12.18(금) 08:30~10:30", 다른 날 "12.19(토) 08:30 ~ 12.20(일) 09:00") */
export function koLedgerWhen(startedAt: string, endedAt: string | null): string {
  return fmtPeriod(startedAt, endedAt, { withDate: true, openLabel: '' });
}

/** DSP-143: 관리자 숫자 입력칸 자동 쉼표("67620" → "67,620") */
export function formatCommaInput(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('ko-KR');
}

/** YYYY-MM 월 이동 */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${p2(dt.getUTCMonth() + 1)}`;
}

/** YYYY-MM-DD 날짜 이동 */
export function shiftDate(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return `${dt.getUTCFullYear()}-${p2(dt.getUTCMonth() + 1)}-${p2(dt.getUTCDate())}`;
}

/** YYYY-MM 전체 기간(1일 ~ 말일) */
export function monthFullRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${p2(m)}-01`, to: `${y}-${p2(m)}-${p2(last)}` };
}

/** YYYY-MM-DD(KST)로 이번 달 1일~말일, 지난달 1일~말일 */
export function monthRange(which: 'this' | 'last', today: string): { from: string; to: string } {
  const curMonth = today.slice(0, 7);
  return monthFullRange(which === 'this' ? curMonth : shiftMonth(curMonth, -1));
}

// ───────────────────────── DSP-101 · DSP-111 · DSP-151~154 표시 부품 ─────────────────────────

/** DSP-101, DSP-105: 이름(강조) + 팀(보조), 사이 공백 하나. 없으면 "-" */
export function PersonSpan({
  name,
  department,
  empty = EMPTY_CELL,
}: {
  name?: string | null;
  department?: string | null;
  empty?: string;
}) {
  const p = fmtPersonParts(name, department);
  if (!p) return <span className="cell-sub">{empty}</span>;
  return (
    <span className="dsp-person">
      <strong className="dsp-person-name">{p.name}</strong>
      {p.team && <span className="dsp-person-team"> {p.team}</span>}
    </span>
  );
}

/** DSP-111, DSP-114: 차종(강조) + 번호(보조·고정폭, 말줄임 금지), 가운뎃점 없음 */
export function VehicleSpan({
  model,
  plateNo,
  kind,
  showPersonalSuffix = false,
}: {
  model?: string | null;
  plateNo?: string | null;
  kind?: 'corporate' | 'personal' | null;
  showPersonalSuffix?: boolean;
}) {
  const v = fmtVehicleParts(model, plateNo, kind, showPersonalSuffix);
  if (!v) return <span className="cell-sub">{EMPTY_CELL}</span>;
  return (
    <span className="dsp-vehicle">
      {v.model && <strong className="dsp-vehicle-model">{v.model}</strong>}
      {v.plate && <span className="dsp-vehicle-plate tnum">{v.model ? ` ${v.plate}` : v.plate}</span>}
      {v.personal && <span className="dsp-vehicle-kind"> 개인</span>}
    </span>
  );
}

/** DSP-151 ~ DSP-154: 경로 표기(빈 도착지는 경고색 "도착지 없음", 출퇴근 보조 표기 선택) */
export function RouteSpan({
  origin,
  destination,
  stops,
  isOpen = false,
  fullStops = false,
  showCommute = false,
  usage,
}: {
  origin?: string | null;
  destination?: string | null;
  stops?: ReadonlyArray<string> | null;
  isOpen?: boolean;
  fullStops?: boolean;
  showCommute?: boolean;
  usage?: 'general' | 'commute';
}) {
  const r = fmtRouteDisplay(origin, destination, stops, { isOpen, fullStops, usage });
  return (
    <span className={r.missingDest ? 'dsp-route is-missing' : 'dsp-route'}>
      {r.text}
      {showCommute && r.isCommute && !r.missingDest && (
        <span className="dsp-route-sub"> {MSG.V2A_LEDGER.commuteSuffix}</span>
      )}
    </span>
  );
}

/** DSP-005 & 3.2절: 판정 배지는 예외(불일치·확인 필요)일 때만 최대 1개. 정상·운행 중은 비움 */
export function VerdictBadge({ level }: { level: Level }) {
  if (level === 'ok') return null;
  return <LevelBadge level={level} />;
}

/** DSP-221 ~ DSP-223: 확인 칸 표기(배지 없음) */
export function ConfirmCell({
  status,
  reviewStatus,
  endOdo,
  isRoute = false,
}: {
  status: 'in_use' | 'completed' | 'cancelled';
  reviewStatus: 'unconfirmed' | 'confirmed';
  endOdo: number | null;
  isRoute?: boolean;
}) {
  if (status === 'in_use') {
    return <span className="confirm-cell is-disabled">{L.inUse}</span>;
  }
  if (!isRoute && endOdo == null) {
    return <span className="confirm-cell is-disabled">{R.confirmNoArrival}</span>;
  }
  if (reviewStatus === 'confirmed') {
    return <span className="confirm-cell is-done">{R.confirmDone}</span>;
  }
  return <span className="confirm-cell" aria-label="확인 대기" />;
}

/** 이유 문장은 담당자가 할 일로 끝낸다 */
export function adminReasonText(code: string, reason: string): string {
  let s = reason.trim();
  if (!s) return s;
  if (code === 'ODO_GAP') {
    const m = s.match(/사이(?:에)?\s*([\d,]+km)/);
    const holder = s.match(/그 시간 예약자:\s*([^.]+)/);
    if (m) {
      return holder
        ? `기록 없는 구간 ${m[1]} · 예약자 ${holder[1]} 기록 확인`
        : `기록 없는 구간 ${m[1]} · 직전·이번 출발값 대조 필요`;
    }
  }
  s = s
    .replace(/도착 계기판을 새로 찍어 주세요\.?/g, '운전자에게 도착 사진 재등록을 요청하세요.')
    .replace(/출발 계기판을 찍어 주세요\.?/g, '출발 사진 누락 사유를 확인하세요.')
    .replace(/사진과 비교해 주세요\.?/g, '계기판 사진과 숫자를 대조하세요.')
    .replace(/사진을 확인해 주세요\.?/g, '촬영 시각과 운행 일시를 대조하세요.')
    .replace(/숫자를 다시 확인해 주세요\.?/g, '사진과 누적거리를 대조하세요.')
    .replace(/숫자를 확인해 주세요\.?/g, '사진과 누적거리를 대조하세요.')
    .replace(/누적거리를 확인해 주세요\.?/g, '사진과 누적거리를 대조하세요.')
    .replace(/출발·도착 누적 주행거리를 확인해 주세요\.?/g, '출발·도착 누적거리를 대조하세요.')
    .replace(/두 운행의 누적 주행거리를 확인해 주세요\.?/g, '앞뒤 운행 누적거리를 대조하세요.')
    .replace(/두 운행의 일시를 확인해 주세요\.?/g, '앞뒤 운행 일시를 대조하세요.')
    .replace(/일시와 누적거리를 확인해 주세요\.?/g, '운행 일시와 누적거리를 대조하세요.')
    .replace(/운행 일시를 확인해 주세요\.?/g, '운행 일시를 대조하세요.')
    .replace(/일시를 확인해 주세요\.?/g, '겹치는 운행 일시를 확인하세요.')
    .replace(/경유지가 있었다면 적어 주세요\.?/g, '경유지 누락 여부를 확인하세요.')
    .replace(/운행하지 않았다면 운행을 취소해 주세요\.?/g, '실제 운행 여부를 확인하세요.')
    .replace(/사진을 보고 값을 넣어 주세요\.?/g, '사진을 보고 값을 입력하거나 기록을 요청하세요.')
    .replace(/사용자에게 도착 기록이나 취소를 요청해 주세요\.?/g, '도착 기록 요청 필요.')
    .replace(/사용자에게 정리를 요청해 주세요\.?/g, '도착지 입력 요청 필요.')
    .replace(/편도 거리를 확인해 주세요\.?/g, '구간 편도 거리를 대조하세요.');
  if (code === 'AI_EDITED' && /수정했습니다\.?$/.test(s)) {
    s = `${s.replace(/\.$/, '')} · 사진과 대조하세요.`;
  } else if (code === 'ODO_BACKWARD' && /작습니다\.?$/.test(s)) {
    s = `${s.replace(/\.$/, '')} · 직전 도착값과 대조하세요.`;
  } else if (code === 'USUAL_FAR' && /km입니다\.?$/.test(s)) {
    s = `${s.replace(/\.$/, '')} · 경유지·누적거리를 확인하세요.`;
  }
  return s;
}

/** 3초 뒤 사라지는 토스트 글자 */
export function useToast(): [string | null, (msg: string) => void] {
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(id);
  }, [toast]);
  const show = useCallback((msg: string) => setToast(msg), []);
  return [toast, show];
}

/** 행당 배지는 최대 1개(불일치 · 확인 필요 · 취소) */
export function StateBadges({ trip }: { trip: Trip; showOk?: boolean }) {
  const status = tripStatus(trip);
  if (status === 'cancelled') return <Badge tone="neutral">{L.cancelled}</Badge>;
  if (trip.level !== 'ok') return <LevelBadge level={trip.level} />;
  return null;
}

export function PrimaryBadge({ trip }: { trip: Trip }) {
  const status = tripStatus(trip);
  if (status === 'cancelled') return <Badge tone="neutral">{L.cancelled}</Badge>;
  if (trip.level !== 'ok') return <LevelBadge level={trip.level} />;
  if (status === 'in_use') return <span className="text-info-word">{L.inUse}</span>;
  return null;
}

export function ReviewBadge({ trip }: { trip: Pick<Trip, 'reviewStatus'> }) {
  if (trip.reviewStatus !== 'confirmed') return null;
  return <span className="confirm-cell is-done">{R.confirmDone}</span>;
}

export function organizeText(t: Trip): string | null {
  if (tripStatus(t) !== 'completed') return null;
  if (t.needsSupplement) return MSG.V2M_06;
  if (t.organizeStatus === 'pending' && !t.checks.some((c) => c.code === 'ORGANIZE_OVERDUE')) return MSG.V2M_04;
  return null;
}

export function pathText(origin: string | null | undefined, dest: string, isOpen = false): string {
  return fmtRouteDisplay(origin, dest, null, { isOpen }).text;
}

/** 구간 거리 운행 한 줄: "구간 거리 · 편도 93km 왕복" */
export function routeText(t: Trip): string | null {
  if (!t.route || t.startOdoSource !== 'route') return null;
  return MSG.V2S_14(t.route.oneWayKm, t.route.roundTrip);
}

/** 숫자 칸 글자 → 숫자. 비면 null, 숫자가 아니면 NaN */
export function parseNumberInput(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim();
  if (cleaned === '') return null;
  if (!/^\d+$/.test(cleaned)) return Number.NaN;
  return Number(cleaned);
}

/** 정렬 순서: 확인 대기(불일치 → 확인 필요) 먼저, 운행 중, 일반/확인 완료, 취소 맨 뒤 */
export function tripRank(t: Trip): number {
  const status = tripStatus(t);
  if (status === 'cancelled') return 4;
  if (t.reviewStatus !== 'confirmed' && t.level === 'mismatch') return 0;
  if (t.reviewStatus !== 'confirmed' && t.level === 'check') return 1;
  if (status === 'in_use') return 2;
  return 3;
}

export function WideDialog({
  title,
  subtitle,
  className,
  onClose,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  className: string;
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
      className="backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={ref} className={`modal ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="modal-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p className="field-hint">{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" aria-label={MSG.V2A_UI.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** 아래 화살표(lucide-react) */
export function ChevronSmall() {
  return <LucideChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />;
}

/** 실무형 빈 화면(business-site-branding.md): 그림 없이 제목 한 줄 + 할 일 한 줄 + 버튼 하나 */
export function AdminEmpty({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string | null;
  action?: ReactNode;
}) {
  return (
    <div className="admin-empty">
      <p className="admin-empty-title">{title}</p>
      {hint && <p className="admin-empty-hint">{hint}</p>}
      {action && <div className="admin-empty-action">{action}</div>}
    </div>
  );
}
