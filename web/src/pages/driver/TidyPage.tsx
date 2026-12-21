// SCR-D09 미입력 기록(mockups/work-site-m m6-tidy-1, m6-tidy-2). 한 건씩: "미입력 2건 중 1" → 채워진 칸은 접힌 요약, 빈 칸만 입력 → [저장하고 다음].
// 미입력 = 서버의 정리 대기(organize pending: 도착값·도착지가 빈 운행). 요약의 "다른 칸 수정"을 누르면 나머지 칸도 고칠 수 있다.
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, errorMessage, getTrip, listVehicles } from '../../api/client';
import { endSource } from '../../api/rules';
import type { OrganizeItem, OrganizeTrip, RecordRequestItem, Trip, Vehicle } from '../../api/types';
import { createQuickTrip, listOrganize, listRecordRequests, saveOrganize, stopList, useRequestId, v2ErrorMessage } from '../../api/flow';
import type { ProjectValue } from '../../components/ProjectCombobox';
import { km, toKstIso } from '../../format';
import { MSG } from '../../messages';
import { DmAppBar, DmBand, DmBar, DmCarHead, DmLoading, DmRange, DmShell, DmSteps, DmTextField } from './dm';
import { DmDayTime, dayTimeMs, dayTimeOf } from './DmDayTime';
import { DmProjectField } from './DmProject';
import { digitsNumber, isMissingRecord, missingKeys, purposeOf, rangeText, requestTodoText, routeText, type MissingKey } from './dmLogic';
import { useOdoCapture, type OdoCapture } from './OdoCapture';
import { currentEmployee, itemErrorText, withMock } from './shared';

const M = MSG.DM;
const ALL: MissingKey[] = ['startOdo', 'endOdo', 'origin', 'destination', 'purpose', 'project'];

export function TidyPage() {
  const who = currentEmployee();
  const [params] = useSearchParams();
  const one = params.get('trip');
  const gap = params.get('gap');
  if (!who) return <Navigate to={withMock('/login')} replace />;
  // ?gap=<앞 운행>~<뒤 운행>: 담당자가 기록 없는 구간 운행을 기록해 달라고 한 요청
  if (gap) return <TidyGapScreen key={gap} employeeId={who.id} gapKey={gap} />;
  // ?trip=<id>: 담당자 요청·내 기록 미입력 줄에서 그 운행 한 건만 고친다
  if (one) return <TidyOneScreen key={one} employeeId={who.id} tripId={one} />;
  return <TidyScreen employeeId={who.id} />;
}

interface Form {
  startOdo: string;
  endOdo: string;
  origin: string;
  destination: string;
  purpose: string;
  project: ProjectValue | null;
}

function formOf(t: Trip): Form {
  return {
    startOdo: t.startOdo != null ? String(t.startOdo) : '',
    endOdo: t.endOdo != null ? String(t.endOdo) : '',
    origin: (t.origin ?? '').trim(),
    destination: (t.destination ?? '').trim(),
    purpose: purposeOf(t),
    project: t.projectCode || t.projectName ? { code: t.projectCode ?? '', name: t.projectName ?? '' } : null,
  };
}

/** 바뀐 칸만 담은 저장 항목 */
function itemOf(t: Trip, f: Form, keys: MissingKey[]): OrganizeItem {
  const it: OrganizeItem = { tripId: t.id };
  const s = digitsNumber(f.startOdo);
  const e = digitsNumber(f.endOdo);
  if (keys.includes('startOdo') && s != null && s !== t.startOdo) it.startOdo = s;
  if (keys.includes('endOdo') && t.endedAt && e != null && e !== t.endOdo) it.endOdo = e;
  if (keys.includes('origin') && f.origin.trim() !== (t.origin ?? '').trim()) it.origin = f.origin.trim();
  if (t.endedAt && (keys.includes('destination') || f.destination.trim() !== (t.destination ?? '').trim())) it.destination = f.destination.trim();
  if (keys.includes('purpose') && f.purpose.trim() !== purposeOf(t)) it.purpose = f.purpose.trim();
  if (keys.includes('project') && f.project && f.project.code !== t.projectCode) {
    it.projectCode = f.project.code;
    it.projectName = f.project.name;
  }
  return it;
}

function TidyScreen({ employeeId }: { employeeId: string }) {
  const navigate = useNavigate();
  const [trips, setTrips] = useState<OrganizeTrip[] | null>(null);
  const [at, setAt] = useState(0);
  const [form, setForm] = useState<Form | null>(null);
  const [allOpen, setAllOpen] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const rid = useRequestId();

  useEffect(() => {
    let alive = true;
    setLoadError('');
    listOrganize(employeeId)
      .then((r) => {
        if (!alive) return;
        setTrips(r.pending.filter(isMissingRecord));
        setAt(0);
      })
      .catch(() => alive && setLoadError(MSG.ERR_02));
    return () => {
      alive = false;
    };
  }, [employeeId, reload]);

  const trip = trips?.[at] ?? null;
  useEffect(() => {
    setForm(trip ? formOf(trip) : null);
    setAllOpen(false);
    setSaveError('');
  }, [trip]);

  const missing = useMemo(() => (trip ? missingKeys(trip) : []), [trip]);
  const keys = allOpen ? ALL.filter((k) => trip && (k !== 'endOdo' || trip.endedAt) && (k !== 'destination' || trip.endedAt) && !(trip.route && (k === 'startOdo' || k === 'endOdo'))) : missing;

  if (!trips) {
    return (
      <DmShell>
        <DmAppBar title={M.tidyTitle} onBack={() => navigate(withMock('/'))} />
        {loadError ? <DmBand tone="danger" text={loadError} onRetry={() => setReload((n) => n + 1)} /> : <DmLoading />}
      </DmShell>
    );
  }
  if (!trip || !form) {
    return (
      <DmShell bar>
        <DmAppBar title={M.tidyTitle} onBack={() => navigate(withMock('/'))} />
        <p className="dm-empty">{MSG.V2_25}</p>
        <DmBar>
          <button type="button" className="dm-btn dm-btn-primary" onClick={() => navigate(withMock('/'))}>
            {M.home}
          </button>
        </DmBar>
      </DmShell>
    );
  }

  const total = trips.length;
  const last = at + 1 >= total;
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const res = await saveOrganize(employeeId, [itemOf(trip, form, keys)], rid.id);
      rid.renew();
      const r = res.results[0];
      if (r && !r.ok) {
        setSaveError(itemErrorText(r.error, { start: digitsNumber(form.startOdo) ?? trip.startOdo, end: digitsNumber(form.endOdo) }));
        return;
      }
      if (last) navigate(withMock('/'), { replace: true, state: { toast: M.tidySaved } });
      else setAt((n) => n + 1);
    } catch (err) {
      rid.renew();
      setSaveError(v2ErrorMessage(err) ?? errorMessage(err, 'save'));
    } finally {
      setSaving(false);
    }
  };

  // 접힌 요약: 채워진 칸만
  const route = routeText(trip.origin, stopList(trip), trip.destination);
  const rows: [string, React.ReactNode][] = [[M.sumWhen, <DmRange text={rangeText(trip.startedAt, trip.endedAt)} />]];
  if (trip.distanceKm != null) rows.push([M.sumDrive, `${km(trip.distanceKm)}km`]);
  if (!missing.includes('origin') && !missing.includes('destination') && route) rows.push([M.sumRoute, route]);
  if (!missing.includes('purpose')) rows.push([M.purpose, purposeOf(trip)]);
  if (!missing.includes('project')) rows.push([M.project, trip.projectName || trip.projectCode]);

  return (
    <DmShell bar>
      <DmAppBar title={M.tidyTitle} onBack={() => (at > 0 ? setAt((n) => n - 1) : navigate(withMock('/')))} step={M.stepOf(at + 1, total)} />
      <DmSteps at={at + 1} of={total} />
      <p className="dm-q-pre dm-num">{M.tidyOf(total, at + 1)}</p>
      <section className="dm-panel dm-fold" style={{ marginTop: 8 }}>
        <DmCarHead model={trip.model} plate={trip.plateNo} />
        <div className="rows">
          {rows.map(([k, v]) => (
            <div className="r" key={k}>
              <span className="k">{k}</span>
              <span className="v">{v}</span>
            </div>
          ))}
        </div>
        {!allOpen && (
          <button type="button" className="dm-btn-text" onClick={() => setAllOpen(true)}>
            {M.editOthers}
          </button>
        )}
      </section>
      {saveError && <DmBand tone="danger" text={saveError} />}
      <div className="dm-fields">
        {keys.includes('startOdo') && (
          <DmTextField label={M.startOdo} value={form.startOdo === '' ? '' : km(Number(form.startOdo))} onChange={(v) => set({ startOdo: v.replace(/[^\d]/g, '').slice(0, 7) })} unit="km" inputMode="numeric" />
        )}
        {keys.includes('endOdo') && (
          <DmTextField label={M.endOdo} value={form.endOdo === '' ? '' : km(Number(form.endOdo))} onChange={(v) => set({ endOdo: v.replace(/[^\d]/g, '').slice(0, 7) })} unit="km" inputMode="numeric" />
        )}
        {keys.includes('origin') && <DmTextField label={M.origin} value={form.origin} onChange={(v) => set({ origin: v })} placeholder={M.origin} />}
        {keys.includes('destination') && (
          <DmTextField label={M.destination} value={form.destination} onChange={(v) => set({ destination: v })} placeholder={M.destination} />
        )}
        {keys.includes('purpose') && <DmTextField label={M.purpose} value={form.purpose} onChange={(v) => set({ purpose: v })} placeholder={M.purpose} />}
        {keys.includes('project') && <DmProjectField value={form.project} onChange={(p) => set({ project: p })} />}
      </div>
      <DmBar>
        <button type="button" className="dm-btn dm-btn-primary" onClick={() => void save()} disabled={saving}>
          {saving ? M.saving : last ? M.save : M.saveNext}
        </button>
      </DmBar>
    </DmShell>
  );
}

/** 담당자 요청 중 이 운행에 걸린 것(가장 최근 요청의 문구) */
interface TripRequest {
  item: RecordRequestItem;
  note: string;
}

/**
 * 한 건 고치기(?trip=<id>, 미입력 기록 m6 한 건 모드). 맨 위에 담당자가 보낸 요청, 아래 고칠 수 있는 칸 전부.
 * 저장은 정리 저장(POST /api/trips/organize) 한 항목. 요청은 서버가 운행이 고쳐지면 저절로 닫는다(record-requests 해결 판정).
 */
function TidyOneScreen({ employeeId, tripId }: { employeeId: string; tripId: string }) {
  const navigate = useNavigate();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [request, setRequest] = useState<TripRequest | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'notfound' | 'error'>('loading');
  const [reload, setReload] = useState(0);
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(withMock('/')));

  useEffect(() => {
    let alive = true;
    setState('loading');
    Promise.all([getTrip(tripId), listRecordRequests(employeeId).catch(() => ({ requests: [] }))])
      .then(([t, r]) => {
        if (!alive) return;
        setTrip(t);
        let found: TripRequest | null = null;
        for (const req of r.requests ?? []) {
          const it = req.items.find((x) => x.tripId === tripId && !x.resolved);
          if (it) {
            found = { item: it, note: (req.note ?? '').trim() };
            break;
          }
        }
        setRequest(found);
        setState('ok');
      })
      .catch((err) => alive && setState(err instanceof ApiError && err.status === 404 ? 'notfound' : 'error'));
    return () => {
      alive = false;
    };
  }, [employeeId, tripId, reload]);

  if (state === 'ok' && trip?.needsSupplement) return <Navigate to={withMock(`/my/trips/${trip.id}/fill`)} replace />;
  if (state !== 'ok' || !trip) {
    return (
      <DmShell>
        <DmAppBar title={M.fixTitle} onBack={back} />
        {state === 'loading' ? (
          <DmLoading />
        ) : state === 'notfound' ? (
          <p className="dm-empty">{MSG.EMP_01}</p>
        ) : (
          <DmBand tone="danger" text={MSG.ERR_02} onRetry={() => setReload((n) => n + 1)} />
        )}
      </DmShell>
    );
  }
  return <TidyOneForm employeeId={employeeId} trip={trip} request={request} onBack={back} />;
}

function TidyOneForm({ employeeId, trip, request, onBack }: { employeeId: string; trip: Trip; request: TripRequest | null; onBack: () => void }) {
  const navigate = useNavigate();
  // 들어온 화면(홈 '/' 또는 내 기록 '/my?…')으로 돌아가며 알림 한 줄
  const backTo = (useLocation().state as { back?: string } | null)?.back ?? '/';
  const [form, setForm] = useState<Form>(() => formOf(trip));
  const [stopsText, setStopsText] = useState(() => stopList(trip).join(', '));
  const [reply, setReply] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const rid = useRequestId();
  const route = !!trip.route;
  const ended = !!trip.endedAt;
  const src = endSource(trip);
  const endLocked = src === 'next_start' || src === 'admin';
  const capStart = useOdoCapture({ vehicleId: trip.vehicleId, side: 'start' });
  const capEnd = useOdoCapture({ vehicleId: trip.vehicleId, side: 'end' });
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  // 다시 올린 사진에서 읽은 값으로 숫자 칸을 채운다
  useEffect(() => {
    if (capStart.finalOdo != null) setForm((f) => ({ ...f, startOdo: String(capStart.finalOdo) }));
  }, [capStart.finalOdo]);
  useEffect(() => {
    if (capEnd.finalOdo != null && !endLocked) setForm((f) => ({ ...f, endOdo: String(capEnd.finalOdo) }));
  }, [capEnd.finalOdo, endLocked]);

  const keys = ALL.filter((k) => {
    if ((k === 'startOdo' || k === 'endOdo') && route) return false;
    if (k === 'endOdo') return ended && !endLocked;
    if (k === 'destination') return ended;
    return true;
  });
  const busy = saving || capStart.reading.busy || capEnd.reading.busy;

  const save = async () => {
    if (busy) return;
    setSaving(true);
    setSaveError('');
    const item: OrganizeItem = itemOf(trip, form, keys);
    if (capStart.photoId) item.startPhotoId = capStart.photoId;
    if (capEnd.photoId && ended && !endLocked) item.endPhotoId = capEnd.photoId;
    if (item.destination != null && item.destination === (trip.destination ?? '').trim()) delete item.destination;
    const stops = stopsText
      .split(/[,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (ended && stops.join('\u0000') !== stopList(trip).join('\u0000')) item.stops = stops;
    const answer = reply.trim();
    if (answer) item.reply = answer;
    // 아무것도 안 고치고 답도 없으면 저장하지 않고 알린다(요청이 조용히 닫히지 않게)
    if (Object.keys(item).length === 1) {
      setSaving(false);
      setSaveError(request ? M.nothingChanged : M.nothingToFix);
      return;
    }
    const onlyReply = Object.keys(item).length === 2 && Boolean(item.reply);
    try {
      const res = await saveOrganize(employeeId, [item], rid.id);
      rid.renew();
      const r = res.results[0];
      if (r && !r.ok) {
        setSaveError(itemErrorText(r.error, { start: digitsNumber(form.startOdo) ?? trip.startOdo, end: digitsNumber(form.endOdo) }));
        return;
      }
      navigate(withMock(backTo), { replace: true, state: { toast: onlyReply ? M.replied : M.fixSaved } });
    } catch (err) {
      rid.renew();
      setSaveError(v2ErrorMessage(err) ?? errorMessage(err, 'save'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DmShell bar>
      <DmAppBar title={M.fixTitle} onBack={onBack} />
      {request && (
        <section className="dm-panel dm-req" aria-label={M.request}>
          <p className="dm-req-k">{M.request}</p>
          <p className="dm-req-v">{request.note || requestTodoText(request.item.kind)}</p>
        </section>
      )}
      <section className="dm-panel dm-fold" style={{ marginTop: 12 }}>
        <DmCarHead model={trip.model} plate={trip.plateNo} />
        <div className="rows">
          <div className="r">
            <span className="k">{M.sumWhen}</span>
            <span className="v">
              <DmRange text={rangeText(trip.startedAt, trip.endedAt)} />
            </span>
          </div>
          {trip.distanceKm != null && (
            <div className="r">
              <span className="k">{M.sumDrive}</span>
              <span className="v">{km(trip.distanceKm)}km</span>
            </div>
          )}
        </div>
      </section>
      {saveError && saveError !== M.nothingChanged && saveError !== M.nothingToFix && <DmBand tone="danger" text={saveError} />}
      <div className="dm-fields">
        {keys.includes('startOdo') && (
          <>
            <DmTextField label={M.startOdo} value={form.startOdo === '' ? '' : km(Number(form.startOdo))} onChange={(v) => set({ startOdo: v.replace(/[^\d]/g, '').slice(0, 7) })} unit="km" inputMode="numeric" />
            <RePhoto cap={capStart} label={M.startPhoto} current={trip.startPhotoUrl} disabled={saving} />
          </>
        )}
        {keys.includes('endOdo') && (
          <>
            <DmTextField label={M.endOdo} value={form.endOdo === '' ? '' : km(Number(form.endOdo))} onChange={(v) => set({ endOdo: v.replace(/[^\d]/g, '').slice(0, 7) })} unit="km" inputMode="numeric" />
            <RePhoto cap={capEnd} label={M.endPhoto} current={trip.endPhotoUrl} disabled={saving} />
          </>
        )}
        <DmTextField label={M.origin} value={form.origin} onChange={(v) => set({ origin: v })} placeholder={M.origin} />
        {ended && <DmTextField label={M.stops} value={stopsText} onChange={setStopsText} placeholder={M.stopsPh} />}
        {keys.includes('destination') && <DmTextField label={M.destination} value={form.destination} onChange={(v) => set({ destination: v })} placeholder={M.destination} />}
        <DmTextField label={M.purpose} value={form.purpose} onChange={(v) => set({ purpose: v })} placeholder={M.purpose} />
        <DmProjectField value={form.project} onChange={(p) => set({ project: p })} />
        {request && <DmTextField label={M.reply} value={reply} onChange={(v) => setReply(v.slice(0, 200))} placeholder={M.replyPh} />}
      </div>
      <DmBar note={saveError === M.nothingChanged || saveError === M.nothingToFix ? saveError : undefined}>
        <button type="button" className="dm-btn dm-btn-primary" onClick={() => void save()} disabled={busy}>
          {saving ? M.saving : M.save}
        </button>
      </DmBar>
    </DmShell>
  );
}

/** 계기판 사진 다시 올리기: 지금 사진(있으면) 작게 + 읽은 값 한 줄 + [사진 다시 올리기] */
function RePhoto({ cap, label, current, disabled }: { cap: OdoCapture; label: string; current: string | null | undefined; disabled?: boolean }) {
  const src = cap.reading.previewUrl || current || '';
  const note = cap.band?.text || cap.pickError || (cap.reading.busy ? M.reading : cap.unreadable ? MSG.CAP_AI_FAIL : cap.aiValue != null ? M.readValue(cap.aiValue) : '');
  return (
    <div className="dm-rephoto">
      {cap.photos.inputs}
      {src ? <img src={src} alt={label} /> : null}
      <div className="dm-rephoto-main">
        <p className="dm-rephoto-k">{label}</p>
        {note && <p className={`dm-help ${cap.band || cap.pickError || cap.unreadable ? 'err' : ''}`}>{note}</p>}
      </div>
      <button type="button" className="dm-btn dm-btn-sec dm-btn-sm" onClick={cap.photos.openCamera} disabled={disabled || cap.reading.busy}>
        {cap.hasPhoto || current ? M.retake : M.shoot}
      </button>
    </div>
  );
}

/**
 * 기록 없는 구간 운행 추가(?gap=<앞 운행>~<뒤 운행>). 담당자 요청의 구간(앞 운행 도착 ~ 뒤 운행 출발, 계기판 값)을 기본값으로
 * 출발·도착 일시, 누적 주행거리, 도착지, 방문 목적을 넣고 다녀온 기록(POST /api/trips) 한 번. 구간이 채워지면 서버가 요청을 닫는다.
 */
function TidyGapScreen({ employeeId, gapKey }: { employeeId: string; gapKey: string }) {
  const navigate = useNavigate();
  const [afterId, beforeId] = gapKey.split('~');
  const [state, setState] = useState<'loading' | 'ok' | 'done' | 'error'>('loading');
  const [reload, setReload] = useState(0);
  const [item, setItem] = useState<RecordRequestItem | null>(null);
  const [note, setNote] = useState('');
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [dep, setDep] = useState({ day: '', time: '' });
  const [arr, setArr] = useState({ day: '', time: '' });
  const [startOdo, setStartOdo] = useState('');
  const [endOdo, setEndOdo] = useState('');
  const [dest, setDest] = useState('');
  const [purpose, setPurpose] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const rid = useRequestId();
  const home = () => navigate(withMock('/'));

  useEffect(() => {
    let alive = true;
    setState('loading');
    Promise.all([listRecordRequests(employeeId), listVehicles()])
      .then(([r, vs]) => {
        if (!alive) return;
        for (const req of r.requests ?? []) {
          const it = req.items.find((x) => x.kind === 'gap_fill' && x.afterTripId === afterId && x.beforeTripId === beforeId && !x.resolved);
          if (it) {
            setItem(it);
            setNote((req.note ?? '').trim());
            setVehicle(vs.find((v) => v.id === it.vehicleId) ?? null);
            if (it.from) setDep(dayTimeOf(it.from));
            if (it.to) setArr(dayTimeOf(it.to));
            setStartOdo(it.fromOdo != null ? String(it.fromOdo) : '');
            setEndOdo(it.toOdo != null ? String(it.toOdo) : '');
            setState('ok');
            return;
          }
        }
        setState('done');
      })
      .catch(() => alive && setState('error'));
    return () => {
      alive = false;
    };
  }, [employeeId, afterId, beforeId, reload]);

  if (state !== 'ok' || !item) {
    return (
      <DmShell bar={state === 'done'}>
        <DmAppBar title={M.gapTitle} onBack={home} />
        {state === 'loading' ? <DmLoading /> : state === 'error' ? <DmBand tone="danger" text={MSG.ERR_02} onRetry={() => setReload((n) => n + 1)} /> : <p className="dm-empty">{M.gapDone}</p>}
        {state === 'done' && (
          <DmBar>
            <button type="button" className="dm-btn dm-btn-primary" onClick={home}>
              {M.home}
            </button>
          </DmBar>
        )}
      </DmShell>
    );
  }

  const depMs = dayTimeMs(dep.day, dep.time);
  const arrMs = dayTimeMs(arr.day, arr.time);
  const s = digitsNumber(startOdo);
  const e = digitsNumber(endOdo);
  const timeBad = Number.isNaN(depMs) || Number.isNaN(arrMs) || arrMs <= depMs;
  const odoBad = s == null || e == null || e < s;
  const destMissing = !dest.trim();

  const save = async () => {
    if (saving) return;
    setTried(true);
    if (timeBad || odoBad || destMissing) return;
    setSaving(true);
    setSaveError('');
    try {
      await createQuickTrip(
        {
          vehicleId: item.vehicleId ?? '',
          employeeId,
          reservationId: null,
          startOdo: s,
          startPhotoId: null,
          manualReason: '',
          origin: vehicle?.usualOrigin ?? '',
          originLat: null,
          originLng: null,
          projectCode: '',
          projectName: '',
          usage: 'general',
          startedAt: toKstIso(new Date(depMs)),
          endOdo: e ?? undefined,
          endPhotoId: null,
          destination: dest.trim(),
          destinationLat: null,
          destinationLng: null,
          fuel: null,
          waypoint: '',
          docNo: '',
          accountTitle: '',
          tripType: '',
          clientName: '',
          tollCost: 0,
          parkingCost: 0,
          dailyAllowance: 0,
          holidayPay: 0,
          etcCost: 0,
          endPhotoMissingReason: '',
          endedAt: toKstIso(new Date(arrMs)),
          expenseAccount: '',
          purpose: purpose.trim(),
        },
        rid.id,
      );
      rid.renew();
      navigate(withMock('/'), { replace: true, state: { toast: M.gapSaved } });
    } catch (err) {
      rid.renew();
      setSaveError(v2ErrorMessage(err) ?? errorMessage(err, 'save', { startOdo: s ?? undefined, endOdo: e ?? undefined }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DmShell bar>
      <DmAppBar title={M.gapTitle} onBack={home} />
      <section className="dm-panel dm-req" aria-label={M.request}>
        <p className="dm-req-k">{M.request}</p>
        <p className="dm-req-v">{note || item.label}</p>
      </section>
      <section className="dm-panel dm-fold" style={{ marginTop: 12 }}>
        <DmCarHead model={vehicle?.model ?? ''} plate={vehicle?.plateNo ?? ''} />
        <div className="rows">
          {item.from && item.to && (
            <div className="r">
              <span className="k">{M.sumWhen}</span>
              <span className="v">
                <DmRange text={rangeText(item.from, item.to)} />
              </span>
            </div>
          )}
          {item.fromOdo != null && item.toOdo != null && (
            <div className="r">
              <span className="k">{M.sumDrive}</span>
              <span className="v dm-num">{M.gapOdo(item.fromOdo, item.toOdo)}</span>
            </div>
          )}
        </div>
      </section>
      {saveError && <DmBand tone="danger" text={saveError} />}
      <div className="dm-fields">
        <DmDayTime label={M.departAt} day={dep.day} time={dep.time} onChange={(day, time) => setDep({ day, time })} tone={tried && Number.isNaN(depMs) ? 'err' : undefined} />
        <DmDayTime
          label={M.arrivedAt}
          day={arr.day}
          time={arr.time}
          onChange={(day, time) => setArr({ day, time })}
          tone={tried && timeBad ? 'err' : undefined}
          help={tried && !Number.isNaN(depMs) && !Number.isNaN(arrMs) && arrMs <= depMs ? MSG.VAL_02 : undefined}
        />
        <DmTextField label={M.startOdo} value={startOdo === '' ? '' : km(Number(startOdo))} onChange={(v) => setStartOdo(v.replace(/[^\d]/g, '').slice(0, 7))} unit="km" inputMode="numeric" error={tried && s == null ? MSG.FLD_01('누적 주행거리를') : undefined} />
        <DmTextField
          label={M.endOdo}
          value={endOdo === '' ? '' : km(Number(endOdo))}
          onChange={(v) => setEndOdo(v.replace(/[^\d]/g, '').slice(0, 7))}
          unit="km"
          inputMode="numeric"
          error={tried && e == null ? MSG.FLD_01('누적 주행거리를') : tried && s != null && e != null && e < s ? M.belowStart(s) : undefined}
        />
        <DmTextField label={M.destination} value={dest} onChange={setDest} placeholder={M.destination} error={tried && destMissing ? MSG.FLD_01('도착지를') : undefined} />
        <DmTextField label={M.purpose} value={purpose} onChange={setPurpose} placeholder={M.purpose} />
      </div>
      <DmBar>
        <button type="button" className="dm-btn dm-btn-primary" onClick={() => void save()} disabled={saving}>
          {saving ? M.saving : M.save}
        </button>
      </DmBar>
    </DmShell>
  );
}
