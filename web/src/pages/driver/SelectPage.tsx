// SCR-D02 차 선택(mockups/work-site-m m2-select). 예약한 차 · 탈 수 있는 차 · 탈 수 없는 차 · 개인차량 → [다음] = 출발 사진 화면.
import { CarImg } from '../../components/CarImg';
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { listReservations, listVehicles } from '../../api/client';
import { isInProgress, lastVehicleId, loadDraft, rememberEmployee } from '../../api/draft';
import type { Employee, Reservation, Vehicle } from '../../api/types';
import { kstDay } from '../../api/flow';
import { todayKst } from '../../components/flow';
import { MSG } from '../../messages';
import { PersonalVehicleGroup } from '../more/PersonalVehicleGroup';
import { DmAppBar, DmBand, DmBar, DmCarName, DmLoading, DmShell } from './dm';
import { inspectionExpired, rangeText, usableReservations } from './dmLogic';
import { currentEmployee, withMock } from './shared';
import { saveStartNav, type StartNav } from './startNav';

const M = MSG.DM;

export function SelectPage() {
  const who = currentEmployee();
  if (!who) return <Navigate to={withMock('/login')} replace />;
  if (isInProgress(loadDraft())) return <Navigate to={withMock('/')} replace />;
  return <SelectScreen who={who} />;
}

/** 지금 탈 수 있는 내 예약: 홈 [운행 시작]과 같은 규칙(dmLogic usableReservations) */
const myUsableReservations = usableReservations;

function SelectScreen({ who }: { who: Employee }) {
  const navigate = useNavigate();
  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setError('');
    Promise.all([listVehicles(), listReservations({ employeeId: who.id }).catch(() => [] as Reservation[])])
      .then(([vs, rs]) => {
        if (!alive) return;
        const mine = vs.filter((v) => !v.deletedAt && (v.kind === 'corporate' || v.ownerEmployeeId === who.id));
        setVehicles(mine);
        setReservations(rs);
        const usable = (v?: Vehicle) => !!v && v.status !== 'maintenance' && !inspectionExpired(v) && (!v.openTrip || v.openTrip.employeeId === who.id);
        const rsv = myUsableReservations(rs, Date.now()).find((r) => usable(mine.find((v) => v.id === r.vehicleId)));
        const recent = mine.find((v) => v.id === lastVehicleId());
        setPicked((cur) => cur ?? rsv?.vehicleId ?? (usable(recent) ? recent!.id : null));
      })
      .catch(() => alive && setError(MSG.ERR_02));
    return () => {
      alive = false;
    };
  }, [who.id, reload]);

  const now = Date.now();
  const rsvByCar = useMemo(() => {
    const map = new Map<string, Reservation>();
    for (const r of myUsableReservations(reservations, now)) if (!map.has(r.vehicleId)) map.set(r.vehicleId, r);
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservations]);

  const blockedWhy = (v: Vehicle): string | null => {
    if (v.status === 'maintenance') return M.maintenance;
    if (inspectionExpired(v)) return M.inspectionExpired;
    if (v.openTrip && v.openTrip.employeeId !== who.id) return M.inUseBy(v.openTrip.employeeName);
    return null;
  };
  const corp = (vehicles ?? []).filter((v) => v.kind === 'corporate');
  const reserved = corp.filter((v) => rsvByCar.has(v.id) && !blockedWhy(v));
  const usable = corp.filter((v) => !rsvByCar.has(v.id) && !blockedWhy(v));
  const blocked = corp.filter((v) => blockedWhy(v));
  const personal = (vehicles ?? []).filter((v) => v.kind === 'personal');

  const go = () => {
    const v = vehicles?.find((x) => x.id === picked);
    if (!v) return;
    const rsv = rsvByCar.get(v.id) ?? null;
    const nav: StartNav = {
      vehicleId: v.id,
      returnDate: rsv ? kstDay(Math.max(Date.parse(rsv.endAt), Date.now())) : todayKst(),
      projectCode: rsv?.projectCode ?? '',
      projectName: rsv?.projectName ?? '',
      reservationId: rsv?.id ?? null,
      usage: rsv?.usage ?? 'general',
    };
    rememberEmployee(who);
    saveStartNav(nav);
    navigate(withMock('/driver/start'), { state: { ...nav, vehicle: v } });
  };

  const row = (v: Vehicle, sub?: string) => {
    const on = v.id === picked;
    return (
      <button key={v.id} type="button" className={`dm-li${on ? ' sel' : ''}`} role="radio" aria-checked={on} onClick={() => setPicked(v.id)}>
        <span className={`dm-radio${on ? ' on' : ''}`} aria-hidden="true" />
        <CarImg model={v.model} />
        <div className="dm-li-main">
          <p className="dm-l1">
            <DmCarName model={v.model} plate={v.plateNo} />
          </p>
          {sub && <p className="dm-l3 dm-num">{sub}</p>}
        </div>
      </button>
    );
  };

  return (
    <DmShell bar>
      <DmAppBar title={M.selectTitle} onBack={() => navigate(withMock('/'))} />
      {error && <DmBand tone="danger" text={error} onRetry={() => setReload((n) => n + 1)} />}
      {!vehicles ? (
        !error && <DmLoading />
      ) : (
        <div role="radiogroup" aria-label={M.selectTitle}>
          {reserved.length > 0 && (
            <>
              <p className="dm-group-k" style={{ marginTop: 4 }}>
                {M.reservedCar}
              </p>
              <div className="dm-panel">
                {reserved.map((v) => {
                  const r = rsvByCar.get(v.id)!;
                  return row(v, rangeText(r.startAt, r.endAt));
                })}
              </div>
            </>
          )}
          <p className="dm-group-k">{M.usableCars}</p>
          {usable.length > 0 ? <div className="dm-panel">{usable.map((v) => row(v))}</div> : <p className="dm-l3">{M.noCar}</p>}
          {blocked.length > 0 && (
            <>
              <p className="dm-group-k">{M.unusableCars}</p>
              <div className="dm-panel">
                {blocked.map((v) => (
                  <div key={v.id} className="dm-li off" role="radio" aria-checked={false} aria-disabled="true">
                    <CarImg model={v.model} />
                    <div className="dm-li-main">
                      <p className="dm-l1">
                        <DmCarName model={v.model} plate={v.plateNo} />
                      </p>
                      <p className="dm-why">{blockedWhy(v)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          <PersonalVehicleGroup vehicles={personal} selectedId={picked} onSelect={(v) => setPicked(v.id)} />
        </div>
      )}
      <DmBar>
        <button type="button" className="dm-btn dm-btn-primary" onClick={go} disabled={!picked}>
          {M.next}
        </button>
      </DmBar>
    </DmShell>
  );
}
