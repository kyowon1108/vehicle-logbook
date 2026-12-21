// SCR-D01 홈 "지금 할 일"(mockups/work-site-m m1-home-trip, m1b-home-idle).
// 큰 문장 한 줄("~중입니다") → 차 그림 운행 카드 + 큰 버튼 → 할 일(담당자 요청, 미입력 기록) → 다음 예약. 월 요약 없음.
import { CarImg } from '../../components/CarImg';
import { ChevronRight, ClipboardList, MessageSquareText } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { cancelTrip, errorMessage, findOpenTrip, listReservations, listTrips, listVehicles } from '../../api/client';
import { clearDraft, draftFromTrip, rememberEmployee, saveDraft } from '../../api/draft';
import type { Employee, OrganizeList, RecordRequest, RecordRequestItem, Reservation, Trip, Vehicle } from '../../api/types';
import { kstDay, listOrganize, listRecordRequests } from '../../api/flow';
import { MSG } from '../../messages';
import { isOverdue, isUnreservedReturnOverdue } from '../../format';
import { DmBand, DmCarHead, DmCarName, DmSheet, DmShell } from './dm';
import { isAway, isMissingRecord, josaRo, mdDay, mdHmText, mdOfDayText, nextReservation, notReturnedBy, rangeText, requestTodoText, reservedTarget } from './dmLogic';
import { currentEmployee, withMock } from './shared';
import { saveStartNav, type StartNav } from './startNav';

const M = MSG.DM;
/** 요청 항목 하나의 열쇠: 운행, 예약, 또는 기록 없는 구간(앞~뒤 운행) */
const reqKey = (it: RecordRequestItem) => it.tripId || (it.reservationId ? `r:${it.reservationId}` : `g:${it.afterTripId ?? ''}~${it.beforeTripId ?? ''}`);
const CHEV = <ChevronRight className="dm-chev" size={20} strokeWidth={1.75} aria-hidden="true" />;

export function HomePage() {
  const who = currentEmployee();
  if (!who) return <Navigate to={withMock('/login')} replace />;
  return <HomeScreen who={who} />;
}

function HomeScreen({ who }: { who: Employee }) {
  const navigate = useNavigate();
  const [openTrip, setOpenTrip] = useState<Trip | null | undefined>(undefined);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [organize, setOrganize] = useState<OrganizeList | null>(null);
  const [requests, setRequests] = useState<RecordRequest[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const seqRef = useRef(0);
  const location = useLocation();
  const [toast, setToast] = useState(() => (location.state as { toast?: string } | null)?.toast ?? '');

  useEffect(() => {
    if (!toast) return;
    window.history.replaceState({ ...window.history.state, usr: null }, '');
    const t = window.setTimeout(() => setToast(''), 3000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const load = useCallback(() => {
    const seq = ++seqRef.current;
    const live = () => seq === seqRef.current;
    setError('');
    const vehP = listVehicles().then((vs) => {
      if (live()) setVehicles(vs);
      return vs;
    });
    Promise.all([
      vehP,
      Promise.all([findOpenTrip(who.id), vehP]).then(([t, vs]) => {
        if (!live()) return;
        setOpenTrip(t);
        if (t) saveDraft(draftFromTrip(t, vs.find((v) => v.id === t.vehicleId), who));
        else clearDraft();
      }),
      listOrganize(who.id).then((o) => live() && setOrganize(o)),
      listRecordRequests(who.id)
        .then((r) => live() && setRequests(r.requests ?? []))
        .catch(() => live() && setRequests([])),
      listTrips({ employeeId: who.id }).then((all) => live() && setTrips(all)),
      listReservations({ employeeId: who.id }).then((list) => live() && setReservations(list)),
    ]).catch(() => live() && setError(MSG.ERR_02));
  }, [who]);

  useEffect(() => {
    load();
  }, [load]);

  const target = useMemo(() => (openTrip === null ? reservedTarget(reservations, vehicles, now) : null), [openTrip, reservations, vehicles, now]);
  const tripRsv = useMemo(() => (openTrip?.reservationId ? reservations.find((r) => r.id === openTrip.reservationId) ?? null : null), [openTrip, reservations]);
  const next = useMemo(
    () => nextReservation(reservations, now, target?.reservation.id ?? openTrip?.reservationId ?? null),
    [reservations, now, target, openTrip],
  );

  const startTrip = () => {
    if (!target) {
      navigate(withMock('/driver'));
      return;
    }
    const { vehicle, reservation } = target;
    const nav: StartNav = {
      vehicleId: vehicle.id,
      returnDate: kstDay(Math.max(Date.parse(reservation.endAt), Date.now())),
      projectCode: reservation.projectCode ?? '',
      projectName: reservation.projectName ?? '',
      reservationId: reservation.id,
      usage: reservation.usage ?? 'general',
    };
    rememberEmployee(who);
    saveStartNav(nav);
    navigate(withMock('/driver/start'), { state: { ...nav, vehicle } });
  };

  const endRecord = () => {
    if (!openTrip) return;
    navigate(withMock('/driver/end'), { state: { trip: openTrip, vehicle: vehicles.find((v) => v.id === openTrip.vehicleId) ?? null } });
  };

  // 담당자 요청: 같은 운행(예약)은 한 번만, 서버가 해결로 본 항목은 뺀다
  const reqItems = useMemo(() => {
    const seen = new Set<string>();
    const out: { item: RecordRequestItem; note: string }[] = [];
    for (const r of requests)
      for (const it of r.items) {
        const key = reqKey(it);
        if (it.resolved || seen.has(key)) continue;
        seen.add(key);
        out.push({ item: it, note: (r.note ?? '').trim() });
      }
    return out;
  }, [requests]);
  const pending = useMemo(() => (organize?.pending ?? []).filter(isMissingRecord), [organize]);
  const supplement = organize?.supplement ?? [];
  const tripById = useMemo(() => new Map([...trips, ...pending, ...supplement].map((t) => [t.id, t])), [trips, pending, supplement]);

  /** 요청 한 건을 그 자리에서 처리할 화면: 반납 요청(열린 운행)은 도착 기록, 예약 확인은 예약, 보완은 채우기, 나머지는 그 운행 한 건 수정 */
  const reqTarget = (it: RecordRequestItem): { to: string; state?: unknown } => {
    if (it.kind === 'gap_fill') return { to: withMock(`/driver/tidy?gap=${encodeURIComponent(`${it.afterTripId ?? ''}~${it.beforeTripId ?? ''}`)}`) };
    if (it.kind === 'reservation_check' && it.reservationId) return { to: withMock(`/reserve/${it.reservationId}`) };
    if (openTrip?.id === it.tripId) return { to: withMock('/driver/end'), state: { trip: openTrip, vehicle: vehicles.find((v) => v.id === openTrip.vehicleId) ?? null } };
    if (it.kind === 'supplement' || supplement.some((x) => x.id === it.tripId)) return { to: withMock(`/my/trips/${it.tripId}/fill`) };
    return { to: withMock(`/driver/tidy?trip=${encodeURIComponent(it.tripId)}`), state: { back: '/' } };
  };
  /** 날짜·차는 한 번만: "12.20(일) 쏘나타" */
  const reqHead = (it: RecordRequestItem) => {
    if (it.kind === 'gap_fill') {
      const car = vehicles.find((v) => v.id === it.vehicleId)?.model ?? '';
      const md = (v: string) => kstDay(Date.parse(v)).slice(5).replace('-', '.');
      const a = it.from ? md(it.from) : '';
      const b = it.to ? md(it.to) : '';
      return `${b && b !== a ? `${a}~${b}` : a} ${car}`.trim();
    }
    const t = tripById.get(it.tripId);
    if (t) return `${mdDay(t.startedAt)} ${t.model}`;
    const r = it.reservationId ? reservations.find((x) => x.id === it.reservationId) : null;
    return r ? `${mdDay(r.startAt)} ${r.model}` : '';
  };
  const daysLine = (list: Trip[]) =>
    list
      .slice(0, 3)
      .map((t) => mdDay(t.endedAt ?? t.startedAt))
      .join(' · ');

  // 반납 예정이 지났는지: 예약이 있으면 예약 끝 + 30분, 없으면 반납일이 지남(배차 시간표의 반납 지연과 같은 셈)
  const late =
    !!openTrip && openTrip.kind !== 'personal' && (tripRsv ? isOverdue(tripRsv, now) : !!openTrip.returnDate && isUnreservedReturnOverdue(openTrip.returnDate, now));

  const lead = (() => {
    if (openTrip && late) {
      return (
        <>
          <em>{openTrip.model}</em> {M.leadLateTail}
        </>
      );
    }
    if (openTrip) {
      const dest = (openTrip.destination || openTrip.suggestedDestination || tripRsv?.destination || '').trim();
      return (
        <>
          <em>{openTrip.model}</em>
          {josaRo(openTrip.model)}{' '}
          {dest ? (
            <>
              {/* "오창 / 공장"처럼 장소 이름 가운데서 줄이 바뀌지 않게 한 덩어리로 */}
              <span className="dm-keep">{dest}</span> {M.leadDrivingRest(isAway(openTrip))}
            </>
          ) : (
            M.leadDrivingTail('', false)
          )}
        </>
      );
    }
    if (target) {
      return (
        <>
          <em>{target.vehicle.model}</em> {M.leadWaitTail}
        </>
      );
    }
    return M.leadIdle;
  })();

  const returnText = (t: Trip) => (tripRsv ? mdHmText(tripRsv.endAt) : t.returnDate ? mdOfDayText(t.returnDate) : '-');
  const stale = !!openTrip?.checks?.some((c) => c.code === 'OPEN_TOO_LONG');
  // "도착을 기록하거나 운행을 취소해 주세요" 아래에는 두 버튼을 다 둔다(운행 중 화면의 운행 취소와 같은 확인 창)
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const doCancel = async () => {
    if (!openTrip || cancelBusy) return;
    setCancelBusy(true);
    setCancelError('');
    try {
      await cancelTrip(openTrip.id, who.id);
      clearDraft();
      setCancelOpen(false);
      load();
    } catch (err) {
      setCancelError(errorMessage(err, 'save'));
    } finally {
      setCancelBusy(false);
    }
  };

  return (
    <DmShell tabs>
      <header className="dm-top">
        <p className="dm-who">
          <b>{who.name}</b>
          <span>{who.department}</span>
        </p>
        <Link to={withMock('/login')} className="dm-btn-text muted">
          {M.signOut}
        </Link>
      </header>

      {error && <DmBand tone="danger" text={error} onRetry={load} />}

      {!error && openTrip !== undefined && (
        <>
          <div className="dm-lead">
            <h1>{lead}</h1>
            <img className="dm-mascot" src="/mascot/home.png" alt="" />
          </div>

          {openTrip ? (
            <section className="dm-panel dm-trip-card" aria-label={M.tripTitle}>
              <Link to={withMock('/driver/trip')} className="dm-car-link" aria-label={`${openTrip.model} ${openTrip.plateNo} ${M.tripTitle}`}>
                <DmCarHead model={openTrip.model} plate={openTrip.plateNo} size="lg" />
              </Link>
              <div className="dm-facts">
                <div>
                  <p className="dm-fact-k">{M.factStart}</p>
                  <p className="dm-fact-v">{mdHmText(openTrip.startedAt)}</p>
                </div>
                {openTrip.kind !== 'personal' && (
                  <div>
                    <p className="dm-fact-k">{M.factReturn}</p>
                    <p className="dm-fact-v">{returnText(openTrip)}</p>
                  </div>
                )}
              </div>
              {(stale || late) && <p className="dm-todo dm-card-note">{MSG.HOME_02}</p>}
              <button type="button" className="dm-btn dm-btn-primary dm-btn-block" onClick={endRecord}>
                {M.endRecord}
              </button>
              {(stale || late) && (
                <div className="dm-center" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="dm-btn-text muted"
                    onClick={() => {
                      setCancelError('');
                      setCancelOpen(true);
                    }}
                  >
                    {M.cancelTrip}
                  </button>
                </div>
              )}
            </section>
          ) : target ? (
            <section className="dm-panel dm-trip-card" aria-label={M.reservedCar}>
              <DmCarHead model={target.vehicle.model} plate={target.vehicle.plateNo} size="lg" />
              <div className="dm-facts">
                <div>
                  <p className="dm-fact-k">{M.factReserved}</p>
                  <p className="dm-fact-v">{mdHmText(target.reservation.startAt)}</p>
                </div>
                <div>
                  <p className="dm-fact-k">{M.factReturn}</p>
                  <p className="dm-fact-v">{mdHmText(target.reservation.endAt)}</p>
                </div>
              </div>
              {target.reservation.destination && <p className="dm-l3 dm-card-note">{M.destLine(target.reservation.destination)}</p>}
              <button type="button" className="dm-btn dm-btn-primary dm-btn-block" onClick={startTrip}>
                {M.startTrip}
              </button>
            </section>
          ) : (
            <button type="button" className="dm-btn dm-btn-primary dm-btn-block" onClick={startTrip}>
              {M.startTrip}
            </button>
          )}
        </>
      )}

      {!error && (reqItems.length > 0 || pending.length > 0 || supplement.length > 0) && (
        <section className="dm-sec">
          <div className="dm-sec-head">
            <h2>{M.todo}</h2>
          </div>
          <div className="dm-panel">
            {reqItems.slice(0, 3).map(({ item }) => {
              const target = reqTarget(item);
              const head = reqHead(item);
              return (
                <Link key={reqKey(item)} className="dm-li" to={target.to} state={target.state}>
                  <span className="dm-ic-circle warn">
                    <MessageSquareText size={20} strokeWidth={1.75} aria-hidden="true" />
                  </span>
                  <div className="dm-li-main">
                    <p className="dm-l1">{requestTodoText(item.kind)}</p>
                    <p className="dm-l2 dm-num">{head ? `${M.request} · ${head}` : M.request}</p>
                  </div>
                  {CHEV}
                </Link>
              );
            })}
            {pending.length > 0 && (
              <Link className="dm-li" to={withMock('/driver/tidy')}>
                <span className="dm-ic-circle">
                  <ClipboardList size={20} strokeWidth={1.75} aria-hidden="true" />
                </span>
                <div className="dm-li-main">
                  <p className="dm-l1">{M.missing}</p>
                  <p className="dm-l2 dm-num">{daysLine(pending)}</p>
                </div>
                <span className="dm-count">{pending.length}</span>
                {CHEV}
              </Link>
            )}
            {supplement.length > 0 && (
              <Link className="dm-li" to={withMock(`/my/trips/${supplement[0].id}/fill`)}>
                <span className="dm-ic-circle">
                  <ClipboardList size={20} strokeWidth={1.75} aria-hidden="true" />
                </span>
                <div className="dm-li-main">
                  <p className="dm-l1">{M.supplement}</p>
                  <p className="dm-l2 dm-num">{daysLine(supplement)}</p>
                </div>
                <span className="dm-count">{supplement.length}</span>
                {CHEV}
              </Link>
            )}
          </div>
        </section>
      )}

      {!error && next && (
        <section className="dm-sec">
          <div className="dm-sec-head">
            <h2>{M.nextRsv}</h2>
          </div>
          <div className="dm-panel">
            <Link className="dm-li" to={withMock(`/reserve/${next.id}`)}>
              <CarImg model={next.model} />
              <div className="dm-li-main">
                <p className="dm-l1 dm-num">{rangeText(next.startAt, next.endAt)}</p>
                <p className="dm-l2">
                  <DmCarName model={next.model} plate={next.plateNo} />
                  {next.destination ? ` · ${next.destination}` : ''}
                </p>
                {(() => {
                  const name = notReturnedBy(next, vehicles.find((v) => v.id === next.vehicleId), who.id);
                  return name ? <p className="dm-todo">{M.notReturned(name)}</p> : null;
                })()}
              </div>
              {CHEV}
            </Link>
          </div>
        </section>
      )}
      {cancelOpen && (
        <DmSheet title={MSG.RSN_01_TITLE} onClose={() => setCancelOpen(false)} busy={cancelBusy}>
          <p className="dm-body">{MSG.RSN_01_BODY}</p>
          {cancelError && <p className="dm-field-error">{cancelError}</p>}
          <div className="dm-acts">
            <button type="button" className="dm-btn dm-btn-sec" onClick={() => setCancelOpen(false)} disabled={cancelBusy}>
              {M.keepTrip}
            </button>
            <button type="button" className="dm-btn dm-btn-primary" onClick={() => void doCancel()} disabled={cancelBusy}>
              {M.cancelTrip}
            </button>
          </div>
        </DmSheet>
      )}
      {toast && (
        <p className="wm-toast" role="status">
          {toast}
        </p>
      )}
    </DmShell>
  );
}
