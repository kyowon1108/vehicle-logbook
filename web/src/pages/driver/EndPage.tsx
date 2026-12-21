// SCR-D05 도착(mockups/work-site-m m5-end-1-photo ~ m5-end-4-done). 단계: 1 사진(숫자 확인) → 2 어디 → 3 주유 → 완료 요약.
// 첫 단계만 X, 이후는 <. 2단계는 예약·운행 값을 기본값으로 채우고 [나중에 입력]이면 보내지 않는다(미입력 기록으로 남음).
// 3단계: 영수증을 한 장씩 "읽은 값 확인" → 모음 화면 [도착 완료]. 개인차량은 3단계가 통행료·주차비.
// 1단계에서 사진을 못 찍으면 "사진 없이 입력" → 숫자 + 사유(endPhotoMissingReason).
import { Check, Fuel as FuelIcon, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { endTrip, errorMessage, findOpenTrip, getAdminSettings, isApiError, listReservations, listVehicles } from '../../api/client';
import { clearDraft, expensePrefix } from '../../api/draft';
import type { Employee, Reservation, Trip, TripEndInput, Usage, Vehicle } from '../../api/types';
import { fuelList, stopList, useRequestId, v2ErrorMessage } from '../../api/flow';
import { odoNumber } from '../../components/flow';
import type { ProjectValue } from '../../components/ProjectCombobox';
import { FUTURE_SLACK_MS } from '../../components/TimeInput';
import { km, toKstIso } from '../../format';
import { MSG } from '../../messages';
import { PersonalCostStep, personalFuelCost } from '../more/PersonalCost';
import { fuelMissingAmountIndex, useReceiptBatch } from '../more/useReceiptReading';
import { DmAppBar, DmBand, DmBar, DmCarHead, DmLoading, DmRange, DmSeg, DmShell, DmSteps, DmTextField } from './dm';
import { DmDayTime, dayTimeMs, dayTimeOf } from './DmDayTime';
import { DmNoPhotoFields, DmNoPhotoLink, DmOdo } from './DmOdo';
import { DmProjectField } from './DmProject';
import { ReceiptList, ReceiptOne, ReceiptPickSheet } from './DmReceipts';
import { MAX_STOPS, TRIP_TYPES, fuelTotals, mdHmText, nextReceiptIndex, odoStepReady, photoTakenNote, purposeOf, rangeText, reservationPurpose, routeText, tripTypeOf, type TripType } from './dmLogic';
import { useOdoCapture } from './OdoCapture';
import { currentEmployee, photoFieldError, withMock } from './shared';
import { bindPendingEndPhoto, clearPendingOdoPhoto } from './startNav';

const M = MSG.DM;
const STEPS = 3;

export function EndPage() {
  const location = useLocation();
  const navState = location.state as { trip?: Trip; vehicle?: Vehicle | null } | null;
  const who = currentEmployee();
  const [trip, setTrip] = useState<Trip | null | undefined>(() => (navState?.trip && who && navState.trip.employeeId === who.id ? navState.trip : undefined));
  const [vehicle, setVehicle] = useState<Vehicle | null>(() => navState?.vehicle ?? null);
  const [rsv, setRsv] = useState<Reservation | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!who) return;
    let alive = true;
    setLoadError('');
    Promise.all([findOpenTrip(who.id), listVehicles(), listReservations({ employeeId: who.id }).catch(() => [] as Reservation[])])
      .then(([t, vs, rs]) => {
        if (!alive) return;
        setTrip((cur) => (cur && t && cur.id === t.id ? cur : t));
        setVehicle(t ? (vs.find((v) => v.id === t.vehicleId) ?? null) : null);
        setRsv(t?.reservationId ? (rs.find((r) => r.id === t.reservationId) ?? null) : null);
      })
      .catch(() => alive && setLoadError(MSG.ERR_02));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who?.id, reload]);

  if (!who) return <Navigate to={withMock('/login')} replace />;
  if (trip === null) return <Navigate to={withMock('/')} replace />;
  if (!trip) {
    return (
      <DmShell>
        <DmAppBar title={M.endTitle} close onBack={() => history.back()} />
        {loadError ? <DmBand tone="danger" text={loadError} onRetry={() => setReload((n) => n + 1)} /> : <DmLoading />}
      </DmShell>
    );
  }
  return <EndFlow trip={trip} vehicle={vehicle} rsv={rsv} who={who} />;
}

type FuelView = 'ask' | 'one' | 'list';

function EndFlow({ trip, vehicle, rsv, who }: { trip: Trip; vehicle: Vehicle | null; rsv: Reservation | null; who: Employee }) {
  const navigate = useNavigate();
  const cap = useOdoCapture({ vehicleId: trip.vehicleId, side: 'end' });
  const pickRef = useRef(cap.pick);
  pickRef.current = cap.pick;
  useEffect(() => bindPendingEndPhoto((f) => pickRef.current(f)), []);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [saved, setSaved] = useState<Trip | null>(null);
  const isPersonal = trip.kind === 'personal';

  // 2단계
  // 출발지 기본값: 출발 때 저장된 값, 비었으면 그 차(없으면 회사)가 가장 많이 출발한 곳(경유지를 출발지로 당겨 쓰지 않는다)
  const [origin, setOrigin] = useState(() => (trip.origin ?? '').trim() || (vehicle?.usualOrigin ?? '').trim());
  const [dest, setDest] = useState(() => (trip.destination ?? '').trim() || (trip.suggestedDestination ?? '').trim() || (rsv?.destination ?? '').trim());
  const [stops, setStops] = useState<string[]>(() => stopList(trip));
  const [usage, setUsage] = useState<Usage>(trip.usage === 'commute' ? 'commute' : 'general');
  const [purpose, setPurpose] = useState(() => purposeOf(trip) || reservationPurpose(rsv));
  const [project, setProject] = useState<ProjectValue | null>(() =>
    trip.projectCode || trip.projectName ? { code: trip.projectCode ?? '', name: trip.projectName ?? '' } : null,
  );
  const [whereSkipped, setWhereSkipped] = useState(false);
  // 예약이 늦게 오면(새로고침) 빈 칸만 예약 값으로
  useEffect(() => {
    if (!rsv) return;
    setDest((d) => d || (rsv.destination ?? '').trim());
    setPurpose((p) => p || reservationPurpose(rsv));
  }, [rsv]);

  // 3단계
  const [fuelsChanged, setFuelsChanged] = useState(false);
  const batch = useReceiptBatch({ vehicleId: trip.vehicleId, vehicleKind: trip.kind, initialFuels: fuelList(trip), onFuelsChange: () => setFuelsChanged(true) });
  const [fuelView, setFuelView] = useState<FuelView>(() => (fuelList(trip).length > 0 ? 'list' : 'ask'));
  const [rcpAt, setRcpAt] = useState(0);
  const [pickOpen, setPickOpen] = useState(false);
  const [toll, setToll] = useState(trip.tollCost > 0 ? String(trip.tollCost) : '');
  // 개인차량 경비 정산서 칸(외근·출장 D, 업체명 E, 일비 M, 업무 문서번호는 적요 R에 들어간다)
  const [tripType, setTripType] = useState<TripType>(() => tripTypeOf(trip.tripType));
  const [clientName, setClientName] = useState(trip.clientName ?? '');
  const [docNo, setDocNo] = useState(trip.docNo ?? '');
  const [daily, setDaily] = useState(trip.dailyAllowance > 0 ? String(trip.dailyAllowance) : '');
  const [rcpTried, setRcpTried] = useState(false);
  const [parking, setParking] = useState(trip.parkingCost > 0 ? String(trip.parkingCost) : '');
  const [ratePerKm, setRatePerKm] = useState<number | null>(null);
  useEffect(() => {
    if (!isPersonal) return;
    let alive = true;
    getAdminSettings()
      .then((st) => alive && setRatePerKm(st.fuelRatePerKm))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [isPersonal]);

  // 1단계 사진 없이 입력: 사진을 찍으면 저절로 사진 쪽으로 돌아간다
  const [noPhoto, setNoPhoto] = useState(false);
  const [manualDigits, setManualDigits] = useState('');
  // 출발 때 사진 없이 고른 사유가 있으면 같은 사유를 기본으로
  const [missingReason, setMissingReason] = useState(() => (trip.startPhotoUrl ? '' : (trip.manualReason ?? '').trim()));
  // 도착 일시: 기본 지금, 고칠 수 있음(늦게 기록할 때). 손대지 않은 동안은 칸이 지금 시각(분)을 따라가고,
  // 저장할 때는 언제나 칸에 보이는 값(분 단위)을 보낸다(화면과 저장값이 늘 같게)
  const [arr, setArr] = useState(() => dayTimeOf(Date.now()));
  const [arrTouched, setArrTouched] = useState(false);
  useEffect(() => {
    if (arrTouched) return;
    const tick = () => setArr((cur) => {
      const now = dayTimeOf(Date.now());
      return now.day === cur.day && now.time === cur.time ? cur : now;
    });
    const t = window.setInterval(tick, 10_000);
    return () => window.clearInterval(t);
  }, [arrTouched]);
  const [tried, setTried] = useState(false);
  const manual = noPhoto && !cap.hasPhoto;
  const manualVal = odoNumber(manualDigits);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const rid = useRequestId();
  const openedAt = useRef(Date.now());

  const start = trip.startOdo;
  const end = manual ? manualVal : cap.hasPhoto ? (cap.finalOdo ?? null) : null;
  const below = end != null && start != null && end < start;
  const dist = end != null && start != null && !below ? end - start : null;
  const arrMs = dayTimeMs(arr.day, arr.time);
  const startMs = Date.parse(trip.startedAt);
  const arrBad = arrTouched && (Number.isNaN(arrMs) || arrMs <= startMs || arrMs > Date.now() + FUTURE_SLACK_MS);
  const lateEnd = rsv && Date.parse(rsv.endAt) < Date.now() ? rsv.endAt : null;
  const step1Ok =
    !arrBad &&
    (manual
      ? manualVal != null && missingReason.trim() !== '' && !below
      : odoStepReady({ hasPhoto: cap.hasPhoto, busy: cap.busy, photoId: cap.photoId, inputOpen: cap.inputOpen, odo: end, blocked: below }));

  // 영수증 순번이 목록 밖이면(삭제·중복으로 안 들어감) 모음으로
  useEffect(() => {
    if (fuelView === 'one' && rcpAt >= batch.entries.length) setFuelView(batch.entries.length > 0 ? 'list' : 'ask');
  }, [fuelView, rcpAt, batch.entries.length]);

  const save = async (noFuel = false) => {
    if (saving || batch.busy) return;
    // 1단계 값이 막혀 있으면(예: 출발보다 작음) 이유가 보이는 1단계로 돌려보낸다
    if (!step1Ok) {
      setStep(1);
      return;
    }
    // 주유량만 있고 금액이 빈 영수증이 있으면 그 영수증을 열어 금액 칸 아래에 알린다
    const missing = isPersonal || noFuel ? -1 : fuelMissingAmountIndex(batch.entries);
    if (missing >= 0) {
      setRcpAt(missing);
      setFuelView('one');
      setRcpTried(true);
      return;
    }
    setSaving(true);
    setSaveError('');
    const account = isPersonal ? `${expensePrefix()}여비교통비` : '';
    const cleanStops = stops.map((s) => s.trim()).filter(Boolean).slice(0, MAX_STOPS);
    const input: TripEndInput = {
      endOdo: manual ? (manualVal ?? undefined) : cap.finalOdo,
      endPhotoId: manual ? null : cap.photoId,
      destination: whereSkipped ? (trip.destination ?? '') : dest.trim(),
      destinationLat: null,
      destinationLng: null,
      fuel: null,
      waypoint: '',
      docNo: isPersonal ? docNo.trim() : '',
      accountTitle: account,
      tripType: isPersonal ? tripType : '',
      clientName: isPersonal ? clientName.trim() : '',
      tollCost: isPersonal && toll ? Number(toll) : 0,
      parkingCost: isPersonal && parking ? Number(parking) : 0,
      dailyAllowance: isPersonal && daily ? Number(daily) : 0,
      holidayPay: 0,
      etcCost: 0,
      endPhotoMissingReason: manual ? missingReason.trim() : '',
      expenseAccount: account,
      stops: whereSkipped ? undefined : cleanStops,
      fuels: noFuel ? (fuelList(trip).length > 0 || fuelsChanged ? [] : undefined) : fuelsChanged ? batch.toFuels() : undefined,
      employeeId: who.id,
      endEntryMs: Date.now() - openedAt.current,
      // 칸에 보이는 도착 시각 그대로(분 단위). 손대지 않았는데 출발과 같은 분이면(1분 안 운행) 서버 저장 시각에 맡긴다
      ...(!Number.isNaN(arrMs) && (arrTouched || arrMs > startMs) ? { endedAt: toKstIso(new Date(arrMs)) } : {}),
      ...(whereSkipped
        ? {}
        : { origin: origin.trim(), usage, purpose: purpose.trim(), projectCode: project?.code ?? '', projectName: project?.name ?? '' }),
    };
    if (!manual) cap.reading.attach();
    try {
      const t = await endTrip(trip.id, input, rid.id);
      clearPendingOdoPhoto('end');
      clearDraft();
      setSaved(t);
    } catch (err) {
      if (!manual) cap.reading.detach();
      rid.renew();
      setSaveError(photoFieldError(err) ?? v2ErrorMessage(err) ?? errorMessage(err, 'save', { startOdo: start ?? undefined, endOdo: end ?? undefined }));
      if (isApiError(err, 'BAD_REQUEST') && err.field === 'status') navigate(withMock('/'), { replace: true });
    } finally {
      setSaving(false);
    }
  };

  if (saved) return <EndDone trip={saved} vehicle={vehicle} ratePerKm={ratePerKm} onHome={() => navigate(withMock(`/?saved=${encodeURIComponent(saved.id)}`), { replace: true })} />;

  const veh = { model: vehicle?.model ?? trip.model, plate: vehicle?.plateNo ?? trip.plateNo };
  const back = () => {
    if (step === 1) navigate(withMock('/driver/trip'));
    else if (step === 2) setStep(1);
    else if (!isPersonal && fuelView === 'one') setFuelView(batch.entries.length > 0 ? 'list' : 'ask');
    else setStep(2);
  };
  const head = (
    <>
      <DmAppBar title={M.endTitle} close={step === 1} onBack={back} step={M.stepOf(step, STEPS)} />
      <DmSteps at={step} of={STEPS} />
      {saveError && <DmBand tone="danger" text={saveError} />}
    </>
  );

  // 개인차: 사진 촬영 시각(증빙). EXIF가 없으면 "미확인"(서버 EXIF_MISSING·EXIF_MISMATCH와 같은 기준)
  const endTaken = isPersonal && cap.hasPhoto ? photoTakenNote(cap.takenAt, arrMs) : null;
  const startTaken = isPersonal && trip.startPhotoUrl ? photoTakenNote(trip.startPhotoTakenAt ?? null, startMs) : null;

  if (step === 1) {
    const help = below ? M.belowStart(start!) : dist != null ? M.endLine(start!, dist) : start != null ? M.startOnly(start) : undefined;
    return (
      <DmShell bar>
        {head}
        <DmCarHead model={veh.model} plate={veh.plate} />
        <div style={{ marginTop: 16 }}>
          {manual ? (
            <>
              {cap.photos.inputs}
              <DmNoPhotoFields digits={manualDigits} onDigits={setManualDigits} reason={missingReason} onReason={setMissingReason} help={help} helpTone={below ? 'err' : undefined} showErrors={tried} />
            </>
          ) : (
            <DmOdo cap={cap} help={help} helpTone={below ? 'err' : cap.lowConfidence && !cap.inputOpen ? 'warn' : undefined} />
          )}
          {isPersonal && !manual && endTaken && <p className={`dm-help${endTaken.tone ? ` ${endTaken.tone}` : ''}`}>{endTaken.text}</p>}
        </div>
        <div className="dm-fields">
          <DmDayTime
            label={M.arrivedAt}
            day={arr.day}
            time={arr.time}
            onChange={(day, time) => {
              setArr({ day, time });
              setArrTouched(true);
            }}
            tone={arrBad ? 'err' : lateEnd && !arrTouched ? 'warn' : undefined}
            help={
              arrBad && arrMs <= startMs
                ? M.arrivedBeforeStart(mdHmText(trip.startedAt))
                : arrBad && arrMs > Date.now()
                  ? MSG.TIME_IN_FUTURE
                  : arrBad
                    ? MSG.FLD_01('도착 일시를')
                    : lateEnd
                      ? M.arrivedLate(mdHmText(lateEnd))
                      : undefined
            }
          />
        </div>
        {!cap.hasPhoto && !manual && <DmNoPhotoLink onClick={() => setNoPhoto(true)} />}
        <DmBar kind={cap.hasPhoto || manual ? 'two' : 'one'}>
          {cap.hasPhoto || manual ? (
            <>
              <button type="button" className="dm-btn dm-btn-sec" onClick={cap.photos.openCamera}>
                {cap.hasPhoto ? M.retake : M.shoot}
              </button>
              <button type="button" className="dm-btn dm-btn-primary" onClick={() => (step1Ok ? setStep(2) : manual && setTried(true))} disabled={!step1Ok && !manual}>
                {cap.busy && !manual ? M.reading : M.next}
              </button>
            </>
          ) : (
            <button type="button" className="dm-btn dm-btn-primary" onClick={cap.photos.openCamera}>
              {M.shoot}
            </button>
          )}
        </DmBar>
      </DmShell>
    );
  }

  if (step === 2) {
    return (
      <DmShell bar>
        {head}
        <h2 className="dm-q">{M.where}</h2>
        <div className="dm-fields">
          <DmTextField label={M.origin} value={origin} onChange={setOrigin} placeholder={M.origin} />
          <DmTextField label={M.destination} value={dest} onChange={setDest} placeholder={M.destination} />
          <div className="dm-field">
            {stops.length > 0 && <span className="dm-label">{M.stops}</span>}
            {stops.map((s, i) => (
              <div className="dm-via" key={i}>
                <div className="dm-input-wrap">
                  <input
                    value={s}
                    aria-label={`${M.stops} ${i + 1}`}
                    placeholder={M.stops}
                    autoComplete="off"
                    autoFocus={s === '' && i === stops.length - 1}
                    onChange={(e) => setStops((cur) => cur.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                </div>
                <button type="button" className="dm-icon-btn muted" aria-label={M.removeStop(s)} onClick={() => setStops((cur) => cur.filter((_, j) => j !== i))}>
                  <X size={22} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            ))}
            {stops.length < MAX_STOPS && (
              <button type="button" className="dm-add-link" onClick={() => setStops((cur) => [...cur, ''])}>
                <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
                {M.addStop}
              </button>
            )}
          </div>
          <div className="dm-field">
            <span className="dm-label">{M.usage}</span>
            <DmSeg
              label={M.usage}
              value={usage}
              onChange={setUsage}
              options={[
                { value: 'general', label: M.general },
                { value: 'commute', label: M.commute },
              ]}
            />
          </div>
          <DmTextField label={M.purpose} value={purpose} onChange={setPurpose} placeholder={M.purpose} />
          <DmProjectField value={project} onChange={setProject} />
        </div>
        <DmBar kind="two">
          <button
            type="button"
            className="dm-btn dm-btn-sec"
            onClick={() => {
              setWhereSkipped(true);
              setStep(3);
            }}
          >
            {M.later}
          </button>
          <button
            type="button"
            className="dm-btn dm-btn-primary"
            onClick={() => {
              setWhereSkipped(false);
              setStep(3);
            }}
          >
            {M.next}
          </button>
        </DmBar>
      </DmShell>
    );
  }

  // 3단계: 개인차량은 통행료·주차비
  if (isPersonal) {
    return (
      <DmShell bar>
        {head}
        <h2 className="dm-q">{M.costAsk}</h2>
        <PersonalCostStep
          distanceKm={dist}
          ratePerKm={ratePerKm}
          toll={toll}
          parking={parking}
          onToll={(v) => setToll(v.slice(0, 8))}
          onParking={(v) => setParking(v.slice(0, 8))}
          daily={daily}
          onDaily={(v) => setDaily(v.slice(0, 8))}
          showQuestion={false}
        />
        <div className="dm-fields">
          <div className="dm-field">
            <span className="dm-label">{M.tripType}</span>
            <DmSeg label={M.tripType} value={tripType} onChange={setTripType} options={TRIP_TYPES.map((t) => ({ value: t, label: t }))} />
          </div>
          <DmTextField label={M.clientName} value={clientName} onChange={(v) => setClientName(v.slice(0, 100))} placeholder={M.optionalPh} />
          <DmTextField label={M.docNo} value={docNo} onChange={(v) => setDocNo(v.slice(0, 50))} placeholder={M.optionalPh} />
          {(startTaken || endTaken) && (
            <div className="dm-field">
              <div className="dm-panel">
                {startTaken && (
                  <div className="dm-sum-row">
                    <span className="k">{M.startPhotoTaken}</span>
                    <span className={`v${startTaken.tone ? ` ${startTaken.tone}` : ''}`}>{startTaken.value}</span>
                  </div>
                )}
                {endTaken && (
                  <div className="dm-sum-row">
                    <span className="k">{M.endPhotoTaken}</span>
                    <span className={`v${endTaken.tone ? ` ${endTaken.tone}` : ''}`}>{endTaken.value}</span>
                  </div>
                )}
              </div>
              {(startTaken?.missing || endTaken?.missing) && <p className="dm-help warn">{M.takenUnknownHelp}</p>}
              {(startTaken?.far || endTaken?.far) && <p className="dm-help warn">{M.takenFarHelp}</p>}
            </div>
          )}
        </div>
        <DmBar note={!step1Ok ? M.fixStep1 : undefined}>
          <button type="button" className="dm-btn dm-btn-primary" onClick={() => void save()} disabled={saving}>
            {saving ? M.saving : M.finish}
          </button>
        </DmBar>
      </DmShell>
    );
  }

  const entries = batch.entries;
  const cur = fuelView === 'one' ? entries[rcpAt] : undefined;
  return (
    <DmShell bar>
      {head}
      {fuelView === 'ask' || (fuelView === 'list' && entries.length === 0) ? (
        <div className="dm-q-center">
          <span className="dm-ic-circle xl">
            <FuelIcon size={32} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <h2 className="dm-q">{M.fuelAsk}</h2>
        </div>
      ) : cur ? (
        <ReceiptOne key={cur.id} batch={batch} entry={cur} index={rcpAt} total={entries.length} showErrors={rcpTried} onRemoved={() => setFuelView(entries.length - 1 > 0 ? 'list' : 'ask')} />
      ) : (
        <ReceiptList
          batch={batch}
          onEdit={(i) => {
            setRcpAt(i);
            setFuelView('one');
          }}
          onMore={() => setPickOpen(true)}
        />
      )}

      {fuelView === 'ask' || (fuelView === 'list' && entries.length === 0) ? (
        <DmBar kind="even" note={!step1Ok ? M.fixStep1 : undefined}>
          <button type="button" className="dm-btn dm-btn-sec" onClick={() => void save(true)} disabled={saving}>
            {saving ? M.saving : M.noFuel}
          </button>
          <button type="button" className="dm-btn dm-btn-primary" onClick={() => setPickOpen(true)} disabled={saving}>
            {M.addReceiptBtn}
          </button>
        </DmBar>
      ) : cur ? (
        <DmBar>
          <button
            type="button"
            className="dm-btn dm-btn-primary"
            onClick={() => {
              // 주유량만 있고 금액이 비면 넘어가지 않고 금액 칸 아래에 알린다(서버가 받지 않는 값)
              if (fuelMissingAmountIndex([cur]) === 0) return setRcpTried(true);
              setRcpTried(false);
              const n = nextReceiptIndex(entries.length, rcpAt);
              if (n == null) setFuelView('list');
              else setRcpAt(n);
            }}
          >
            {nextReceiptIndex(entries.length, rcpAt) == null ? M.confirm : M.nextReceipt}
          </button>
        </DmBar>
      ) : (
        <DmBar note={!step1Ok ? M.fixStep1 : undefined}>
          <button type="button" className="dm-btn dm-btn-primary" onClick={() => void save()} disabled={saving || batch.busy}>
            {saving ? M.saving : batch.busy ? M.reading : M.finish}
          </button>
        </DmBar>
      )}

      {pickOpen && (
        <ReceiptPickSheet
          batch={batch}
          onClose={() => setPickOpen(false)}
          onAdded={(first) => {
            setPickOpen(false);
            setRcpAt(first);
            setFuelView('one');
          }}
        />
      )}
    </DmShell>
  );
}

/** 완료 요약(m5-end-4-done) */
function EndDone({ trip, vehicle, ratePerKm, onHome }: { trip: Trip; vehicle: Vehicle | null; ratePerKm: number | null; onHome: () => void }) {
  const fuels = fuelList(trip);
  const t = useMemo(() => fuelTotals(fuels), [fuels]);
  // 출발지가 비었으면 "-"로 자리를 지켜 첫 경유지가 출발지처럼 보이지 않게
  const stopsDone = stopList(trip);
  const route = routeText((trip.origin ?? '').trim() || (stopsDone.length > 0 || (trip.destination ?? '').trim() ? '-' : ''), stopsDone, trip.destination);
  const rows: [string, React.ReactNode][] = [
    [M.sumCar, <span className="dm-car" key="car"><b>{vehicle?.model ?? trip.model}</b> <span className="dm-plate">{vehicle?.plateNo ?? trip.plateNo}</span></span>],
    [
      M.sumWhen,
      <DmRange key="when" text={trip.endedAt ? rangeText(trip.startedAt, trip.endedAt) : mdHmText(trip.startedAt)} />,
    ],
    [
      M.sumDist,
      trip.distanceKm != null ? (
        <>
          <b>{km(trip.distanceKm)}km</b>
          {trip.startOdo != null && trip.endOdo != null && <span className="dm-calc">{`${km(trip.startOdo)}→${km(trip.endOdo)}`}</span>}
        </>
      ) : (
        M.reading
      ),
    ],
    [M.sumRoute, route || M.none],
    [M.usage, trip.usage === 'commute' ? M.commute : M.general],
    [M.purpose, purposeOf(trip) || M.none],
    [M.project, trip.projectName || trip.projectCode || M.none],
  ];
  if (trip.kind === 'personal') {
    // 개인차량: 유류비(주행거리 × 단가) + 통행료·주차비 = 합계
    const fuelCost = personalFuelCost(trip.distanceKm, ratePerKm);
    if (ratePerKm != null && trip.distanceKm != null) rows.push([MSG.WM.fuelCost, `${km(fuelCost)}원`]);
    if (trip.tollCost > 0) rows.push([M.toll, `${km(trip.tollCost)}원`]);
    if (trip.parkingCost > 0) rows.push([M.parking, `${km(trip.parkingCost)}원`]);
    if (trip.dailyAllowance > 0) rows.push([M.daily, `${km(trip.dailyAllowance)}원`]);
    if (ratePerKm != null && trip.distanceKm != null) rows.push([MSG.WM.total, <b key="total">{`${km(fuelCost + (trip.tollCost || 0) + (trip.parkingCost || 0) + (trip.dailyAllowance || 0))}원`}</b>]);
    if (trip.tripType) rows.push([M.tripType, trip.tripType]);
    if (trip.clientName) rows.push([M.clientName, trip.clientName]);
    if (trip.docNo) rows.push([M.docNo, trip.docNo]);
  } else {
    rows.push([M.sumFuel, fuels.length > 0 ? M.fuelSum(fuels.length, t.amount) : M.none]);
  }
  return (
    <DmShell bar>
      <DmAppBar title={M.endTitle} close onBack={onHome} />
      <div className="dm-q-center" style={{ marginTop: 16 }}>
        <span className="dm-ic-circle ok xl">
          <Check size={36} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <h2 className="dm-q" role="status">
          {M.done}
        </h2>
      </div>
      <div className="dm-panel" style={{ marginTop: 24 }}>
        {rows.map(([k, v]) => (
          <div className="dm-sum-row" key={k}>
            <span className="k">{k}</span>
            <span className="v">{v}</span>
          </div>
        ))}
      </div>
      <DmBar>
        <button type="button" className="dm-btn dm-btn-primary" onClick={onHome}>
          {M.home}
        </button>
      </DmBar>
    </DmShell>
  );
}
