// 운행 기록 (/admin/trips) — 목업 mockups/work-site/a2-trips.html · a2b-trips-by-car.html
// 탭 [확인할 것 n | 전체 | 차량별], 기간(‹ 월 › + 시작~끝), 오른쪽 [법인 | 개인]. 칸 순서는 회사 운행기록부.
// 줄을 고르면 화면 맨 아래 고정 막대 "n건 선택 [기록 요청] [확인 처리]". 차량별은 [차종 번호 ▾] + ‹ i / n ›, 그 차의 장부(기록 없는 구간 줄 끼움).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { confirmTripsBulk, errorMessage, getAdminTrip, listAdminTrips, listReservations, listVehicles, onTripsChanged, tripStatus } from '../../api/client';
import { fuelList, getLedgerList, getVehicleLedger, isWaitingTrip, kstDay } from '../../api/flow';
import type { LedgerListResponse, LedgerRowGap, LedgerTripItem, Trip, Vehicle, VehicleLedger } from '../../api/types';
import {
  GridTable,
  PeriodPicker,
  SelectionBar,
  VehiclePicker,
  fmtGridDateTime,
  fmtGridNum,
  monthRangeOf,
  vehicleColumns,
  type GridColumn,
  type GridSort,
} from '../../components/admin';
import { kstPartsOf, ms } from '../../format';
import { MSG } from '../../messages';
import { AdminDialog } from './AdminDialog';
import { AdminLayout } from './AdminLayout';
import { GapButtons } from './GapActions';
import { RecordRequestModal } from './RecordRequestModal';
import { useToast } from './parts';
import './trips.css';

const T = MSG.WS_TRIPS;

/** km 머리 칸: 좁은 화면에서 "(km)"를 아랫줄로 내린다(trips.css .tl-hd2) */
function kmHead(text: string): ReactNode {
  const i = text.indexOf('(');
  if (i < 0) return text;
  return (
    <span className="tl-hd2">
      {text.slice(0, i)}
      <span className="tl-unit">{text.slice(i)}</span>
    </span>
  );
}

export type TripsView = 'waiting' | 'all' | 'vehicle';

function resolveView(p: URLSearchParams): TripsView {
  const v = p.get('view');
  if (v === 'vehicle' || v === 'all') return v;
  return 'waiting';
}

const isYmd = (s: string | null): s is string => Boolean(s && /^\d{4}-\d{2}-\d{2}$/.test(s));

/** 도착: 같은 날이면 시각만, 다른 날이면 날짜까지, 없으면 "-" */
function arrivalText(startedAt: string, endedAt: string | null): string {
  if (!endedAt) return '-';
  const s = kstPartsOf(startedAt);
  const e = kstPartsOf(endedAt);
  if (!e) return '-';
  return s && s.ymd === e.ymd ? e.hhmm : fmtGridDateTime(endedAt);
}

/** 주유 "32.4 / 55,000 법인" */
function fuelSum(t: Trip | undefined): { l: number; won: number; text: string } {
  if (!t) return { l: 0, won: 0, text: '' };
  const fs = fuelList(t);
  if (fs.length === 0) return { l: 0, won: 0, text: '' };
  const l = fs.reduce((s, f) => s + (f.liters ?? 0), 0);
  const won = fs.reduce((s, f) => s + (f.amount ?? 0), 0);
  return { l, won, text: `${fmtGridNum(l, 1)} / ${fmtGridNum(won)} ${T.card[fs[0].card]}` };
}

const fuelTotal = (list: (Trip | undefined)[]) => {
  let l = 0;
  let won = 0;
  for (const t of list) {
    const f = fuelSum(t);
    l += f.l;
    won += f.won;
  }
  return l > 0 || won > 0 ? `${fmtGridNum(l, 1)} / ${fmtGridNum(won)}` : '';
};

function reasonOf(word: string | undefined, more: number | undefined): string {
  const w = word?.trim();
  if (!w) return '';
  return more && more > 0 ? `${w} ${T.more(more)}` : w;
}

const canConfirm = (t: Trip) => tripStatus(t) === 'completed' && t.reviewStatus !== 'confirmed' && (t.startOdoSource === 'route' || t.endOdo != null);

export function TripListPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [toast, showToast] = useToast();
  const today = useMemo(() => kstDay(Date.now()), []);
  const view = resolveView(params);
  const kind: 'corporate' | 'personal' = view !== 'vehicle' && params.get('kind') === 'personal' ? 'personal' : 'corporate';
  const monthParam = params.get('month');
  const baseRange = monthRangeOf(monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : today.slice(0, 7));
  const from = isYmd(params.get('from')) ? (params.get('from') as string) : baseRange.from;
  const to = isYmd(params.get('to')) ? (params.get('to') as string) : baseRange.to;
  const vehicleParam = params.get('vehicleId') ?? '';
  const q = params.get('q') ?? '';

  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [requestTrips, setRequestTrips] = useState<Trip[] | null>(null);
  const [busy, setBusy] = useState(false);
  /** 운행 중 예약의 반납 예정(예약 id → endAt). 운행 중인 줄을 "운행 중(반납 지연)"으로 적는 데만 쓴다 */
  const [runEnds, setRunEnds] = useState<Map<string, string>>(new Map());
  const seq = useRef(0);

  const setParam = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        if (!v || (k === 'view' && v === 'waiting') || (k === 'kind' && v === 'corporate')) next.delete(k);
        else next.set(k, v);
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const load = useCallback(() => {
    const n = ++seq.current;
    setFailed(false);
    Promise.all([listAdminTrips({ from, to, kind }), listVehicles()])
      .then(([list, vs]) => {
        if (n !== seq.current) return;
        setTrips(list.filter((t) => tripStatus(t) !== 'cancelled'));
        setVehicles(vs.filter((v) => !v.deletedAt));
      })
      .catch(() => n === seq.current && setFailed(true));
    listReservations({ status: 'in_use' })
      .then((rs) => n === seq.current && setRunEnds(new Map(rs.map((r) => [r.id, r.endAt]))))
      .catch(() => undefined);
  }, [from, to, kind]);

  useEffect(() => {
    load();
  }, [load]);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => onTripsChanged(() => loadRef.current()), []);

  // 보기·조건이 바뀌면 고른 줄을 비운다
  useEffect(() => setSelected(new Set()), [view, kind, from, to]);

  const waitingCount = useMemo(() => (trips ?? []).filter(isWaitingTrip).length, [trips]);

  const listRows = useMemo(() => {
    const qq = q.trim();
    return (trips ?? []).filter((t) => {
      if (view === 'waiting' && !isWaitingTrip(t)) return false;
      if (vehicleParam && t.vehicleId !== vehicleParam) return false;
      if (qq && !t.employeeName.includes(qq)) return false;
      return true;
    });
  }, [trips, view, vehicleParam, q]);

  const tripById = useMemo(() => new Map((trips ?? []).map((t) => [t.id, t])), [trips]);

  const openDetail = (id: string) => {
    const keep = new URLSearchParams(params);
    keep.delete('mock');
    const back = keep.toString();
    const mock = params.get('mock');
    const qs = new URLSearchParams();
    if (mock) qs.set('mock', mock);
    if (back) qs.set('back', back);
    const s = qs.toString();
    navigate(`/admin/trips/${encodeURIComponent(id)}${s ? `?${s}` : ''}`);
  };

  const selectedTrips = useCallback(async (ids: string[]) => {
    const out: Trip[] = [];
    for (const id of ids) {
      const local = tripById.get(id);
      if (local) out.push(local);
      else {
        try {
          out.push(await getAdminTrip(id));
        } catch {
          /* 못 읽은 건 뺀다 */
        }
      }
    }
    return out;
  }, [tripById]);

  const doRequest = async () => {
    const list = await selectedTrips([...selected]);
    if (list.length > 0) setRequestTrips(list);
  };

  const [askConfirm, setAskConfirm] = useState<number | null>(null);

  const startConfirm = async () => {
    const list = await selectedTrips([...selected]);
    const ok = list.filter(canConfirm);
    if (ok.length === 0) {
      showToast(T.nothingToConfirm);
      return;
    }
    // 확인 사유가 있는 줄을 한꺼번에 처리할 때는 한 번 묻는다
    if (ok.some(isWaitingTrip)) setAskConfirm(ok.length);
    else void doConfirm();
  };

  const doConfirm = async () => {
    if (busy) return;
    setAskConfirm(null);
    const list = await selectedTrips([...selected]);
    const ok = list.filter(canConfirm).map((t) => t.id);
    if (ok.length === 0) {
      showToast(T.nothingToConfirm);
      return;
    }
    setBusy(true);
    try {
      const { skipped } = await confirmTripsBulk(ok);
      const left = list.length - ok.length + skipped.length;
      setSelected(new Set());
      showToast(left > 0 ? T.skipped(left) : T.confirmed(ok.length - skipped.length));
      load();
    } catch (err) {
      showToast(errorMessage(err, 'save'));
    } finally {
      setBusy(false);
    }
  };

  const runningText = (t: Trip) => {
    const end = t.reservationId ? runEnds.get(t.reservationId) : undefined;
    return end && ms(end) < Date.now() ? T.runningLate : T.running;
  };

  const columns: GridColumn<Trip>[] = [
    {
      key: 'start',
      header: T.colStart,
      group: T.gTime,
      kind: 'date',
      sortValue: (t) => ms(t.startedAt),
      render: (t) => fmtGridDateTime(t.startedAt),
    },
    { key: 'end', header: T.colEnd, group: T.gTime, kind: 'date', render: (t) => arrivalText(t.startedAt, t.endedAt) },
    ...vehicleColumns<Trip>((t) => ({ model: t.model, plateNo: t.plateNo })),
    { key: 'dept', header: T.colDept, group: T.gUser, render: (t) => t.department },
    { key: 'name', header: T.colName, group: T.gUser, sortValue: (t) => t.employeeName, render: (t) => t.employeeName },
    { key: 'odo0', header: kmHead(T.colOdoStart), label: T.colOdoStart, group: T.gTrip, kind: 'num', render: (t) => fmtGridNum(t.startOdo) },
    { key: 'odo1', header: kmHead(T.colOdoEnd), label: T.colOdoEnd, group: T.gTrip, kind: 'num', render: (t) => fmtGridNum(t.endOdo) },
    {
      key: 'dist',
      header: kmHead(T.colDist),
      label: T.colDist,
      group: T.gTrip,
      kind: 'num',
      sortValue: (t) => t.distanceKm,
      render: (t) => fmtGridNum(t.distanceKm),
      total: (rows) => fmtGridNum(rows.reduce((s, t) => s + Math.max(0, t.distanceKm ?? 0), 0)),
    },
    {
      key: 'dest',
      header: T.colDest,
      group: T.gTrip,
      className: 'tl-dest',
      render: (t) => <span title={t.destination || t.suggestedDestination || ''}>{t.destination || t.suggestedDestination || ''}</span>,
    },
    { key: 'fuel', header: T.colFuel, kind: 'num', render: (t) => fuelSum(t).text, total: (rows) => fuelTotal(rows) },
    {
      key: 'why',
      header: T.colWhy,
      className: 'tl-why',
      sortValue: (t) => (t.reviewStatus === 'confirmed' ? '' : reasonOf(t.reasonWord, t.reasonMore)),
      render: (t) =>
        // 운행 중(도착 전)은 확인할 일이 아니다: 확인 대기에 들어가지 않으니 경고색 대신 중립으로 적는다
        tripStatus(t) === 'in_use' ? (
          <span className="t-muted-txt">{runningText(t)}</span>
        ) : t.reviewStatus === 'confirmed' ? (
          view === 'all' && t.level !== 'ok' ? <span className="t-muted-txt">{T.done}</span> : null
        ) : (
          <>
            <span className="t-warn-txt">{reasonOf(t.reasonWord, t.reasonMore)}</span>
            {/* 기록 없는 구간: 차량별 탭과 같은 [입력 요청] [이상 없음] */}
            {view !== 'all' && t.checks.some((c) => c.code === 'ODO_GAP') && (
              <GapButtons beforeTripId={t.id} model={t.model} onChanged={load} onToast={showToast} showStatus={false} />
            )}
          </>
        ),
    },
  ];

  const tabs = (
    <span className="ws-tabs" role="tablist" aria-label={T.title}>
      <button type="button" role="tab" aria-selected={view === 'waiting'} onClick={() => setParam({ view: 'waiting' })}>
        {T.tabWaiting} {trips && !failed && <b>{waitingCount}</b>}
      </button>
      <button type="button" role="tab" aria-selected={view === 'all'} onClick={() => setParam({ view: 'all' })}>
        {T.tabAll}
      </button>
      <button type="button" role="tab" aria-selected={view === 'vehicle'} onClick={() => setParam({ view: 'vehicle', kind: null })}>
        {T.tabVehicle}
      </button>
    </span>
  );

  const period = (
    <PeriodPicker
      from={from}
      to={to}
      onChange={(f, t2) => {
        const r = monthRangeOf(f.slice(0, 7));
        if (r.from === f && r.to === t2) setParam({ month: f.slice(0, 7) === today.slice(0, 7) ? null : f.slice(0, 7), from: null, to: null });
        else setParam({ from: f, to: t2, month: null });
      }}
    />
  );

  const kindTabs = (
    <span className="ws-tabs" role="tablist" aria-label={`${T.kindCorp} · ${T.kindPersonal}`}>
      <button type="button" role="tab" aria-selected={kind === 'corporate'} onClick={() => setParam({ kind: null })}>
        {T.kindCorp}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={kind === 'personal'}
        disabled={view === 'vehicle'}
        onClick={() => setParam({ kind: 'personal' })}
      >
        {T.kindPersonal}
      </button>
    </span>
  );

  const carOptions = useMemo(() => {
    const list = vehicles.filter((v) => v.kind === kind);
    return list.sort((a, b) => a.plateNo.localeCompare(b.plateNo, 'ko'));
  }, [vehicles, kind]);

  return (
    <AdminLayout toast={toast}>
      <div className="ws-head">
        <h1>{T.title}</h1>
      </div>

      {view === 'vehicle' ? (
        <VehicleLedgerView
          lead={
            <>
              {tabs}
              {period}
            </>
          }
          tail={kindTabs}
          from={from}
          to={to}
          vehicleId={vehicleParam}
          onPickVehicle={(id) => setParam({ vehicleId: id })}
          selected={selected}
          onSelect={setSelected}
          onOpen={openDetail}
          onToast={showToast}
        />
      ) : (
        <>
          <div className="ws-bar is-tight">
            {tabs}
            {period}
            <VehiclePicker
              vehicles={carOptions}
              value={vehicleParam}
              onChange={(id) => setParam({ vehicleId: id || null })}
              allLabel={T.allCars}
              width={200}
            />
            <input
              className="ws-field"
              type="search"
              placeholder={T.userPh}
              aria-label={T.userPh}
              value={q}
              onChange={(e) => setParam({ q: e.target.value || null })}
            />
            <span className="ws-sp" />
            {kindTabs}
          </div>
          {failed ? (
            <div className="dp-fail tl-fail" role="alert">
              <span>{T.loadFailed}</span>
              <button type="button" className="btn btn-secondary ws-btn-sm" onClick={load}>
                {T.retry}
              </button>
            </div>
          ) : (
            <GridTable
              className="tl-grid"
              rows={listRows}
              columns={columns}
              rowKey={(t) => t.id}
              selection={{ selected, onChange: setSelected }}
              onRowClick={(t) => openDetail(t.id)}
              defaultSort={{ key: 'start', dir: 'desc' }}
              stickyFirst
              empty={trips ? (view === 'waiting' ? T.emptyWaiting : T.empty) : ' '}
              ariaLabel={T.title}
            />
          )}
        </>
      )}

      <SelectionBar count={selected.size}>
        <button type="button" className="btn btn-secondary" onClick={() => void doRequest()}>
          {T.recordReq}
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void startConfirm()}>
          {T.confirm}
        </button>
      </SelectionBar>

      {askConfirm != null && (
        <AdminDialog title={T.confirmTitle} width={440} onClose={() => setAskConfirm(null)}>
          <p className="tl-ask">{T.confirmBody(askConfirm)}</p>
          <div className="wsd-foot">
            <button type="button" className="btn btn-secondary" onClick={() => setAskConfirm(null)}>
              {T.cancel}
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} autoFocus onClick={() => void doConfirm()}>
              {T.confirm}
            </button>
          </div>
        </AdminDialog>
      )}

      {requestTrips && (
        <RecordRequestModal
          trips={requestTrips}
          onClose={() => setRequestTrips(null)}
          onSubmitted={() => {
            setSelected(new Set());
            load();
          }}
          onToast={showToast}
        />
      )}
    </AdminLayout>
  );
}

/** 차량 고르기: [차종 번호 ▾]를 누르면 차량 목록 */
function CarPicker({
  cars,
  value,
  onPick,
}: {
  cars: LedgerListResponse['vehicles'];
  value: string;
  onPick: (id: string) => void;
}) {
  const idx = cars.findIndex((c) => c.vehicleId === value);
  const list = useMemo(() => cars.map((c) => ({ id: c.vehicleId, model: c.model, plateNo: c.plateNo })), [cars]);
  return (
    <>
      <VehiclePicker vehicles={list} value={value} onChange={onPick} allowAll={false} ariaLabel={T.pickCar} width={220} />
      <span className="pp-mon cp-step">
        <button type="button" aria-label={T.prevCar} disabled={idx <= 0} onClick={() => idx > 0 && onPick(cars[idx - 1].vehicleId)}>
          <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <span className="cp-pos">{T.carPos(Math.max(1, idx + 1), cars.length)}</span>
        <button
          type="button"
          aria-label={T.nextCar}
          disabled={idx < 0 || idx >= cars.length - 1}
          onClick={() => idx < cars.length - 1 && onPick(cars[idx + 1].vehicleId)}
        >
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </span>
    </>
  );
}

interface LedgerRowView {
  item: LedgerTripItem;
  gapBefore: LedgerRowGap | null;
}

function VehicleLedgerView({
  lead,
  tail,
  from,
  to,
  vehicleId,
  onPickVehicle,
  selected,
  onSelect,
  onOpen,
  onToast,
}: {
  lead: ReactNode;
  tail: ReactNode;
  from: string;
  to: string;
  vehicleId: string;
  onPickVehicle: (id: string) => void;
  selected: Set<string>;
  onSelect: (s: Set<string>) => void;
  onOpen: (id: string) => void;
  onToast: (m: string) => void;
}) {
  const month = from.slice(0, 7);
  const [list, setList] = useState<LedgerListResponse | null>(null);
  const [ledger, setLedger] = useState<VehicleLedger | null>(null);
  const [full, setFull] = useState<Trip[]>([]);
  const [failed, setFailed] = useState(false);
  const [sort, setSort] = useState<GridSort>({ key: 'start', dir: 'asc' });
  const seq = useRef(0);

  const loadList = useCallback(() => {
    getLedgerList(month)
      .then(setList)
      .catch(() => setFailed(true));
  }, [month]);

  const activeId = useMemo(() => {
    const cars = list?.vehicles ?? [];
    if (vehicleId && cars.some((c) => c.vehicleId === vehicleId)) return vehicleId;
    return cars[0]?.vehicleId ?? '';
  }, [list, vehicleId]);

  const loadLedger = useCallback(() => {
    if (!activeId) return;
    const n = ++seq.current;
    setFailed(false);
    Promise.all([getVehicleLedger(activeId, month), listAdminTrips({ kind: 'corporate', vehicleId: activeId, from, to }).catch(() => [] as Trip[])])
      .then(([l, ts]) => {
        if (n !== seq.current) return;
        setLedger(l);
        setFull(ts);
      })
      .catch(() => n === seq.current && setFailed(true));
  }, [activeId, month, from, to]);

  useEffect(() => loadList(), [loadList]);
  useEffect(() => loadLedger(), [loadLedger]);
  const reload = useRef(() => {});
  reload.current = () => {
    loadList();
    loadLedger();
  };
  useEffect(() => onTripsChanged(() => reload.current()), []);

  const fullById = useMemo(() => new Map(full.map((t) => [t.id, t])), [full]);

  const rows = useMemo<LedgerRowView[]>(() => {
    if (!ledger) return [];
    const f = Date.parse(`${from}T00:00:00+09:00`);
    const t = Date.parse(`${to}T00:00:00+09:00`) + 86_400_000;
    const out: LedgerRowView[] = [];
    let pending: LedgerRowGap | null = null;
    for (const r of ledger.rows) {
      if (r.type === 'gap') {
        pending = r.ack ? null : r;
        continue;
      }
      const s = ms(r.trip.startedAt);
      if (r.trip.status === 'cancelled' || s < f || s >= t) {
        pending = null;
        continue;
      }
      out.push({ item: r.trip, gapBefore: pending });
      pending = null;
    }
    return out;
  }, [ledger, from, to]);

  const gapCell = (g: LedgerRowGap) => (
    <>
      {T.gap(fmtGridNum(g.km), fmtGridNum(g.fromOdo), fmtGridNum(g.toOdo))}
      <GapButtons
        key={`${g.afterTripId}~${g.beforeTripId}`}
        beforeTripId={g.beforeTripId}
        gap={g}
        model={ledger?.model ?? ''}
        onChanged={() => reload.current()}
        onToast={onToast}
      />
    </>
  );

  const columns: GridColumn<LedgerRowView>[] = [
    {
      key: 'start',
      header: T.colStart,
      group: T.gTime,
      kind: 'date',
      sortValue: (r) => ms(r.item.startedAt),
      render: (r) => fmtGridDateTime(r.item.startedAt),
    },
    { key: 'end', header: T.colEnd, group: T.gTime, kind: 'date', render: (r) => arrivalText(r.item.startedAt, r.item.endedAt) },
    { key: 'dept', header: T.colDept, group: T.gUser, render: (r) => r.item.department },
    { key: 'name', header: T.colName, group: T.gUser, render: (r) => r.item.employeeName },
    { key: 'odo0', header: kmHead(T.colOdoStart), label: T.colOdoStart, group: T.gTrip, kind: 'num', render: (r) => fmtGridNum(r.item.startOdo) },
    { key: 'odo1', header: kmHead(T.colOdoEnd), label: T.colOdoEnd, group: T.gTrip, kind: 'num', render: (r) => fmtGridNum(r.item.endOdo) },
    {
      key: 'dist',
      header: kmHead(T.colDist),
      label: T.colDist,
      group: T.gTrip,
      kind: 'num',
      render: (r) => fmtGridNum(r.item.distanceKm),
      total: (rs) => fmtGridNum(rs.reduce((s, r) => s + Math.max(0, r.item.distanceKm ?? 0), 0)),
    },
    { key: 'dest', header: T.colDest, group: T.gTrip, className: 'tl-dest', render: (r) => <span title={r.item.destination}>{r.item.destination}</span> },
    {
      key: 'fuel',
      header: T.colFuel,
      kind: 'num',
      render: (r) => fuelSum(fullById.get(r.item.id)).text,
      total: (rs) => fuelTotal(rs.map((r) => fullById.get(r.item.id))),
    },
    {
      key: 'why',
      header: T.colWhy,
      className: 'tl-why',
      render: (r) =>
        r.item.status === 'in_use' ? (
          <span className="t-muted-txt">{T.running}</span>
        ) : r.item.reviewStatus !== 'confirmed' && r.item.verdict !== 'ok' ? (
          <span className="t-warn-txt">{reasonOf(r.item.reasonWord, r.item.reasonMore)}</span>
        ) : null,
    },
  ];

  return (
    <>
      <div className="ws-bar is-tight">
        {lead}
        {list && list.vehicles.length > 0 && <CarPicker cars={list.vehicles} value={activeId} onPick={onPickVehicle} />}
        <span className="ws-sp" />
        {tail}
      </div>
      {failed ? (
        <div className="dp-fail tl-fail" role="alert">
          <span>{T.loadFailed}</span>
          <button type="button" className="btn btn-secondary ws-btn-sm" onClick={() => reload.current()}>
            {T.retry}
          </button>
        </div>
      ) : (
        <GridTable
          className="tl-grid"
          rows={rows}
          columns={columns}
          rowKey={(r) => r.item.id}
          selection={{ selected, onChange: onSelect }}
          isSelectable={(r) => r.item.status !== 'cancelled'}
          onRowClick={(r) => onOpen(r.item.id)}
          sort={sort}
          onSortChange={setSort}
          insertBefore={sort.dir === 'asc' ? (r) => (r.gapBefore ? gapCell(r.gapBefore) : null) : undefined}
          insertAfter={sort.dir === 'desc' ? (r) => (r.gapBefore ? gapCell(r.gapBefore) : null) : undefined}
          stickyFirst
          empty={ledger ? T.empty : ' '}
          ariaLabel={T.tabVehicle}
        />
      )}
    </>
  );
}
