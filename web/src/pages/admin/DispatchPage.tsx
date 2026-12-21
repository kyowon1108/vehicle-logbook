// 배차 현황 (/admin) — 목업 mockups/work-site/a1-dispatch.html · a1b-dispatch-panel.html · a1c-reservations.html
// 시간표: 차량 줄 × 07~22시(30분 칸), 막대는 칸을 꽉 채우고 이름만 가운데. 위 오른쪽 범례 겸 건수(누르면 그 상태만).
// 차량 칸 ▲▼로 순서 바꾸기(이 브라우저에 저장). "지금" 칸은 할 일이 있는 차만. 막대를 누르면 오른쪽 패널.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, GripVertical, X } from 'lucide-react';
import { forceCancelReservation, getAdminTrip, listVehicles, onTripsChanged } from '../../api/client';
import { createRecordRequests, getAdminDispatch, kstDay, requestReservationCheck } from '../../api/flow';
import type { AdminDispatch, DispatchBar, DispatchVehicleRow, Trip, Vehicle } from '../../api/types';
import { isValidYmd } from '../../components/DateInput';
import { fmtGridDate, fmtGridPeriod, type StatusTone } from '../../components/admin';
import { kstPartsOf, ms } from '../../format';
import { MSG } from '../../messages';
import { AdminLayout } from './AdminLayout';
import { NewReservationModal, type NewRsvSeed } from './NewReservationModal';
import { AdminDialog } from './AdminDialog';
import { CancelReservationDialog, ReservationTable } from './ReservationsPage';
import { shiftDate, useToast } from './parts';
import './dispatch.css';

const D = MSG.WS_DISPATCH;

const H0 = 7;
const H1 = 22;
const W0 = H0 * 60;
const W1 = H1 * 60;
const SPAN = W1 - W0;
const HOURS = Array.from({ length: H1 - H0 }, (_, i) => H0 + i);
const ORDER_KEY = 'ws.dispatch.order';

const p2 = (n: number) => String(n).padStart(2, '0');

const TONES: StatusTone[] = ['late', 'nogo', 'run', 'plan', 'ret', 'fix'];

function toneOfBar(b: DispatchBar): StatusTone {
  switch (b.state) {
    case 'late':
      return 'late';
    case 'not_started':
      return 'nogo';
    case 'in_use':
      return 'run';
    case 'scheduled':
      return 'plan';
    default:
      return 'ret';
  }
}

/** 운행 불가 사유: 정비 중 / 법정 검사·보험 만료 */
function blockOf(row: DispatchVehicleRow): string | null {
  if (row.maintenance) return D.maintenance;
  if (row.legalAlert && row.legalAlert.level === 'overdue') return D.inspectionExpired(row.legalAlert.label);
  return null;
}

/** 막대 끝: 끝난 운행은 끝, 지연은 지금, 나머지는 예정 끝 */
function barEndMs(b: DispatchBar, nowMs: number): number {
  if (b.state === 'late') return nowMs;
  if (b.state === 'in_use') {
    const plan = ms(b.plannedEndAt);
    return Number.isNaN(plan) || plan < nowMs ? nowMs : plan;
  }
  const end = ms(b.endAt ?? b.plannedEndAt);
  return Number.isNaN(end) ? ms(b.startAt) + 30 * 60_000 : end;
}

/** 오른쪽 패널 폭(dispatch.css .dp-panel) */
const PANEL_PX = 380;

/** 늦은 시간 "1일 19시간"·"16시간 5분"·"27분". "지금" 칸과 오른쪽 패널이 같은 함수로 같은 글자를 쓴다 */
function spanText(minutes: number): string {
  const m = Math.max(1, Math.floor(minutes));
  return D.lateSpan(Math.floor(m / 1440), Math.floor((m % 1440) / 60), m % 60);
}

/**
 * 한 줄 안 막대 자리: 지연 막대는 지금까지 늘어나 다음 예약 막대와 겹칠 수 있다.
 * 겹치는 막대가 있으면 줄을 위아래 칸(lane)으로 나눠 서로 덮지 않게 한다.
 */
function laidOut(bars: DispatchBar[], day0: number, nowMs: number) {
  const items = bars
    .map((bar) => ({
      bar,
      s0: Math.max(W0, (ms(bar.startAt) - day0) / 60_000),
      e0: Math.min(W1, (barEndMs(bar, nowMs) - day0) / 60_000),
      lane: 0,
      lanes: 1,
    }))
    .filter((x) => !(x.e0 <= W0 || x.s0 >= W1 || x.e0 <= x.s0))
    .sort((a, b) => a.s0 - b.s0);
  const laneEnd: number[] = [];
  for (const it of items) {
    let l = laneEnd.findIndex((end) => end <= it.s0);
    if (l < 0) l = laneEnd.length;
    laneEnd[l] = it.e0;
    it.lane = l;
  }
  // 겹치는 무리마다 칸 수를 정한다(겹치지 않는 막대는 줄 높이 그대로)
  let i = 0;
  while (i < items.length) {
    let end = items[i].e0;
    let j = i + 1;
    while (j < items.length && items[j].s0 < end) {
      end = Math.max(end, items[j].e0);
      j += 1;
    }
    const n = Math.max(...items.slice(i, j).map((x) => x.lane)) + 1;
    if (n > 1) {
      // 무리 안에서 칸 번호를 0부터 다시
      const used = [...new Set(items.slice(i, j).map((x) => x.lane))].sort((a, b) => a - b);
      for (const x of items.slice(i, j)) {
        x.lane = used.indexOf(x.lane);
        x.lanes = used.length;
      }
    }
    i = j;
  }
  return items;
}

function loadOrder(): string[] {
  try {
    const raw = window.localStorage.getItem(ORDER_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function sortByOrder(rows: DispatchVehicleRow[], order: string[]): DispatchVehicleRow[] {
  const pos = new Map(order.map((id, i) => [id, i]));
  return [...rows].sort((a, b) => {
    const pa = pos.get(a.vehicleId);
    const pb = pos.get(b.vehicleId);
    if (pa != null && pb != null) return pa - pb;
    if (pa != null) return -1;
    if (pb != null) return 1;
    return 0;
  });
}

interface Picked {
  row: DispatchVehicleRow;
  bar: DispatchBar;
}

/** 반납 요청·확인 요청 확인 창에 넘길 것 */
interface Ask {
  kind: 'return' | 'check';
  tripId?: string | null;
  reservationId?: string | null;
  name: string;
  car: string;
}

/** 이 막대(운행·예약)에 열린 요청 시각. 지금 칸 상태와 같은 운행·예약일 때만 */
function requestedAtOf(row: DispatchVehicleRow, bar: DispatchBar): string | null {
  const s = row.status;
  if (!s.requestedAt) return null;
  if (bar.tripId && s.tripId === bar.tripId) return s.requestedAt;
  if (!bar.tripId && bar.reservationId && s.reservationId === bar.reservationId) return s.requestedAt;
  return null;
}

export function DispatchPage() {
  const [params, setParams] = useSearchParams();
  const [toast, showToast] = useToast();
  const today = useMemo(() => kstDay(Date.now()), []);
  const tab = params.get('tab') === 'list' || params.get('view') === 'list' ? 'list' : 'timetable';
  const dateParam = params.get('date');
  const date = dateParam && isValidYmd(dateParam) ? dateParam : today;

  const [data, setData] = useState<AdminDispatch | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [failed, setFailed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [filter, setFilter] = useState<StatusTone | ''>('');
  const [order, setOrder] = useState<string[]>(loadOrder);
  const [picked, setPicked] = useState<Picked | null>(null);
  // 오른쪽 패널(380px)이 열리면 시간표 오른쪽을 그만큼 비워 "지금" 칸(반납 요청 버튼)이 가려지지 않게 한다
  const ttRef = useRef<HTMLDivElement>(null);
  const panelPadRef = useRef(0);
  const [panelPad, setPanelPad] = useState(0);
  const panelOpen = picked != null;
  useLayoutEffect(() => {
    const fit = () => {
      const el = ttRef.current;
      let pad = 0;
      if (panelOpen && el && window.innerWidth >= 640) {
        const right = el.getBoundingClientRect().right + panelPadRef.current;
        pad = Math.max(0, Math.ceil(right - (window.innerWidth - PANEL_PX - 16)));
      }
      panelPadRef.current = pad;
      setPanelPad(pad);
    };
    fit();
    if (!panelOpen) return;
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [panelOpen]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [drag, setDrag] = useState<{ id: string; to: number; y: number } | null>(null);
  const [live, setLive] = useState('');
  const gridRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const [newSeed, setNewSeed] = useState<NewRsvSeed | null>(null);
  const [listKey, setListKey] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    listVehicles()
      .then((list) => setVehicles(list.filter((v) => v.kind === 'corporate' && !v.deletedAt)))
      .catch(() => undefined);
  }, []);

  const load = useCallback(() => {
    const n = ++seq.current;
    setFailed(false);
    getAdminDispatch(date)
      .then((res) => {
        if (n !== seq.current) return;
        setData(res);
        setNowMs(Date.now());
      })
      .catch(() => n === seq.current && setFailed(true));
  }, [date]);

  useEffect(() => {
    if (tab !== 'timetable') return;
    load();
    return onTripsChanged(load);
  }, [load, tab]);

  // 다시 불러온 뒤 고른 막대를 새 값으로
  useEffect(() => {
    if (!picked || !data) return;
    const row = data.vehicles.find((r) => r.vehicleId === picked.row.vehicleId);
    const bar = row?.bars.find((b) => b.id === picked.bar.id);
    if (row && bar) setPicked({ row, bar });
    else setPicked(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    next.delete('view');
    for (const [k, v] of Object.entries(patch)) {
      if (!v || (k === 'date' && v === today) || (k === 'tab' && v === 'timetable')) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };

  const rows = useMemo(() => sortByOrder(data?.vehicles ?? [], order), [data, order]);

  const counts = useMemo(() => {
    const c: Record<StatusTone, number> = { late: 0, nogo: 0, run: 0, plan: 0, ret: 0, fix: 0, off: 0 };
    if (data) {
      c.late = data.summary.late;
      c.nogo = data.summary.notStarted;
      c.run = data.summary.inUse;
      c.plan = data.summary.scheduled;
      c.ret = data.summary.returned;
      c.fix = data.vehicles.filter((r) => blockOf(r) != null).length;
    }
    return c;
  }, [data]);

  const shown = filter
    ? rows.filter((r) => (filter === 'fix' ? blockOf(r) != null : r.bars.some((b) => toneOfBar(b) === filter)))
    : rows;

  const saveOrder = (ids: string[], movedId: string) => {
    setOrder(ids);
    try {
      window.localStorage.setItem(ORDER_KEY, JSON.stringify(ids));
    } catch {
      /* 저장 못 해도 화면 순서는 바뀐다 */
    }
    const r = rows.find((x) => x.vehicleId === movedId);
    if (r) setLive(D.moved(`${r.model} ${r.plateNo}`, ids.indexOf(movedId) + 1));
  };

  /** 키보드(손잡이에서 Alt+↑/↓): 한 칸씩 */
  const move = (vehicleId: string, delta: number) => {
    const ids = rows.map((r) => r.vehicleId);
    const i = ids.indexOf(vehicleId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    saveOrder(ids, vehicleId);
  };

  /** 끌어 놓기: 보이는 줄 기준 to번째 자리(0~n)에 넣는다. 거른 상태여도 전체 순서에서 그 자리 앞에 들어간다 */
  const dropAt = (id: string, to: number) => {
    const shownIds = shown.map((r) => r.vehicleId);
    const from = shownIds.indexOf(id);
    if (from < 0 || to === from || to === from + 1) return;
    const full = rows.map((r) => r.vehicleId).filter((x) => x !== id);
    const before = shownIds.slice(to).find((x) => x !== id);
    if (before) full.splice(full.indexOf(before), 0, id);
    else {
      const last = [...shownIds].reverse().find((x) => x !== id);
      full.splice(last ? full.indexOf(last) + 1 : full.length, 0, id);
    }
    saveOrder(full, id);
  };

  /** 끄는 동안: 포인터 높이로 놓일 자리와 선 위치를 구한다 */
  const dropSpot = (clientY: number) => {
    const els = shown.map((r) => rowRefs.current.get(r.vehicleId)).filter(Boolean) as HTMLDivElement[];
    let to = els.length;
    for (let i = 0; i < els.length; i += 1) {
      const rect = els[i].getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        to = i;
        break;
      }
    }
    const ref = els[Math.min(to, els.length - 1)];
    const y = !ref ? 0 : to < els.length ? ref.offsetTop : ref.offsetTop + ref.offsetHeight;
    return { to, y };
  };

  const onGripDown = (e: PointerEvent<HTMLButtonElement>, id: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id, ...dropSpot(e.clientY) });
  };
  const onGripMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag) return;
    const spot = dropSpot(e.clientY);
    if (spot.to !== drag.to || spot.y !== drag.y) setDrag({ ...drag, ...spot });
  };
  const onGripUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    dropAt(drag.id, drag.to);
    setDrag(null);
  };
  const onGripKey = (e: ReactKeyboardEvent<HTMLButtonElement>, id: string) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    move(id, e.key === 'ArrowUp' ? -1 : 1);
  };

  /** 반납 요청·확인 요청: 확인 창에서 [보내기]를 누르면 서버에 남긴다(직원 홈 "담당자 요청") */
  const sendAsk = async () => {
    if (!ask) return;
    try {
      if (ask.kind === 'return' && ask.tripId) await createRecordRequests({ tripIds: [ask.tripId] });
      else if (ask.kind === 'check' && ask.reservationId) await requestReservationCheck(ask.reservationId);
      else return;
      showToast(ask.kind === 'return' ? D.returnReqSent(ask.name) : D.checkReqSent(ask.name));
      setAsk(null);
      load();
    } catch {
      showToast(MSG.ERR_02);
    }
  };

  const nowParts = kstPartsOf(nowMs);
  const nowHm = nowParts?.hhmm ?? '';
  const nowMin = nowParts ? nowParts.hh * 60 + nowParts.mm : -1;
  const nowPct = date === kstDay(nowMs) && nowMin >= W0 && nowMin <= W1 ? (nowMin - W0) / SPAN : null;
  const day0 = Date.parse(`${date}T00:00:00+09:00`);

  // 시간 영역 가로 위치: 패널을 열면 "지금" 선을(다른 날이면 고른 막대를) 보이는 시간 영역 가운데로 옮긴다.
  // 처음 그릴 때도 지금 선이 가려져 있으면(좁은 화면) 가운데로. 패널이 열린 채 고른 막대만 바꾸면 그대로 둔다.
  const scrollRef = useRef<HTMLDivElement>(null);
  const centerAt = useCallback((pct: number, onlyIfHidden: boolean) => {
    const sc = scrollRef.current;
    const lane = sc?.querySelector<HTMLElement>('.tt-row:not(.tt-head) .tt-lane');
    const car = sc?.querySelector<HTMLElement>('.tt-row .tt-car');
    const nowEl = sc?.querySelector<HTMLElement>('.tt-row .tt-now');
    if (!sc || !lane || !car) return;
    const carW = car.offsetWidth;
    const nowW = nowEl && getComputedStyle(nowEl).position === 'sticky' ? nowEl.offsetWidth : 0;
    const visW = sc.clientWidth - carW - nowW;
    if (visW <= 0) return;
    const x = pct * lane.offsetWidth; // 시간 영역 안 위치
    if (onlyIfHidden && x >= sc.scrollLeft + 24 && x <= sc.scrollLeft + visW - 24) return;
    // 시 칸 경계에 맞춰 멈춘다(머리 줄 시각 글자가 반쯤 잘리지 않게)
    const hourW = lane.offsetWidth / (H1 - H0);
    const want = Math.round((x - visW / 2) / hourW) * hourW;
    sc.scrollLeft = Math.max(0, Math.min(sc.scrollWidth - sc.clientWidth, want));
  }, []);
  // 막대가 고정 칸 밑으로 거의 다 들어가 보이는 부분이 이름보다 좁으면 이름을 숨긴다(글자 조각이 남지 않게)
  const fitLabels = useCallback(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const car = sc.querySelector<HTMLElement>('.tt-row .tt-car');
    const nowEl = sc.querySelector<HTMLElement>('.tt-row .tt-now');
    const box = sc.getBoundingClientRect();
    const L = box.left + (car?.offsetWidth ?? 0);
    const R = box.right - (nowEl && getComputedStyle(nowEl).position === 'sticky' ? nowEl.offsetWidth : 0);
    sc.querySelectorAll<HTMLElement>('.bar-b').forEach((b) => {
      const lbl = b.querySelector<HTMLElement>('.bar-lbl');
      if (!lbl) return;
      const r = b.getBoundingClientRect();
      const vis = Math.min(r.right, R) - Math.max(r.left, L);
      const cut = vis < lbl.offsetWidth + 8;
      if (cut !== b.hasAttribute('data-cut')) b.toggleAttribute('data-cut', cut);
    });
  }, []);
  useLayoutEffect(() => {
    fitLabels();
  });
  useEffect(() => {
    window.addEventListener('resize', fitLabels);
    return () => window.removeEventListener('resize', fitLabels);
  }, [fitLabels]);
  const pickedPct = picked ? Math.max(0, Math.min(1, ((ms(picked.bar.startAt) - day0) / 60_000 - W0) / SPAN)) : null;
  const focusRef = useRef<number | null>(null);
  focusRef.current = nowPct ?? pickedPct;
  const pickedRef = useRef<number | null>(null);
  pickedRef.current = pickedPct;
  useLayoutEffect(() => {
    if (panelOpen && focusRef.current != null) centerAt(focusRef.current, false);
    // 지금 선에 맞췄는데 고른 막대 시작이 지금 칸 밑에 숨으면 막대 쪽으로 옮긴다(좁은 화면에서 고른 막대가 안 보이지 않게)
    if (panelOpen && pickedRef.current != null) centerAt(pickedRef.current, true);
  }, [panelOpen, panelPad, centerAt]);
  const centeredDay = useRef('');
  useLayoutEffect(() => {
    if (!data || centeredDay.current === date || nowPct == null) return;
    centeredDay.current = date;
    centerAt(nowPct, true);
  }, [data, date, nowPct, centerAt]);

  const seedAt = (vehicleId: string, startMin: number) => {
    const target = date < today ? today : date;
    const s = Math.max(W0, Math.min(W1 - 30, startMin));
    const e = Math.min(W1, s + 120);
    setNewSeed({
      vehicleId,
      date: target,
      startTime: `${p2(Math.floor(s / 60))}:${p2(s % 60)}`,
      endDate: target,
      endTime: `${p2(Math.floor(e / 60))}:${p2(e % 60)}`,
    });
  };

  const onLaneClick = (e: MouseEvent<HTMLDivElement>, row: DispatchVehicleRow) => {
    if (blockOf(row)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
    seedAt(row.vehicleId, W0 + Math.floor((ratio * SPAN) / 30) * 30);
  };

  const openNew = () => {
    // [새 예약]은 차를 비워 두고 연다(빈 칸을 눌렀을 때만 그 칸의 차·시각)
    const base = nowMin >= 0 ? Math.ceil((nowMin + 15) / 30) * 30 : 9 * 60;
    seedAt('', base);
  };

  const tabsNode = (
    <span className="ws-tabs" role="tablist" aria-label={D.title}>
      <button type="button" role="tab" aria-selected={tab === 'timetable'} onClick={() => setParam({ tab: 'timetable' })}>
        {D.tabTimetable}
      </button>
      <button type="button" role="tab" aria-selected={tab === 'list'} onClick={() => setParam({ tab: 'list' })}>
        {D.tabList}
      </button>
    </span>
  );

  return (
    <AdminLayout toast={toast} fill={tab === 'list'}>
      <div className="ws-head" style={panelPad && tab === 'timetable' ? { marginRight: panelPad } : undefined}>
        <h1>{D.title}</h1>
        <div className="ws-act">
          <button type="button" className="btn btn-primary" onClick={openNew}>
            {D.newRsv}
          </button>
        </div>
      </div>

      {tab === 'timetable' && (
        <div className="ws-bar" style={panelPad ? { marginRight: panelPad } : undefined}>
          {tabsNode}
            <span className="pp-mon">
              <button type="button" aria-label={D.prevDay} onClick={() => setParam({ date: shiftDate(date, -1) })}>
                <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <span className="dp-day" aria-live="polite">
                {fmtGridDate(date)}
              </span>
              <button type="button" aria-label={D.nextDay} onClick={() => setParam({ date: shiftDate(date, 1) })}>
                <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </span>
            <button type="button" className="btn btn-secondary ws-btn-sm" onClick={() => setParam({ date: today })}>
              {D.today}
            </button>
            <span className="ws-sp" />
            {/* 못 불러왔으면 0으로 보이지 않게 숫자 묶음을 숨긴다(아래 오류 한 줄 + 다시 시도) */}
            {data && !failed && (
            <span className="dp-sum" role="group" aria-label={D.tabTimetable}>
              {TONES.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={filter === t ? 'is-on' : undefined}
                  aria-pressed={filter === t}
                  aria-label={D.legendFilter(D.st[t], counts[t])}
                  onClick={() => setFilter((f) => (f === t ? '' : t))}
                >
                  <i className={`sw-${t}`} aria-hidden="true" />
                  {D.st[t]} <b>{counts[t]}</b>
                </button>
              ))}
            </span>
            )}
        </div>
      )}

      {tab === 'list' ? (
        <ReservationTable lead={tabsNode} refreshKey={listKey} onToast={showToast} />
      ) : failed ? (
        <div className="dp-fail" role="alert">
          <span>{D.loadFailed}</span>
          <button type="button" className="btn btn-secondary ws-btn-sm" onClick={load}>
            {D.retry}
          </button>
        </div>
      ) : data && data.vehicles.length === 0 ? (
        <p className="dp-fail">{D.noVehicles}</p>
      ) : (
        <div className="tt" ref={ttRef} style={panelPad ? { marginRight: panelPad } : undefined} role="region" aria-label={D.tabTimetable}>
          <div className="tt-scroll" ref={scrollRef} onScroll={fitLabels}>
            <div className={`tt-grid${drag ? ' is-dragging' : ''}`} ref={gridRef}>
              <div className="tt-row tt-head">
                <div className="tt-car">
                  <span />
                  <span className="tt-model">{MSG.WS_GRID.colModel}</span>
                  <span className="tt-plate">{MSG.WS_GRID.colPlate}</span>
                </div>
                <div className="tt-hours">
                  {HOURS.map((h) => (
                    <span key={h}>{p2(h)}</span>
                  ))}
                </div>
                <div className="tt-now">{D.now(nowHm)}</div>
              </div>
              {shown.map((row) => {
                const block = blockOf(row);
                const car = `${row.model} ${row.plateNo}`;
                return (
                  <div
                    key={row.vehicleId}
                    className={`tt-row${drag?.id === row.vehicleId ? ' is-drag' : ''}`}
                    ref={(el) => {
                      if (el) rowRefs.current.set(row.vehicleId, el);
                      else rowRefs.current.delete(row.vehicleId);
                    }}
                  >
                    <div className="tt-car">
                      <button
                        type="button"
                        className="tt-grip"
                        aria-label={D.dragHandle(car)}
                        title={D.dragHandle(car)}
                        onPointerDown={(e) => onGripDown(e, row.vehicleId)}
                        onPointerMove={onGripMove}
                        onPointerUp={onGripUp}
                        onPointerCancel={() => setDrag(null)}
                        onKeyDown={(e) => onGripKey(e, row.vehicleId)}
                      >
                        <GripVertical size={16} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                      <span className="tt-model">{row.model}</span>
                      <span className="tt-plate">{row.plateNo}</span>
                    </div>
                    <div className={`tt-lane${block ? '' : ' is-open'}`} onClick={(e) => onLaneClick(e, row)}>
                      {block && (
                        <div className="bar-b fix tt-block">
                          <span className="bar-lbl">{block}</span>
                        </div>
                      )}
                      {nowPct != null && <span className="tt-nowline" style={{ left: `${(nowPct * 100).toFixed(3)}%` }} aria-hidden="true" />}
                      {laidOut(row.bars, day0, nowMs).map(({ bar, s0, e0, lane, lanes }) => {
                        const tone = toneOfBar(bar);
                        const sel = picked?.bar.id === bar.id;
                        return (
                          <button
                            key={bar.id}
                            type="button"
                            className={`bar-b ${tone}${sel ? ' sel' : ''}`}
                            style={{
                              left: `${((s0 - W0) / SPAN) * 100}%`,
                              width: `${((e0 - s0) / SPAN) * 100}%`,
                              ...(lanes > 1 ? { top: `calc(${(lane * 100) / lanes}% + 1px)`, bottom: 'auto', height: `calc(${100 / lanes}% - 2px)` } : {}),
                            }}
                            title={`${bar.employeeName} ${fmtGridPeriod(bar.startAt, bar.endAt ?? bar.plannedEndAt)}`}
                            aria-label={`${car} ${D.st[tone]} ${bar.employeeName} ${fmtGridPeriod(bar.startAt, bar.endAt ?? bar.plannedEndAt)}`}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              setPicked({ row, bar });
                            }}
                          >
                            {/* 이름은 막대의 보이는 부분 안에 붙는다(가로로 밀거나 고정 칸 밑으로 들어가도) */}
                            <span className="bar-lbl">{bar.employeeName}</span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="tt-now">
                      <NowCell
                        row={row}
                        date={date}
                        onReturnRequest={() =>
                          setAsk({ kind: 'return', tripId: row.status.tripId, name: row.status.employeeName ?? '', car })
                        }
                        onCheckRequest={() =>
                          setAsk({ kind: 'check', reservationId: row.status.reservationId, name: row.status.employeeName ?? '', car })
                        }
                      />
                    </div>
                  </div>
                );
              })}
              {drag && <div className="tt-drop" style={{ top: drag.y - 1 }} aria-hidden="true" />}
            </div>
          </div>
          <span className="sr-only" aria-live="polite">
            {live}
          </span>
        </div>
      )}

      {picked && (
        <DispatchPanel
          picked={picked}
          nowMs={nowMs}
          onClose={() => setPicked(null)}
          onReturnRequest={(b) =>
            setAsk({ kind: 'return', tripId: b.tripId, name: b.employeeName, car: `${picked.row.model} ${picked.row.plateNo}` })
          }
          onCheckRequest={(b) =>
            setAsk({ kind: 'check', reservationId: b.reservationId, name: b.employeeName, car: `${picked.row.model} ${picked.row.plateNo}` })
          }
          onCancelled={() => {
            showToast(D.cancelled);
            setPicked(null);
            load();
          }}
        />
      )}

      {ask && (
        <AdminDialog title={ask.kind === 'return' ? D.returnReq : D.checkReq} width={440} onClose={() => setAsk(null)}>
          <p className="dp-ask">{ask.kind === 'return' ? D.reqBodyReturn(ask.name, ask.car) : D.reqBodyCheck(ask.name, ask.car)}</p>
          <div className="wsd-foot">
            <button type="button" className="btn btn-secondary" onClick={() => setAsk(null)}>
              {D.cancelBtn}
            </button>
            <button type="button" className="btn btn-primary" autoFocus onClick={() => void sendAsk()}>
              {D.send}
            </button>
          </div>
        </AdminDialog>
      )}

      {newSeed && (
        <NewReservationModal
          seed={newSeed}
          vehicles={vehicles}
          onClose={() => setNewSeed(null)}
          onCreated={() => {
            setListKey((k) => k + 1);
            load();
          }}
          onToast={showToast}
        />
      )}
    </AdminLayout>
  );
}

/** "지금" 칸: 할 일이 있는 차만 적는다 */
function NowCell({
  row,
  date,
  onReturnRequest,
  onCheckRequest,
}: {
  row: DispatchVehicleRow;
  date: string;
  onReturnRequest: () => void;
  onCheckRequest: () => void;
}) {
  const s = row.status;
  const requested = s.requestedAt ? kstPartsOf(s.requestedAt)?.hhmm ?? '' : '';
  if (s.kind === 'late') {
    return (
      <>
        <span className="t-danger-txt">{D.returnLate(spanText(s.lateMinutes ?? 1))}</span>
        {requested ? (
          <span className="t-muted-txt">{D.requested(requested)}</span>
        ) : (
          s.tripId && (
            <button type="button" className="btn btn-secondary ws-btn-sm" onClick={onReturnRequest}>
              {D.returnReq}
            </button>
          )
        )}
      </>
    );
  }
  if (s.kind === 'not_started') {
    return (
      <>
        <span className="t-warn-txt">{D.startLate(spanText(s.lateMinutes ?? 1))}</span>
        {requested ? (
          <span className="t-muted-txt">{D.requested(requested)}</span>
        ) : (
          <button type="button" className="btn btn-secondary ws-btn-sm" onClick={onCheckRequest}>
            {D.checkReq}
          </button>
        )}
      </>
    );
  }
  if (s.kind === 'in_use') {
    const run = row.bars.find((b) => b.state === 'in_use');
    const due = run?.plannedEndAt ?? null;
    const dueDay = due ? kstDay(ms(due)) : '';
    if (due && dueDay > date) return <span>{D.returnDue(fmtGridDate(due))}</span>;
    return null;
  }
  if (s.kind === 'maintenance' && s.at) {
    return <span className="t-muted-txt">{D.maintUntil(fmtGridDate(s.at))}</span>;
  }
  return null;
}

/** 막대를 누르면 여는 오른쪽 패널: 표 형식 줄 + 버튼 2~3개 */
function DispatchPanel({
  picked,
  nowMs,
  onClose,
  onReturnRequest,
  onCheckRequest,
  onCancelled,
}: {
  picked: Picked;
  nowMs: number;
  onClose: () => void;
  onReturnRequest: (bar: DispatchBar) => void;
  onCheckRequest: (bar: DispatchBar) => void;
  onCancelled: () => void;
}) {
  const navigate = useNavigate();
  const { row, bar } = picked;
  const tone = toneOfBar(bar);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    setTrip(null);
    if (!bar.tripId) return;
    let alive = true;
    getAdminTrip(bar.tripId)
      .then((t) => alive && setTrip(t))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [bar.tripId]);

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !cancelOpen) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, cancelOpen]);

  const endIso = bar.state === 'returned' || bar.state === 'returned_untidy' ? bar.endAt : bar.plannedEndAt ?? bar.endAt;
  // 같은 차의 "지금" 칸이 이 막대를 말하면 그 칸의 늦은 분을 그대로 쓴다(목록과 패널이 다른 값을 말하지 않게)
  const sameAsNow =
    (row.status.kind === 'late' && bar.state === 'late' && (!row.status.tripId || row.status.tripId === bar.tripId)) ||
    (row.status.kind === 'not_started' && bar.state === 'not_started' && (!row.status.reservationId || row.status.reservationId === bar.reservationId));
  const lateMin =
    sameAsNow && row.status.lateMinutes != null
      ? row.status.lateMinutes
      : bar.state === 'late' && bar.plannedEndAt
        ? (nowMs - ms(bar.plannedEndAt)) / 60_000
        : bar.state === 'not_started'
          ? (nowMs - ms(bar.startAt)) / 60_000
          : 0;
  const next = row.bars
    .filter((b) => b.id !== bar.id && (b.state === 'scheduled' || b.state === 'not_started') && ms(b.startAt) > ms(bar.startAt))
    .sort((a, b) => ms(a.startAt) - ms(b.startAt))[0];
  const origin = trip?.origin?.trim() ?? '';
  const dest = (trip?.destination || bar.destination || '').trim();
  const route = origin && dest ? `${origin} → ${dest}` : dest || origin;
  const chip = tone === 'late' ? 'chip-d' : tone === 'nogo' ? 'chip-w' : tone === 'ret' ? 'chip-ok' : 'chip-i';
  const isTrip = Boolean(bar.tripId);
  const canCancel = !isTrip && bar.reservationId && (bar.state === 'scheduled' || bar.state === 'not_started');
  const reqAt = requestedAtOf(row, bar);
  const reqHm = reqAt ? kstPartsOf(reqAt)?.hhmm ?? '' : '';

  return (
    <aside ref={ref} className="dp-panel" role="dialog" aria-label={`${row.model} ${row.plateNo}`} tabIndex={-1}>
      <button type="button" className="dp-x" aria-label={D.close} onClick={onClose}>
        <X size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <h2>
        {row.model} <small>{row.plateNo}</small>
      </h2>
      <p className="dp-chip">
        <span className={`chip ${chip}`}>{D.st[tone]}</span>
      </p>
      <div className="dp-rows">
        <div className="dp-row">
          <span>{isTrip ? D.pDriver : D.pReserver}</span>
          <span>
            {bar.employeeName} {bar.department}
          </span>
        </div>
        <div className="dp-row">
          <span>{D.pPeriod}</span>
          <span className="num">{fmtGridPeriod(bar.startAt, endIso)}</span>
        </div>
        {lateMin >= 1 && (
          <div className="dp-row">
            <span>{D.pLate}</span>
            <span className={`num ${tone === 'late' ? 't-danger-txt' : 't-warn-txt'}`}>{spanText(lateMin)}</span>
          </div>
        )}
        {route && (
          <div className="dp-row">
            <span>{isTrip ? D.pRoute : D.pDest}</span>
            <span>{route}</span>
          </div>
        )}
        {next && (
          <div className="dp-row">
            <span>{D.pNext}</span>
            <span className="num">
              {kstPartsOf(next.startAt)?.hhmm} {next.employeeName}
            </span>
          </div>
        )}
      </div>
      <div className="dp-acts">
        {reqHm && (bar.state === 'late' || bar.state === 'in_use' || bar.state === 'not_started') ? (
          <span className="dp-req t-muted-txt">{D.requested(reqHm)}</span>
        ) : (
          <>
            {(bar.state === 'late' || bar.state === 'in_use') && bar.tripId && (
              <button
                type="button"
                className={`btn ${bar.state === 'late' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => onReturnRequest(bar)}
              >
                {D.returnReq}
              </button>
            )}
            {bar.state === 'not_started' && bar.reservationId && (
              <button type="button" className="btn btn-primary" onClick={() => onCheckRequest(bar)}>
                {D.checkReq}
              </button>
            )}
          </>
        )}
        {bar.tripId && (
          <button type="button" className="btn btn-secondary" onClick={() => navigate(`/admin/trips/${encodeURIComponent(bar.tripId as string)}`)}>
            {D.tripDetail}
          </button>
        )}
        {canCancel && (
          <button type="button" className="btn btn-secondary" onClick={() => setCancelOpen(true)}>
            {D.cancelRsv}
          </button>
        )}
      </div>
      {cancelOpen && bar.reservationId && (
        <CancelReservationDialog
          onClose={() => setCancelOpen(false)}
          onConfirm={async (reason: string) => {
            await forceCancelReservation(bar.reservationId as string, reason);
            setCancelOpen(false);
            onCancelled();
          }}
        />
      )}
    </aside>
  );
}
