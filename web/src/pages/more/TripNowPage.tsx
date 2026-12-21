// SCR-D04 운행 중(/driver/trip, mockups/work-site-m m4-trip).
// 운행 카드(출발 · 반납 예정, 출발값 · 경로) → 운행 중 추가(경유지 추가 · 주유 영수증 추가) → 운행 취소. 아래 [도착 기록하기].
// 경유지·주유는 바뀔 때마다 patchTripDriver로 바로 저장한다.
import { ChevronRight, Fuel as FuelIcon, MapPin } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { cancelTrip, errorMessage, findOpenTrip, listReservations, listVehicles } from '../../api/client';
import { clearDraft, draftFromTrip, isInProgress, loadDraft, saveDraft } from '../../api/draft';
import type { Employee, Reservation, Trip } from '../../api/types';
import { fuelList, patchTripDriver, stopList, v2ErrorMessage } from '../../api/flow';
import { km } from '../../format';
import { MSG } from '../../messages';
import { DmAppBar, DmBand, DmBar, DmCarHead, DmLoading, DmSheet, DmShell, DmTextField } from '../driver/dm';
import { MAX_STOPS, fuelTotals, mdHmText, mdOfDayText, nextReceiptIndex, routeText } from '../driver/dmLogic';
import { ReceiptList, ReceiptOne, ReceiptPickSheet } from '../driver/DmReceipts';
import { currentEmployee, withMock } from '../driver/shared';
import { FuelSync } from './fuelSync';
import { fuelMissingAmountIndex, useReceiptBatch } from './useReceiptReading';

const M = MSG.DM;
const CHEV = <ChevronRight className="dm-chev" size={20} strokeWidth={1.75} aria-hidden="true" />;

export function TripNowPage() {
  const employee = currentEmployee();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [rsv, setRsv] = useState<Reservation | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'none' | 'error'>('loading');

  const load = useCallback(() => {
    if (!employee) return;
    setState('loading');
    Promise.all([findOpenTrip(employee.id), listVehicles().catch(() => []), listReservations({ employeeId: employee.id }).catch(() => [] as Reservation[])])
      .then(([t, vehicles, rs]) => {
        if (!t) {
          setState('none');
          return;
        }
        setTrip(t);
        setRsv(t.reservationId ? (rs.find((r) => r.id === t.reservationId) ?? null) : null);
        setState('ok');
        const d = loadDraft();
        if (!isInProgress(d) || d.tripId !== t.id) saveDraft(draftFromTrip(t, vehicles.find((v) => v.id === t.vehicleId), employee));
      })
      .catch(() => setState('error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!employee) return <Navigate to={withMock('/login')} replace />;
  if (state === 'none') return <Navigate to={withMock('/')} replace />;
  if (state !== 'ok' || !trip) {
    return (
      <DmShell>
        <DmAppBar title={M.tripTitle} onBack={() => history.back()} />
        {state === 'error' ? <DmBand tone="danger" text={MSG.ERR_02} onRetry={load} /> : <DmLoading />}
      </DmShell>
    );
  }
  return <TripNowScreen trip={trip} rsv={rsv} onTrip={setTrip} employee={employee} />;
}

type View = 'main' | 'one' | 'list';

function TripNowScreen({ trip, rsv, onTrip, employee }: { trip: Trip; rsv: Reservation | null; onTrip: (t: Trip) => void; employee: Employee }) {
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<'stop' | 'receipt' | 'cancel' | null>(null);
  const [view, setView] = useState<View>('main');
  const [rcpAt, setRcpAt] = useState(0);
  const [stopText, setStopText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ message: string; retry: (() => void) | null } | null>(null);
  const [sheetError, setSheetError] = useState('');

  const [fuelSeq, setFuelSeq] = useState(0);
  const [rcpTried, setRcpTried] = useState(false);
  const batch = useReceiptBatch({
    vehicleId: trip.vehicleId,
    vehicleKind: trip.kind,
    initialFuels: fuelList(trip),
    onFuelsChange: () => {
      syncRef.current?.changed();
      setFuelSeq((n) => n + 1);
    },
  });
  const batchRef = useRef(batch);
  batchRef.current = batch;
  const onTripRef = useRef(onTrip);
  onTripRef.current = onTrip;
  // 주유 바로 저장(fuelSync.ts): 바뀐 내용은 한 번만 자동, 실패하면 [다시 시도]까지 기다린다
  const syncRef = useRef<FuelSync | null>(null);
  if (!syncRef.current) {
    syncRef.current = new FuelSync({
      toFuels: () => batchRef.current.toFuels(),
      missingIndex: () => fuelMissingAmountIndex(batchRef.current.entries),
      send: async (fuels) => {
        setBusy(true);
        try {
          onTripRef.current(await patchTripDriver(trip.id, { employeeId: employee.id, fuels }));
        } finally {
          setBusy(false);
        }
      },
    });
  }

  const syncFuels = useCallback(async (force: boolean) => {
    const sync = syncRef.current!;
    const r = force ? await sync.retry() : await sync.auto();
    if (r.kind === 'sent') setFailed(null);
    else if (r.kind === 'failed') setFailed({ message: v2ErrorMessage(r.error) ?? errorMessage(r.error, 'save'), retry: () => void syncFuels(true) });
    else if (r.kind === 'missingAmount') setFailed({ message: M.amountNeeded, retry: null });
  }, []);

  // 영수증 확인 화면을 떠날 때와 읽기가 끝났을 때 저장(바뀐 내용만 한 번)
  useEffect(() => {
    if (view === 'main' && !batch.busy) void syncFuels(false);
  }, [view, batch.busy, fuelSeq, syncFuels]);

  const stops = stopList(trip);
  const addStop = async () => {
    const text = stopText.trim();
    if (!text || busy || stops.length >= MAX_STOPS) return;
    setBusy(true);
    setSheetError('');
    try {
      onTrip(await patchTripDriver(trip.id, { employeeId: employee.id, stops: [...stops, text] }));
      setStopText('');
      setSheet(null);
    } catch (err) {
      setSheetError(v2ErrorMessage(err) ?? errorMessage(err, 'save'));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    setSheetError('');
    try {
      await cancelTrip(trip.id, employee.id);
      clearDraft();
      navigate(withMock('/'), { replace: true });
    } catch (err) {
      setSheetError(errorMessage(err, 'save'));
      setBusy(false);
    }
  };

  const entries = batch.entries;
  const cur = view === 'one' ? entries[rcpAt] : undefined;
  useEffect(() => {
    if (view === 'one' && !cur) setView(entries.length > 0 ? 'list' : 'main');
  }, [view, cur, entries.length]);
  // 다른 영수증으로 넘어가면 칸 오류를 지운다
  useEffect(() => setRcpTried(false), [cur?.id]);

  if (view !== 'main') {
    return (
      <DmShell bar>
        <DmAppBar title={M.addReceipt} onBack={() => setView(view === 'one' && entries.length > 0 ? 'list' : 'main')} />
        {cur ? (
          <ReceiptOne key={cur.id} batch={batch} entry={cur} index={rcpAt} total={entries.length} showErrors={rcpTried} onRemoved={() => setView(entries.length - 1 > 0 ? 'list' : 'main')} />
        ) : (
          <ReceiptList
            batch={batch}
            onEdit={(i) => {
              setRcpAt(i);
              setView('one');
            }}
            onMore={() => setSheet('receipt')}
          />
        )}
        <DmBar>
          <button
            type="button"
            className="dm-btn dm-btn-primary"
            onClick={() => {
              if (!cur) return setView('main');
              // 주유량만 있고 금액이 비면 넘어가지 않고 금액 칸 아래에 알린다(서버가 받지 않는 값)
              if (fuelMissingAmountIndex([cur]) === 0) return setRcpTried(true);
              setRcpTried(false);
              const n = nextReceiptIndex(entries.length, rcpAt);
              if (n == null) setView('list');
              else setRcpAt(n);
            }}
          >
            {cur && nextReceiptIndex(entries.length, rcpAt) != null ? M.nextReceipt : M.confirm}
          </button>
        </DmBar>
        {sheet === 'receipt' && (
          <ReceiptPickSheet
            batch={batch}
            onClose={() => setSheet(null)}
            onAdded={(first) => {
              setSheet(null);
              setRcpAt(first);
              setView('one');
            }}
          />
        )}
      </DmShell>
    );
  }

  const dest = (trip.destination || trip.suggestedDestination || rsv?.destination || '').trim();
  const line = [trip.startOdo != null ? `${km(trip.startOdo)}km` : '', routeText(trip.origin, [], dest)].filter(Boolean).join(' · ');
  const totals = fuelTotals(fuelList(trip));
  const fuelCount = fuelList(trip).length;

  return (
    <DmShell bar>
      <DmAppBar title={M.tripTitle} onBack={() => navigate(withMock('/'))} />
      {failed && <DmBand tone="danger" text={failed.message} onRetry={failed.retry ?? undefined} />}
      <section className="dm-panel dm-trip-card" aria-label={M.tripTitle}>
        <DmCarHead model={trip.model} plate={trip.plateNo} size="lg" />
        <div className="dm-facts">
          <div>
            <p className="dm-fact-k">{M.factStart}</p>
            <p className="dm-fact-v">{mdHmText(trip.startedAt)}</p>
          </div>
          <div>
            <p className="dm-fact-k">{M.factReturn}</p>
            <p className="dm-fact-v">{rsv ? mdHmText(rsv.endAt) : trip.returnDate ? mdOfDayText(trip.returnDate) : '-'}</p>
          </div>
        </div>
        {line && <p className="dm-l3 dm-card-note dm-num">{line}</p>}
      </section>

      <p className="dm-group-k">{M.addDuring}</p>
      <div className="dm-panel">
        <button
          type="button"
          className="dm-li"
          onClick={() => {
            setSheetError('');
            setSheet('stop');
          }}
          disabled={busy}
        >
          <span className="dm-ic-circle">
            <MapPin size={20} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="dm-li-main">
            <p className="dm-l1">{M.addStop}</p>
            {stops.length > 0 && <p className="dm-l3">{stops.join(' · ')}</p>}
          </div>
          {CHEV}
        </button>
        <button type="button" className="dm-li" onClick={() => (entries.length > 0 ? setView('list') : setSheet('receipt'))} disabled={busy}>
          <span className="dm-ic-circle">
            <FuelIcon size={20} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="dm-li-main">
            <p className="dm-l1">{M.addReceipt}</p>
            {fuelCount > 0 && <p className="dm-l3 dm-num">{M.fuelSum(fuelCount, totals.amount)}</p>}
          </div>
          {CHEV}
        </button>
      </div>
      <div className="dm-center" style={{ marginTop: 24 }}>
        <button
          type="button"
          className="dm-btn-text muted"
          onClick={() => {
            setSheetError('');
            setSheet('cancel');
          }}
          disabled={busy}
        >
          {M.cancelTrip}
        </button>
      </div>

      <DmBar>
        <button type="button" className="dm-btn dm-btn-primary" onClick={() => navigate(withMock('/driver/end'), { state: { trip } })} disabled={busy || batch.busy}>
          {batch.busy ? M.reading : M.endRecord}
        </button>
      </DmBar>

      {sheet === 'stop' && (
        <DmSheet title={M.addStop} onClose={() => setSheet(null)} busy={busy}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void addStop();
            }}
          >
            <div style={{ marginTop: 16 }}>
              <DmTextField label={M.stops} value={stopText} onChange={setStopText} placeholder={M.stops} autoFocus error={sheetError || (stops.length >= MAX_STOPS ? MSG.V2_30 : undefined)} />
            </div>
            <div className="dm-acts">
              <button type="submit" className="dm-btn dm-btn-primary" disabled={busy || !stopText.trim() || stops.length >= MAX_STOPS}>
                {M.add}
              </button>
            </div>
          </form>
        </DmSheet>
      )}
      {sheet === 'receipt' && (
        <ReceiptPickSheet
          batch={batch}
          onClose={() => setSheet(null)}
          onAdded={(first) => {
            setSheet(null);
            setRcpAt(first);
            setView('one');
          }}
        />
      )}
      {sheet === 'cancel' && (
        <DmSheet title={MSG.RSN_01_TITLE} onClose={() => setSheet(null)} busy={busy}>
          <p className="dm-body">{MSG.RSN_01_BODY}</p>
          {sheetError && <p className="dm-field-error">{sheetError}</p>}
          <div className="dm-acts">
            <button type="button" className="dm-btn dm-btn-sec" onClick={() => setSheet(null)} disabled={busy}>
              {M.keepTrip}
            </button>
            <button type="button" className="dm-btn dm-btn-primary" onClick={() => void cancel()} disabled={busy}>
              {M.cancelTrip}
            </button>
          </div>
        </DmSheet>
      )}
    </DmShell>
  );
}
