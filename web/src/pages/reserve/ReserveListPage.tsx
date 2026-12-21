// 예약(/reserve). 목업 mockups/work-site-m m8-reserve(휴대폰), w2-reserve(사원용 PC).
// 휴대폰: 다가오는 예약 카드([변경] [취소]) → [+ 새 예약] → 지난 예약(‹ 12월 › 달 넘기기).
// 사원용 PC: 그 달의 내 예약 표(상태 · 일시 · 차량 · 목적지 · 방문 목적 · 비고 · 변경/취소). 새 예약·변경은 창.
import { CarImg } from '../../components/CarImg';
import { Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { cancelReservation, errorMessage, listReservations, listVehicles } from '../../api/client';
import type { Employee, Reservation, Vehicle } from '../../api/types';
import { DriverShell } from '../../components/DriverShell';
import { FillRows, WmCarName, WmMonthNav, hmRange, kstDayOf, mdDayOf, monthBounds, periodText, shiftMonth, thisMonth, useFitRows, useIsWide } from '../../components/WmParts';
import { WmSortTh, useWmSort, type WmSortValue } from '../../components/WmSort';
import { isOverdue } from '../../format';
import { MSG } from '../../messages';
import { ConfirmSheet } from '../more/common';
import { ReserveFormModal } from './ReserveForm';
import { currentEmployee, fallbackVehicle, withMock } from './reserveHelpers';

const W = MSG.WM;
const ms = (iso: string) => new Date(iso).getTime();

interface LocationState {
  toast?: string;
}

/** 앞 사람이 아직 반납하지 않아 이 예약의 차가 묶여 있으면 그 사람 이름(서버 blockedBy, 없으면 차의 열린 운행) */
export function unreturnedBy(r: Reservation, v: Vehicle | undefined): string | null {
  if (r.status !== 'active') return null;
  const b = (r as Reservation & { blockedBy?: { employeeName?: string } | null }).blockedBy;
  if (b?.employeeName) return b.employeeName;
  const open = v?.openTrip;
  if (open && open.open !== false && open.employeeId !== r.employeeId && open.returnDatePassed !== false && ms(open.startedAt) < ms(r.startAt)) return open.employeeName;
  return null;
}

/** "12.23(수) 09:00~12:00" (다른 날 끝이면 끝 날짜도) */
function whenText(r: Reservation, sep = '~'): string {
  return `${mdDayOf(r.startAt)} ${hmRange(r.startAt, r.endAt, sep)}`;
}

/** 다가오는 예약: 아직 끝나지 않은 예정·운행 중 */
export function isUpcoming(r: Reservation, now = Date.now()): boolean {
  return (r.status === 'active' && ms(r.endAt) > now) || r.status === 'in_use';
}

/** 지난 예약: 다가오는 예약이 아니고 끝 시각이 지난 것(취소했어도 끝 시각이 미래면 아니다) */
export function isPast(r: Reservation, now = Date.now()): boolean {
  return !isUpcoming(r, now) && ms(r.endAt) <= now;
}

export function ReserveListPage() {
  const employee = currentEmployee();
  if (!employee) return <Navigate to={withMock('/login')} replace />;
  return <ReserveListScreen employee={employee} />;
}

/** 사원용 PC에서 /reserve/new 는 이 화면 위에 창을 띄운다 */
export function ReserveListScreen({ employee, modal }: { employee: Employee; modal?: { editId: string | null; car: string | null; date: string | null } }) {
  const navigate = useNavigate();
  const location = useLocation();
  const wide = useIsWide();
  const [list, setList] = useState<Reservation[] | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [error, setError] = useState(false);
  const [month, setMonth] = useState(thisMonth);
  const [pastMonth, setPastMonth] = useState(thisMonth);
  const [toast, setToast] = useState('');
  const [cancelling, setCancelling] = useState<Reservation | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');

  const seq = useRef(0);
  const load = useCallback(() => {
    const id = ++seq.current;
    setError(false);
    Promise.all([listReservations({ employeeId: employee.id }), listVehicles()])
      .then(([r, v]) => {
        if (id !== seq.current) return;
        setList(r.filter((x) => x.employeeId === employee.id));
        setVehicles(v);
      })
      .catch(() => {
        if (id === seq.current) setError(true);
      });
  }, [employee.id]);
  useEffect(load, [load]);

  useEffect(() => {
    const state = location.state as LocationState | null;
    if (state?.toast) {
      setToast(state.toast);
      load();
      navigate(location.pathname + location.search, { replace: true, state: null });
    }
  }, [location.pathname, location.search, location.state, navigate, load]);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(''), 3000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const vmap = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const now = Date.now();
  const mine = list ?? [];
  const upcoming = mine.filter((r) => isUpcoming(r, now)).sort((a, b) => ms(a.startAt) - ms(b.startAt));
  // 지난 예약 = 끝 시각이 지난 것(M8). 취소한 미래 예약은 다가오는 예약에서 빠지고 지난 예약에도 넣지 않는다
  const past = mine
    .filter((r) => isPast(r, now) && kstDayOf(r.startAt).slice(0, 7) === pastMonth)
    .sort((a, b) => ms(b.startAt) - ms(a.startAt));
  const loading = list == null && !error;
  const { from: monthFrom, to: monthTo } = monthBounds(month);
  const rows = mine
    .filter((r) => kstDayOf(r.startAt) <= monthTo && kstDayOf(r.endAt) >= monthFrom)
    .sort((a, b) => ms(b.startAt) - ms(a.startAt));
  const [gridRef, fill] = useFitRows<HTMLDivElement>(rows.length);
  const sortGetters = useMemo<Record<string, (r: Reservation) => WmSortValue>>(
    () => ({
      status: (r) => statusRank(r),
      when: (r) => ms(r.startAt),
      model: (r) => (vmap.get(r.vehicleId) ?? fallbackVehicle(r)).model,
      plate: (r) => (vmap.get(r.vehicleId) ?? fallbackVehicle(r)).plateNo,
      dest: (r) => (r.destination ?? '').trim(),
      purpose: (r) => (r.purpose ?? '').trim(),
    }),
    [vmap],
  );
  const { sorted: sortedRows, sort, toggle } = useWmSort(rows, sortGetters, { key: 'when', dir: 'desc' }, ['when']);
  const th = (k: string, label: string, cls = '') => (
    <WmSortTh k={k} sort={sort} onSort={toggle} className={cls}>
      {label}
    </WmSortTh>
  );

  const openNew = () => navigate(withMock('/reserve/new'));
  const openEdit = (r: Reservation) => navigate(withMock(`/reserve/new?edit=${encodeURIComponent(r.id)}`));
  const confirmCancel = async () => {
    if (!cancelling) return;
    setCancelBusy(true);
    setCancelError('');
    try {
      await cancelReservation(cancelling.id, employee.id);
      setCancelling(null);
      setToast(W.toastCancelled);
      load();
    } catch (err) {
      setCancelError(errorMessage(err, 'save'));
    } finally {
      setCancelBusy(false);
    }
  };
  const errorBand = error && (
    <div className="wm-notice danger" role="alert">
      {MSG.ERR_02}{' '}
      <button type="button" className="wm-btn-text" onClick={load}>
        {W.retry}
      </button>
    </div>
  );
  const overlays = (
    <>
      {cancelling && (
        <ConfirmSheet
          title={W.cancelTitle}
          body={`${whenText(cancelling)} ${cancelling.model} ${cancelling.plateNo}`}
          confirmLabel={W.cancelConfirm}
          cancelLabel={W.keep}
          busy={cancelBusy}
          error={cancelError}
          onConfirm={confirmCancel}
          onClose={() => {
            setCancelling(null);
            setCancelError('');
          }}
        />
      )}
      {toast && (
        <p className="wm-toast" role="status">
          {toast}
        </p>
      )}
    </>
  );

  if (wide) {
    return (
      <DriverShell className="wm-page wm-fit" tabs>
        <div className="wm-head">
          <h1>{W.reserve}</h1>
          <button type="button" className="wm-pbtn wm-pbtn-p" onClick={openNew}>
            <Plus size={18} strokeWidth={1.75} aria-hidden="true" />
            {W.newReservation}
          </button>
        </div>
        <div className="wm-toolbar">
          <WmMonthNav pc month={month} onChange={setMonth} max={shiftMonth(thisMonth(), 6)} />
          <span className="wm-pfield">{periodText(month)}</span>
        </div>
        {errorBand}
        {!error && (
        <div className="wm-grid-wrap" ref={gridRef}>
          <table className="wm-grid">
            <colgroup>
              <col style={{ width: 110 }} />
              <col style={{ width: 250 }} />
              <col style={{ width: 110 }} />
              <col style={{ width: 110 }} />
              <col style={{ width: 160 }} />
              <col style={{ width: 140 }} />
              <col />
              <col style={{ width: 120 }} />
            </colgroup>
            <thead>
              <tr>
                {th('status', W.colStatus, 'c')}
                {th('when', W.colWhen, 'dt')}
                {th('model', W.model)}
                {th('plate', W.plate)}
                {th('dest', W.destination)}
                {th('purpose', W.purpose)}
                <th>{W.colNote}</th>
                <th>
                  <span className="sr-only">{W.change}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((r) => {
                const v = vmap.get(r.vehicleId) ?? fallbackVehicle(r);
                const late = unreturnedBy(r, vmap.get(r.vehicleId));
                return (
                  <tr key={r.id}>
                    <td className="c">
                      <StatusWord r={r} />
                    </td>
                    <td className="dt">{whenText(r, ' ~ ')}</td>
                    <td className="k">
                      <span className="wm-vm">{v.model}</span>
                    </td>
                    <td>
                      <span className="wm-vp">{v.plateNo}</span>
                    </td>
                    <td>{r.destination}</td>
                    <td>{r.purpose ?? ''}</td>
                    <td>{late && <span className="why-w">{W.unreturned(late)}</span>}</td>
                    <td className="c">
                      {r.status === 'active' && ms(r.endAt) > now && (
                        <span className="acts">
                          <button type="button" className="lnk" onClick={() => openEdit(r)} aria-label={`${whenText(r)} ${W.change}`}>
                            {W.change}
                          </button>
                          <button type="button" className="lnk muted" onClick={() => setCancelling(r)} aria-label={`${whenText(r)} ${W.cancel}`}>
                            {W.cancel}
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              <FillRows count={fill} cols={8} />
            </tbody>
          </table>
        </div>
        )}
        {modal && (
          <ReserveFormModal
            employee={employee}
            editId={modal.editId}
            initialCar={modal.car}
            initialDate={modal.date}
            onClose={() => navigate(withMock('/reserve'))}
            onDone={(t) => navigate(withMock('/reserve'), { state: { toast: t } })}
          />
        )}
        {overlays}
      </DriverShell>
    );
  }

  return (
    <DriverShell className="wm-page" tabs>
      <h1 className="wm-title">{W.reserve}</h1>
      {errorBand}
      {!error && (
      <>
      <section aria-labelledby="rl-up">
        <div className="wm-sec-head">
          <h2 id="rl-up">{W.upcoming}</h2>
        </div>
        <div className="wm-panel">
          {loading ? (
            <p className="wm-empty" role="status">
              {W.loading}
            </p>
          ) : upcoming.length === 0 ? (
            <p className="wm-empty">{W.noUpcoming}</p>
          ) : (
            upcoming.map((r) => {
              const v = vmap.get(r.vehicleId) ?? fallbackVehicle(r);
              const late = unreturnedBy(r, vmap.get(r.vehicleId));
              const editable = r.status === 'active';
              return (
                <div key={r.id} className="wm-li">
                  <CarImg model={v.model} category={v.category} />
                  <div className="wm-li-main">
                    <p className="wm-l1">{whenText(r)}</p>
                    <p className="wm-l2">
                      <WmCarName model={v.model} plate={v.plateNo} />
                      {r.destination && <> · {r.destination}</>}
                    </p>
                    {late && <p className="wm-todo">{W.unreturned(late)}</p>}
                    {editable && (
                      <div className="wm-acts" style={{ marginTop: 4 }}>
                        <button type="button" className="wm-btn-text" onClick={() => openEdit(r)} aria-label={`${whenText(r)} ${W.change}`}>
                          {W.change}
                        </button>
                        <button type="button" className="wm-btn-text muted" onClick={() => setCancelling(r)} aria-label={`${whenText(r)} ${W.cancel}`}>
                          {W.cancel}
                        </button>
                      </div>
                    )}
                  </div>
                  {r.status === 'in_use' && <span className="wm-li-val muted">{W.inUse}</span>}
                </div>
              );
            })
          )}
        </div>
      </section>

      <button type="button" className="wm-btn wm-btn-primary wm-btn-block" style={{ marginTop: 16 }} onClick={openNew}>
        <Plus size={22} strokeWidth={1.75} aria-hidden="true" />
        {W.newReservation}
      </button>

      <section className="wm-sec" style={{ marginTop: 16 }} aria-labelledby="rl-past">
        <div className="wm-sec-head">
          <h2 id="rl-past">{W.past}</h2>
          <WmMonthNav compact month={pastMonth} onChange={setPastMonth} />
        </div>
        <div className="wm-panel">
          {loading ? (
            <p className="wm-empty" role="status">
              {W.loading}
            </p>
          ) : past.length === 0 ? (
            <p className="wm-empty">{W.noPast}</p>
          ) : (
            past.map((r) => {
              const v = vmap.get(r.vehicleId) ?? fallbackVehicle(r);
              const cancelled = r.status === 'cancelled' || r.status === 'cancelled_by_admin';
              return (
                <div key={r.id} className="wm-li">
                  <CarImg model={v.model} category={v.category} />
                  <div className="wm-li-main">
                    <p className="wm-l1">{whenText(r)}</p>
                    <p className="wm-l2">
                      <WmCarName model={v.model} plate={v.plateNo} />
                      {r.destination && <> · {r.destination}</>}
                    </p>
                  </div>
                  {cancelled && (
                    <span className="wm-badge" style={{ alignSelf: 'center' }}>
                      {W.stCancelled}
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
      </>
      )}
      {overlays}
    </DriverShell>
  );
}

/** 상태 칸 정렬 순서: 반납 지연 · 운행 중 · 예정 · 미출발 · 반납 · 취소 */
function statusRank(r: Reservation): number {
  if (r.status === 'in_use') return isOverdue(r) ? 0 : 1;
  if (r.status === 'active') return ms(r.endAt) <= Date.now() ? 3 : 2;
  if (r.status === 'returned') return 4;
  return 5;
}

function StatusWord({ r }: { r: Reservation }) {
  if (r.status === 'in_use' && isOverdue(r))
    return (
      <span className="wm-st wm-st-late">
        <i />
        {W.stLate}
      </span>
    );
  if (r.status === 'active' && ms(r.endAt) <= Date.now())
    return (
      <span className="wm-st wm-st-off off">
        <i />
        {W.stNoShow}
      </span>
    );
  switch (r.status) {
    case 'active':
      return (
        <span className="wm-st wm-st-plan">
          <i />
          {W.stPlan}
        </span>
      );
    case 'in_use':
      return (
        <span className="wm-st wm-st-run">
          <i />
          {W.stRun}
        </span>
      );
    case 'returned':
      return (
        <span className="wm-st wm-st-ret off">
          <i />
          {W.stReturned}
        </span>
      );
    default:
      return (
        <span className="wm-st wm-st-off off">
          <i />
          {W.stCancelled}
        </span>
      );
  }
}
