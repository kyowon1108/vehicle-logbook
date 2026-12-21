// 배차 현황 · 예약 목록 탭(/admin?tab=list) — 목업 mockups/work-site/a1c-reservations.html
// 기간 · 차량 · 예약자 이름으로 거르고, 상태는 시간표와 같은 색 네모 + 글자. 예정·미출발 예약만 [취소].
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { errorMessage, forceCancelReservation, listReservations, listTrips, listVehicles, onTripsChanged, tripStatus } from '../../api/client';
import { kstDay } from '../../api/flow';
import type { Reservation, Trip, Vehicle } from '../../api/types';
import {
  GridTable,
  PeriodPicker,
  StatusMark,
  VehiclePicker,
  fmtGridPeriod,
  vehicleColumns,
  monthRangeOf,
  type GridColumn,
  type StatusTone,
} from '../../components/admin';
import { isOverdue, isUnreservedReturnOverdue, ms } from '../../format';
import { MSG } from '../../messages';
import { AdminDialog } from './AdminDialog';

const D = MSG.WS_DISPATCH;

/** 출발 예정에서 이만큼 지나면 미출발 */
const NOT_STARTED_MS = 30 * 60_000;
const TONE_RANK: Record<StatusTone, number> = { late: 0, nogo: 1, run: 2, plan: 3, ret: 4, fix: 5, off: 6 };

interface Row {
  key: string;
  reservation: Reservation | null;
  model: string;
  plateNo: string;
  vehicleId: string;
  employeeName: string;
  department: string;
  startAt: string;
  endAt: string | null;
  destination: string;
  tone: StatusTone;
}

function toneOf(r: Reservation, now: number): StatusTone {
  if (r.status === 'cancelled' || r.status === 'cancelled_by_admin') return 'off';
  if (r.status === 'returned') return 'ret';
  if (r.status === 'in_use') return isOverdue(r, now) ? 'late' : 'run';
  return now > ms(r.startAt) + NOT_STARTED_MS ? 'nogo' : 'plan';
}

/** 예약 취소 창: 사유를 받아 예약자에게 알린다 */
export function CancelReservationDialog({ onClose, onConfirm }: { onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!reason.trim()) {
      setErr(MSG.FLD_01('취소 사유를'));
      return;
    }
    setBusy(true);
    try {
      await onConfirm(reason.trim());
    } catch (error) {
      setErr(errorMessage(error, 'save'));
      setBusy(false);
    }
  };
  return (
    <AdminDialog title={D.cancelTitle} width={480} onClose={() => !busy && onClose()}>
      <form className="wsd-form" onSubmit={submit}>
        <label htmlFor="rsv-cancel-why">
          {D.cancelReason}
          <input
            id="rsv-cancel-why"
            className="wsd-in"
            value={reason}
            placeholder={D.cancelReasonPh}
            aria-invalid={err ? 'true' : undefined}
            aria-describedby={err ? 'rsv-cancel-err' : undefined}
            onChange={(e) => {
              setReason(e.target.value);
              if (err) setErr(null);
            }}
            autoFocus
          />
        </label>
        {err && (
          <p className="wsd-err" id="rsv-cancel-err" role="alert">
            {err}
          </p>
        )}
        <div className="wsd-foot">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            {D.keep}
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy}>
            {D.cancelSubmit}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}

export function ReservationTable({
  lead,
  refreshKey = 0,
  onToast,
}: {
  /** 같은 줄 맨 앞에 둘 것(배차 현황 탭) */
  lead?: ReactNode;
  refreshKey?: number;
  onToast: (msg: string) => void;
}) {
  const today = useMemo(() => kstDay(Date.now()), []);
  const [range, setRange] = useState(() => monthRangeOf(today.slice(0, 7)));
  const [vehicleId, setVehicleId] = useState('');
  const [query, setQuery] = useState('');
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [failed, setFailed] = useState(false);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(() => {
    const n = ++seq.current;
    setFailed(false);
    Promise.all([listReservations(), listTrips(), listVehicles()])
      .then(([r, t, v]) => {
        if (n !== seq.current) return;
        setReservations(r);
        setTrips(t);
        setVehicles(v.filter((x) => x.kind === 'corporate' && !x.deletedAt));
      })
      .catch(() => n === seq.current && setFailed(true));
  }, []);

  useEffect(() => {
    load();
    return onTripsChanged(load);
  }, [load, refreshKey]);

  const rows = useMemo<Row[]>(() => {
    const now = Date.now();
    const from = Date.parse(`${range.from}T00:00:00+09:00`);
    const to = Date.parse(`${range.to}T00:00:00+09:00`) + 86_400_000;
    const q = query.trim();
    const linked = new Set(reservations.map((r) => r.tripId).filter(Boolean) as string[]);
    const out: Row[] = reservations.map((r) => ({
      key: r.id,
      reservation: r,
      model: r.model,
      plateNo: r.plateNo,
      vehicleId: r.vehicleId,
      employeeName: r.employeeName,
      department: r.department,
      startAt: r.startAt,
      endAt: r.endAt,
      destination: r.destination,
      tone: toneOf(r, now),
    }));
    // 예약 없이 나가 반납이 늦은 차도 지연으로 함께 보인다
    for (const t of trips) {
      if (t.kind !== 'corporate' || tripStatus(t) !== 'in_use' || t.reservationId || linked.has(t.id)) continue;
      const late = isUnreservedReturnOverdue(t.returnDate || t.startedAt, now) || t.checks.some((c) => c.code === 'OPEN_TOO_LONG');
      if (!late) continue;
      out.push({
        key: `trip-${t.id}`,
        reservation: null,
        model: t.model,
        plateNo: t.plateNo,
        vehicleId: t.vehicleId,
        employeeName: t.employeeName,
        department: t.department,
        startAt: t.startedAt,
        endAt: t.returnDate ? `${t.returnDate}T18:00:00+09:00` : null,
        destination: t.destination || t.suggestedDestination || '',
        tone: 'late',
      });
    }
    return out.filter((r) => {
      const s = ms(r.startAt);
      const e = r.endAt ? ms(r.endAt) : s;
      if (e < from || s >= to) return false;
      if (vehicleId && r.vehicleId !== vehicleId) return false;
      if (q && !r.employeeName.includes(q)) return false;
      return true;
    });
  }, [reservations, trips, range, vehicleId, query]);

  const columns: GridColumn<Row>[] = [
    {
      key: 'state',
      header: D.colState,
      kind: 'status',
      width: 110,
      sortValue: (r) => TONE_RANK[r.tone],
      render: (r) => <StatusMark tone={r.tone} label={D.st[r.tone]} />,
    },
    {
      key: 'when',
      header: D.colWhen,
      kind: 'date',
      width: 300,
      sortValue: (r) => ms(r.startAt),
      render: (r) => fmtGridPeriod(r.startAt, r.endAt),
    },
    ...vehicleColumns<Row>((r) => ({ model: r.model, plateNo: r.plateNo })),
    {
      key: 'user',
      header: D.colUser,
      width: 190,
      sortValue: (r) => r.employeeName,
      render: (r) => (
        <>
          {r.employeeName} <span className="t-muted-txt">{r.department}</span>
        </>
      ),
    },
    { key: 'dest', header: D.colDest, render: (r) => r.destination },
    {
      key: 'act',
      header: '',
      label: D.cancel,
      kind: 'action',
      width: 72,
      render: (r) =>
        r.reservation && (r.tone === 'plan' || r.tone === 'nogo') ? (
          <button type="button" className="btn btn-secondary gt-btn" onClick={() => setCancelId(r.reservation!.id)}>
            {D.cancel}
          </button>
        ) : null,
    },
  ];

  return (
    <>
      <div className="ws-bar">
        {lead}
        <PeriodPicker from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
        <VehiclePicker vehicles={vehicles} value={vehicleId} onChange={setVehicleId} allLabel={D.allCars} width={200} />
        <input
          className="ws-field"
          type="search"
          placeholder={D.userPh}
          aria-label={D.userPh}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {failed ? (
        <div className="dp-fail" role="alert">
          <span>{D.loadFailed}</span>
          <button type="button" className="btn btn-secondary ws-btn-sm" onClick={load}>
            {D.retry}
          </button>
        </div>
      ) : (
        <GridTable
          className="rsv-grid"
          rows={rows}
          columns={columns}
          rowKey={(r) => r.key}
          defaultSort={{ key: 'when', dir: 'asc' }}
          empty={D.emptyList}
          ariaLabel={D.tabList}
        />
      )}
      {cancelId && (
        <CancelReservationDialog
          onClose={() => setCancelId(null)}
          onConfirm={async (reason) => {
            await forceCancelReservation(cancelId, reason);
            setCancelId(null);
            onToast(D.cancelled);
            load();
          }}
        />
      )}
    </>
  );
}
