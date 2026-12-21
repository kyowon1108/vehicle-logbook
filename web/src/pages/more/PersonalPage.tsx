// SCR-D07 개인차량 구간 기록(/driver/personal). 목업 v2-driver-more 07, 07b, 07c, 07d.
// 구간 고르기 → 다녀온 날 여러 개(달력, 내일부터 막음 R-12) → 왕복·시각·비용 → "{N}일 저장".
// 정산은 지금 단가로 계산한 "예상"이다(SET-01과 같은 뜻, V2S-07).
// 구간 목록은 서버(사람별), 날마다 구간 거리 운행 한 건(createRouteTrip, 날마다 다른 요청 ID).
// 구간 거리 운행은 누적 주행거리를 남기지 않는다(route-contract). 도로 거리 대조는 서버가 준 값(roadKm·roadChecked·farFromRoad).
// U-24: 처음에는 구간과 달력만. 왕복·시각·업체·프로젝트·비용은 한 줄 요약 + [고치기]로 접고, 예상 정산은 아래 고정 줄 한 줄(내역은 시트).
import { Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { errorMessage, getAdminSettings, listTrips, listVehicles } from '../../api/client';
import { expensePrefix, rememberVehicle } from '../../api/draft';
import { ApiError } from '../../api/errors';
import { kstDay, t2ms } from '../../api/rules';
import type { PersonalRoute, Trip, Vehicle } from '../../api/types';
import { createRouteTrip, deleteRoute, listRoutes, saveRoute, v2ErrorMessage } from '../../api/flow';
import { Calendar, DotList, todayKst } from '../../components/flow';
import { DriverShell } from '../../components/DriverShell';
import { ProjectCombobox, type ProjectValue } from '../../components/ProjectCombobox';
import { RegisterCar } from '../../components/RegisterCar';
import { Sheet } from '../../components/Sheet';
import { CarImage } from '../../components/VehicleBlock';
import { ActionBar, AppBar, Button } from '../../components/ui';
import { km } from '../../format';
import { MSG } from '../../messages';
import { ConfirmSheet, ErrorBand, Loading, PanelHead, TIME_RE, TimeInput, currentEmployee, digits, withMock, won } from './common';
import { DayRequestIds, roadLine, routeLabel } from './personalRoutes';
import './more.css';

const MAX_DAYS = 31;
const MAX_ONE_WAY_KM = 1000;
const FUTURE_SLACK_MS = 10 * 60_000;

interface RouteDraft {
  from: string;
  to: string;
  oneWay: string;
}
const EMPTY_DRAFT: RouteDraft = { from: '', to: '', oneWay: '' };
type RouteField = 'from' | 'to' | 'oneWayKm';
type FieldErrors = Partial<Record<RouteField, string>>;

/** 편도 거리 칸 검사: FLD-01 · FLD-02 · V2-43 · V2S-13 */
function kmError(raw: string): string {
  const v = raw.trim();
  if (!v) return MSG.FLD_01('편도 거리를');
  if (!/^\d+$/.test(v)) return MSG.FLD_02;
  if (Number(v) <= 0) return MSG.V2_43;
  if (Number(v) > MAX_ONE_WAY_KM) return MSG.V2S_13;
  return '';
}

function checkRoute(d: RouteDraft) {
  const errors: FieldErrors = {};
  if (!d.from.trim()) errors.from = MSG.FLD_01('출발지를');
  if (!d.to.trim()) errors.to = MSG.FLD_01('도착지를');
  const k = kmError(d.oneWay);
  if (k) errors.oneWayKm = k;
  const ok = !errors.from && !errors.to && !errors.oneWayKm;
  return { errors, ok, oneWay: errors.oneWayKm ? null : Number(d.oneWay.trim()) };
}

/** 서버 400(field = from | to | oneWayKm | route.*)을 칸 오류로. 칸이 없는 오류면 null */
function serverFieldErrors(err: unknown): FieldErrors | null {
  if (!(err instanceof ApiError) || err.status !== 400 || !err.field) return null;
  const f = err.field.replace(/^route\./, '') as RouteField;
  return f === 'from' || f === 'to' || f === 'oneWayKm' ? { [f]: err.message } : null;
}

function KmInput({ id, value, onChange, error, line, describedBy }: { id: string; value: string; onChange: (v: string) => void; error: string; line: { cls: string; text: string } | null; describedBy: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>편도 거리</label>
      <div className="input-unit">
        <input id={id} className="input num" inputMode="numeric" autoComplete="off" value={value} maxLength={5} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error || line ? describedBy : undefined} />
        <span aria-hidden="true">km</span>
      </div>
      {error ? (
        <p className="field-error" id={describedBy}>
          {error}
        </p>
      ) : (
        line && (
          <p className={line.cls} id={describedBy} aria-live="polite">
            {line.text}
          </p>
        )
      )}
    </div>
  );
}

function RouteFields({ draft, onChange, touched, idPrefix, serverErrors }: { draft: RouteDraft; onChange: (d: RouteDraft) => void; touched: boolean; idPrefix: string; serverErrors?: FieldErrors | null }) {
  const c = checkRoute(draft);
  const err = (f: RouteField) => (touched ? c.errors[f] : '') || serverErrors?.[f] || '';
  const kmErr = (touched || draft.oneWay ? c.errors.oneWayKm : '') || serverErrors?.oneWayKm || '';
  return (
    <>
      {(['from', 'to'] as const).map((f) => (
        <div className="field" key={f}>
          <label htmlFor={`${idPrefix}-${f}`}>{f === 'from' ? '출발지' : '도착지'}</label>
          <input
            id={`${idPrefix}-${f}`}
            className="input"
            value={draft[f]}
            maxLength={100}
            autoComplete="off"
            onChange={(e) => onChange({ ...draft, [f]: e.target.value })}
            aria-invalid={err(f) ? true : undefined}
            aria-describedby={err(f) ? `${idPrefix}-${f}-e` : undefined}
          />
          {err(f) && (
            <p className="field-error" id={`${idPrefix}-${f}-e`}>
              {err(f)}
            </p>
          )}
        </div>
      ))}
      <KmInput id={`${idPrefix}-km`} value={draft.oneWay} onChange={(v) => onChange({ ...draft, oneWay: v })} error={kmErr} line={null} describedBy={`${idPrefix}-km-line`} />
    </>
  );
}

function MoneyField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>
        {label} <span className="t-muted">(선택)</span>
      </label>
      <div className="input-unit">
        <input id={id} className="input num" inputMode="numeric" autoComplete="off" value={value === '' ? '' : Number(value).toLocaleString('ko-KR')} onChange={(e) => onChange(digits(e.target.value))} />
        <span aria-hidden="true">원</span>
      </div>
    </div>
  );
}

type Costs = { toll: string; parking: string; daily: string; holiday: string; etc: string };
const EMPTY_COSTS: Costs = { toll: '', parking: '', daily: '', holiday: '', etc: '' };
const num = (s: string) => (s === '' ? 0 : Number(s));
const costText = (n: number) => (n > 0 ? String(n) : '');
const recentFirst = (a: Trip, b: Trip) => t2ms(b.startedAt) - t2ms(a.startedAt);

/** 구간 고치기 시트의 상태(출발지·도착지는 그대로, 편도 거리만. 같은 출발지·도착지로 저장하면 서버가 그 구간을 바꾼다) */
interface EditState {
  route: PersonalRoute;
  oneWay: string;
  busy: boolean;
  error: string;
}

export function PersonalPage() {
  const navigate = useNavigate();
  const employee = currentEmployee();
  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  const [vehicleId, setVehicleId] = useState('');
  const [trips, setTrips] = useState<Trip[]>([]);
  const [rate, setRate] = useState<number | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [pickingCar, setPickingCar] = useState(false);

  const [routes, setRoutes] = useState<PersonalRoute[]>([]);
  const [routeId, setRouteId] = useState<string | null>(null);
  /** 구간이 하나도 없을 때 패널 안에 바로 넣는 구간(07b). 저장할 때 서버 구간 목록에 먼저 올린다 */
  const [draft, setDraft] = useState<RouteDraft>(EMPTY_DRAFT);
  const [draftErrors, setDraftErrors] = useState<FieldErrors | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addDraft, setAddDraft] = useState<RouteDraft>(EMPTY_DRAFT);
  const [addTouched, setAddTouched] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [addErrors, setAddErrors] = useState<FieldErrors | null>(null);
  const [addError, setAddError] = useState('');
  const [edit, setEdit] = useState<EditState | null>(null);
  const [removing, setRemoving] = useState<{ route: PersonalRoute; busy: boolean; error: string } | null>(null);
  /** 구간 만들기에서 저장을 눌렀더니 도로 거리와 많이 달랐던 구간: 한 번 멈추고 V2-11을 보여 준다(다시 누르면 저장) */
  const [farNotice, setFarNotice] = useState<string | null>(null);

  const [days, setDays] = useState<string[]>([]);
  const [round, setRound] = useState(true);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('18:00');
  const [clientName, setClientName] = useState('');
  const [project, setProject] = useState<ProjectValue | null>(null);
  const [costs, setCosts] = useState<Costs>(EMPTY_COSTS);
  const [carried, setCarried] = useState(false);
  /** 운행 정보 칸을 펼쳤는가(처음에는 한 줄 요약) / 예상 정산 내역 시트 */
  const [infoOpen, setInfoOpen] = useState(false);
  const [costOpen, setCostOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [partial, setPartial] = useState<{ total: number; failed: number } | null>(null);
  const [savedDays, setSavedDays] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const rids = useRef(new DayRequestIds());
  /** 저장 중에는 요청 ID를 비우지 않는다(구간 만들기의 구간을 목록에 올리며 routeId가 바뀌어도 같은 요청으로 이어 보냄) */
  const savingRef = useRef(false);

  const load = useCallback(() => {
    if (!employee) return;
    setLoadError(false);
    setVehicles(null);
    Promise.all([listVehicles(), listTrips({ employeeId: employee.id }), getAdminSettings().catch(() => null), listRoutes(employee.id)])
      .then(([vs, ts, s, rs]) => {
        const mine = vs.filter((v) => v.kind === 'personal' && v.ownerEmployeeId === employee.id && !v.deletedAt);
        setVehicles(mine);
        setVehicleId((cur) => (mine.some((v) => v.id === cur) ? cur : mine[0]?.id ?? ''));
        setTrips(ts);
        setRate(s?.fuelRatePerKm ?? null);
        // 구간은 서버가 최근에 쓴 순으로 준다: 맨 앞을 고른다
        setRoutes(rs);
        setRouteId((cur) => (rs.some((r) => r.id === cur) ? cur : rs[0]?.id ?? null));
        const mineDone = ts.filter((t) => t.kind === 'personal' && t.status !== 'cancelled').sort(recentFirst);
        // 비용 이어받기(FR-133): 내 가장 최근 개인차량 운행의 값
        const last = mineDone[0];
        if (last) {
          const next: Costs = { toll: costText(last.tollCost), parking: costText(last.parkingCost), daily: costText(last.dailyAllowance), holiday: costText(last.holidayPay), etc: costText(last.etcCost) };
          setCosts(next);
          setClientName(last.clientName ?? '');
          if (last.projectCode && last.projectName) setProject({ code: last.projectCode, name: last.projectName });
          setCarried(Object.values(next).some(Boolean) || !!last.clientName || !!last.projectCode);
        }
      })
      .catch(() => setLoadError(true));
  }, [employee?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load();
  }, [load]);

  // 왕복 여부의 기본값: 고른 구간으로 다녀온 가장 최근 운행의 값, 그런 운행이 없으면 왕복(수기 정산에서 흔함).
  // 구간을 바꿀 때만 다시 정한다(같은 구간에서 사용자가 바꾼 값은 그대로)
  useEffect(() => {
    const r = routes.find((x) => x.id === routeId);
    const same = r ? trips.filter((t) => t.kind === 'personal' && t.status !== 'cancelled' && t.route && (t.route.routeId === r.id || (t.origin === r.from && t.destination === r.to))) : [];
    setRound(same.sort(recentFirst)[0]?.route?.roundTrip ?? true);
  }, [routeId, trips]); // eslint-disable-line react-hooks/exhaustive-deps

  // 보낼 내용이 바뀌면 날마다의 요청 ID를 새로
  useEffect(() => {
    if (savingRef.current) return;
    rids.current.reset();
  }, [routeId, draft, round, startTime, endTime, clientName, project, costs, vehicleId]);

  if (!employee) return <Navigate to={withMock('/login')} replace />;

  const vehicle = vehicles?.find((v) => v.id === vehicleId) ?? null;
  const today = todayKst();
  const myCarTrips = trips.filter((t) => t.vehicleId === vehicleId && t.status !== 'cancelled');
  const marked = [...new Set([...myCarTrips.map((t) => kstDay(t2ms(t.startedAt))), ...savedDays])];

  const chosen = routes.find((r) => r.id === routeId) ?? null;
  const draftCheck = checkRoute(draft);
  const route: { from: string; to: string; oneWayKm: number } | null =
    chosen ?? (routes.length === 0 && draftCheck.ok && draftCheck.oneWay != null ? { from: draft.from.trim(), to: draft.to.trim(), oneWayKm: draftCheck.oneWay } : null);
  const dailyKm = route ? route.oneWayKm * (round ? 2 : 1) : 0;
  const n = days.length;
  const totalKm = dailyKm * n;

  // 시각 검사: 도착이 출발보다 늦어야(VAL-02), 오늘 고른 날은 지금 + 10분까지(TIME_IN_FUTURE)
  const dayMs = (day: string, time: string) => Date.parse(`${day}T${time}:00+09:00`);
  const timesOk = TIME_RE.test(startTime) && TIME_RE.test(endTime);
  const reversed = timesOk && endTime <= startTime;
  const future = timesOk && !reversed && days.includes(today) && dayMs(today, endTime) > Date.now() + FUTURE_SLACK_MS;
  const timeError = !timesOk ? MSG.FLD_01('시각을') : reversed ? MSG.VAL_02 : future ? MSG.TIME_IN_FUTURE : '';

  const tooMany = n > MAX_DAYS;
  const dupCount = days.filter((d) => marked.includes(d)).length;
  const calLine = tooMany ? { cls: 'field-error', text: MSG.V2_42 } : dupCount > 0 ? { cls: 'field-hint', text: MSG.V2_13(dupCount) } : null;

  const reason = !route ? MSG.V2S_08 : n === 0 ? MSG.V2S_09 : '';
  const canSave = !!vehicle && !!route && n > 0 && !tooMany && !timeError && !saving;

  // 예상 정산(지금 단가)
  const c = { toll: num(costs.toll), parking: num(costs.parking), daily: num(costs.daily), holiday: num(costs.holiday), etc: num(costs.etc) };
  const fuel = rate != null ? totalKm * rate : null;
  const extras: [string, number][] = [
    ['통행료', c.toll],
    ['주차비', c.parking],
    ['일비', c.daily],
    ['휴일 근무', c.holiday],
    ['기타', c.etc],
  ];
  const total = fuel != null ? fuel + extras.reduce((s, [, v]) => s + v * n, 0) : null;
  /** 접었을 때 한 줄: 왕복 · 09:00~18:00 · 업체 · 프로젝트 · 주차비 2,000원 */
  const infoSummary = [
    round ? '왕복' : '편도',
    timesOk ? `${startTime}~${endTime}` : '',
    clientName.trim(),
    project ? project.name || project.code : '',
    ...extras.filter(([, v]) => v > 0).map(([label, v]) => `${label} ${won(v)}`),
  ];

  /** 서버가 돌려준 구간을 목록 맨 앞에 두고 고른다(같은 id면 바꿔 끼움) */
  const putRoute = (r: PersonalRoute) => {
    setRoutes((list) => [r, ...list.filter((x) => x.id !== r.id)]);
    setRouteId(r.id);
  };

  const addRoute = async () => {
    setAddTouched(true);
    setAddErrors(null);
    setAddError('');
    const chk = checkRoute(addDraft);
    if (!chk.ok || chk.oneWay == null || addBusy) return;
    setAddBusy(true);
    try {
      const r = await saveRoute(employee.id, { from: addDraft.from.trim(), to: addDraft.to.trim(), oneWayKm: chk.oneWay });
      putRoute(r);
      setAddOpen(false);
      setAddDraft(EMPTY_DRAFT);
      setAddTouched(false);
    } catch (err) {
      const fe = serverFieldErrors(err);
      if (fe) setAddErrors(fe);
      else setAddError(v2ErrorMessage(err) ?? errorMessage(err, 'save'));
    } finally {
      setAddBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!edit || edit.busy) return;
    const k = kmError(edit.oneWay);
    if (k) {
      setEdit({ ...edit, error: k });
      return;
    }
    setEdit({ ...edit, busy: true, error: '' });
    try {
      const r = await saveRoute(employee.id, { from: edit.route.from, to: edit.route.to, oneWayKm: Number(edit.oneWay.trim()) });
      putRoute(r);
      setFarNotice(null);
      setEdit(null);
    } catch (err) {
      setEdit((e) => (e ? { ...e, busy: false, error: serverFieldErrors(err)?.oneWayKm ?? v2ErrorMessage(err) ?? errorMessage(err, 'save') } : e));
    }
  };

  const removeRoute = async () => {
    if (!removing || removing.busy) return;
    const target = removing.route;
    setRemoving({ ...removing, busy: true, error: '' });
    try {
      await deleteRoute(employee.id, target.id);
      const rest = routes.filter((r) => r.id !== target.id);
      setRoutes(rest);
      if (routeId === target.id) setRouteId(rest[0]?.id ?? null);
      setRemoving(null);
      setEdit(null);
    } catch (err) {
      setRemoving((s) => (s ? { ...s, busy: false, error: v2ErrorMessage(err) ?? errorMessage(err, 'save') } : s));
    }
  };

  const save = async () => {
    setTouched(true);
    if (!canSave || !vehicle || !route) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    setPartial(null);
    setDraftErrors(null);
    const stop = () => {
      savingRef.current = false;
      setSaving(false);
    };

    // 구간 만들기의 구간은 서버 구간 목록에 먼저 올린다(도로 거리 대조도 서버가 한다)
    let target = chosen;
    if (!target) {
      try {
        target = await saveRoute(employee.id, { from: route.from, to: route.to, oneWayKm: route.oneWayKm });
      } catch (err) {
        const fe = serverFieldErrors(err);
        if (fe) setDraftErrors(fe);
        else setSaveError(v2ErrorMessage(err) ?? errorMessage(err, 'save'));
        stop();
        return;
      }
      putRoute(target);
      if (target.farFromRoad) {
        // 아직 보지 못한 확인 요청(V2-11): 저장을 멈추고 보여 준다. 그대로 다시 누르면 저장
        setFarNotice(target.id);
        stop();
        return;
      }
    }
    setFarNotice(null);

    const account = `${expensePrefix()}여비교통비`;
    const ok: string[] = [];
    const failed: string[] = [];
    const made: Trip[] = [];
    let lastError: unknown = null;
    for (const day of [...days].sort()) {
      try {
        const t = await createRouteTrip(
          {
            employeeId: employee.id,
            vehicleId: vehicle.id,
            route: { routeId: target.id, from: target.from, to: target.to, oneWayKm: target.oneWayKm, roundTrip: round },
            startedAt: `${day}T${startTime}:00+09:00`,
            endedAt: `${day}T${endTime}:00+09:00`,
            usage: 'general',
            projectCode: project?.code ?? '',
            projectName: project?.name ?? '',
            clientName: clientName.trim(),
            tripType: '외근',
            accountTitle: account,
            expenseAccount: account,
            memo: '',
            tollCost: c.toll,
            parkingCost: c.parking,
            dailyAllowance: c.daily,
            holidayPay: c.holiday,
            etcCost: c.etc,
          },
          rids.current.get(day),
        );
        made.push(t);
        ok.push(day);
        rids.current.done(day);
      } catch (err) {
        failed.push(day);
        lastError = err;
      }
    }
    stop();
    if (ok.length > 0) {
      rememberVehicle(vehicle.id);
      setSavedDays((prev) => [...prev, ...ok]);
      setTrips((prev) => [...prev, ...made.filter((t) => !prev.some((p) => p.id === t.id))]);
    }
    if (failed.length === 0) {
      const last = ok.sort()[ok.length - 1];
      navigate(withMock(`/my?kind=personal&month=${last.slice(0, 7)}`), { replace: true });
      return;
    }
    // 저장한 날은 빼고, 저장하지 못한 날만 남긴다(V2-44). 다시 누르면 남은 날만 같은 요청 ID로 보낸다
    setDays(failed);
    if (ok.length === 0) setSaveError(v2ErrorMessage(lastError) ?? errorMessage(lastError, 'save'));
    else setPartial({ total: ok.length + failed.length, failed: failed.length });
  };

  const chosenLine = chosen ? roadLine(chosen) : null;
  const barLine = partial
    ? { cls: 'mv-action-error', text: MSG.V2_44(partial.total, partial.failed) }
    : farNotice && farNotice === routeId && chosenLine
      ? { cls: 'mv-action-warn', text: chosenLine.text }
      : reason
        ? { cls: 'mv-action-hint', text: reason }
        : null;

  let body;
  if (loadError) body = <ErrorBand message={MSG.ERR_02} onRetry={load} />;
  else if (!vehicles) body = <Loading />;
  else if (!vehicle || registering) {
    body = (
      <section className="panel mv-stack-md">
        {!registering && vehicles.length === 0 && <p className="t-muted">{MSG.EMP_03}</p>}
        <RegisterCar
          employeeId={employee.id}
          onDone={(v) => {
            setVehicles((list) => [...(list ?? []), v]);
            setVehicleId(v.id);
            setRegistering(false);
          }}
          onCancel={() => (vehicles.length > 0 ? setRegistering(false) : navigate(-1))}
        />
      </section>
    );
  } else {
    body = (
      <div className="stack">
        {saveError && <ErrorBand message={saveError} onRetry={() => void save()} busy={saving} />}
        <div className="mv-vehicle">
          <CarImage model={vehicle.model} category={vehicle.category} className="car-thumb" />
          <div className="mv-vehicle-id">
            <span className="mv-vehicle-model">{vehicle.model}</span>
            <span className="mv-vehicle-plate">{vehicle.plateNo}</span>
          </div>
          {vehicles.length > 1 ? (
            <button type="button" className="btn-link" onClick={() => setPickingCar(true)} disabled={saving} aria-label={`차 ${vehicle.model} ${vehicle.plateNo} 바꾸기`}>
              바꾸기
            </button>
          ) : null}
        </div>

        <div className="mv-cols">
          <div className="stack">
            <section className="panel mv-stack-sm" aria-labelledby="s-route">
              <PanelHead
                id="s-route"
                title={routes.length === 0 ? '구간 만들기' : '구간'}
                action={
                  routes.length > 0 ? (
                    <button type="button" className="btn btn-secondary mv-btn-sm" onClick={() => setAddOpen(true)} disabled={saving}>
                      구간 추가
                    </button>
                  ) : undefined
                }
              />
              {routes.length === 0 ? (
                <div className="form">
                  <RouteFields draft={draft} onChange={(d) => {
                      setDraft(d);
                      setDraftErrors(null);
                    }} touched={touched} idPrefix="rt" serverErrors={draftErrors} />
                </div>
              ) : (
                <>
                  <ul className="choice-list" aria-label="구간">
                    {routes.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          className="choice"
                          aria-pressed={r.id === routeId}
                          onClick={() => {
                            setRouteId(r.id);
                            setFarNotice(null);
                          }}
                          disabled={saving}
                          aria-describedby={r.id === routeId && chosenLine ? 'route-road' : undefined}
                        >
                          <span className="mv-choice-text">
                            <span className="choice-title">{routeLabel(r)}</span>
                            <span className="choice-sub num">편도 {km(r.oneWayKm)}km</span>
                          </span>
                          <Check className="mv-choice-check" size={24} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  {chosen && (
                    <div className="mv-route-note">
                      {chosenLine ? (
                        <p className={chosenLine.cls} id="route-road" aria-live="polite">
                          {chosenLine.text}
                        </p>
                      ) : (
                        <span />
                      )}
                      <button type="button" className="btn-link" onClick={() => setEdit({ route: chosen, oneWay: String(chosen.oneWayKm), busy: false, error: '' })} disabled={saving} aria-label={`구간 ${routeLabel(chosen)} 고치기`}>
                        고치기
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>

            <section className="panel mv-stack-sm" aria-labelledby="s-days">
              <PanelHead id="s-days" title="다녀온 날" count={n > 0 ? `${n}일` : undefined} />
              <Calendar
                mode="multiple"
                value={days}
                onChange={(d) => {
                  setDays(d);
                  setPartial(null);
                }}
                max={today}
                marked={marked}
                label="다녀온 날 고르기"
                legend={['picked', 'marked', 'today']}
              />
              {calLine && (
                <p className={`${calLine.cls} mv-cal-note`} role={calLine.cls === 'field-error' ? 'alert' : undefined} aria-live="polite">
                  {calLine.text}
                </p>
              )}
            </section>
          </div>
          <div className="stack">
            <section className="panel mv-stack-sm" aria-labelledby="s-info">
              <PanelHead
                id="s-info"
                title="운행 정보"
                action={
                  <button type="button" className="btn-link" aria-expanded={infoOpen} aria-controls="p-info" onClick={() => setInfoOpen((o) => !o)} disabled={saving}>
                    {infoOpen ? '접기' : '고치기'}
                  </button>
                }
              />
              {!infoOpen && (
                <p className="mv-info-sum">
                  <DotList items={infoSummary} />
                </p>
              )}
              {infoOpen && (
                <div className="form" id="p-info">
                  <div className="field">
                    <span className="driver-label" id="round-label">
                      왕복 여부
                    </span>
                    <div className="segmented" role="radiogroup" aria-labelledby="round-label">
                      <button type="button" role="radio" aria-checked={round} onClick={() => setRound(true)}>
                        왕복
                      </button>
                      <button type="button" role="radio" aria-checked={!round} onClick={() => setRound(false)}>
                        편도
                      </button>
                    </div>
                  </div>
                  <div className="mv-grid-2">
                    <div className="field">
                      <label htmlFor="p-start">출발 시각</label>
                      <TimeInput id="p-start" value={startTime} onChange={setStartTime} invalid={!!timeError && !TIME_RE.test(startTime)} describedBy={timeError ? 'p-time-e' : undefined} />
                    </div>
                    <div className="field">
                      <label htmlFor="p-end">도착 시각</label>
                      <TimeInput id="p-end" value={endTime} onChange={setEndTime} invalid={!!timeError} describedBy={timeError ? 'p-time-e' : undefined} />
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="p-client">
                      업체 <span className="t-muted">(선택)</span>
                    </label>
                    <input id="p-client" className="input" value={clientName} maxLength={100} autoComplete="off" onChange={(e) => setClientName(e.target.value)} />
                  </div>
                  <ProjectCombobox id="p-project" label="프로젝트" value={project} onChange={setProject} help={false} />
                  <div className="mv-grid-2">
                    <MoneyField id="p-toll" label="통행료" value={costs.toll} onChange={(v) => setCosts({ ...costs, toll: v })} />
                    <MoneyField id="p-parking" label="주차비" value={costs.parking} onChange={(v) => setCosts({ ...costs, parking: v })} />
                    <MoneyField id="p-daily" label="일비" value={costs.daily} onChange={(v) => setCosts({ ...costs, daily: v })} />
                    <MoneyField id="p-holiday" label="휴일 근무" value={costs.holiday} onChange={(v) => setCosts({ ...costs, holiday: v })} />
                    <MoneyField id="p-etc" label="기타" value={costs.etc} onChange={(v) => setCosts({ ...costs, etc: v })} />
                  </div>
                  {carried && <p className="field-hint">{MSG.V2S_06}</p>}
                </div>
              )}
              {timeError && (
                <p className="field-error" id="p-time-e">
                  {timeError}
                </p>
              )}
            </section>
          </div>
        </div>
      </div>
    );
  }

  const showBar = !!vehicle && !registering && !loadError && !!vehicles;
  return (
    <DriverShell className={`mv2${showBar ? ' mv-bar-tall' : ''}`}>
      <AppBar title={MSG.V2C_LABEL.personal} />
      {body}
      {showBar && (
        <ActionBar>
          <div className="mv-bar-sum">
            <strong>
              <DotList items={[`총 ${km(totalKm)}km`, route && n > 0 && total != null && `예상 ${won(total)}`]} />
            </strong>
            {route && n > 0 && (
              <button type="button" className="btn-link" onClick={() => setCostOpen(true)} aria-label="예상 정산 내역 보기">
                내역
              </button>
            )}
          </div>
          {barLine && (
            <p className={barLine.cls} id="save-reason" role={partial || barLine.cls === 'mv-action-warn' ? 'alert' : undefined}>
              {barLine.text}
            </p>
          )}
          <Button variant="primary" block onClick={() => void save()} disabled={!canSave} aria-describedby={barLine ? 'save-reason' : undefined}>
            {saving ? '저장 중' : `${n}일 저장`}
          </Button>
        </ActionBar>
      )}

      {costOpen && route && (
        <Sheet title="예상 정산" onClose={() => setCostOpen(false)}>
          <div className="mv-stack-md">
            <dl className="kv mv-kv">
              <div>
                <dt>
                  하루 거리
                  <span className="mv-kv-sub">
                    편도 {km(route.oneWayKm)}km{round ? ' × 2' : ''}
                  </span>
                </dt>
                <dd>{km(dailyKm)}km</dd>
              </div>
              {fuel != null && rate != null && (
                <div>
                  <dt>
                    유류비
                    <span className="mv-kv-sub">
                      {km(rate)}원 × {km(totalKm)}km
                    </span>
                  </dt>
                  <dd>{won(fuel)}</dd>
                </div>
              )}
              {extras
                .filter(([, v]) => v > 0)
                .map(([label, v]) => (
                  <div key={label}>
                    <dt>
                      {label}
                      <span className="mv-kv-sub">
                        {won(v)} × {n}일
                      </span>
                    </dt>
                    <dd>{won(v * n)}</dd>
                  </div>
                ))}
            </dl>
            {total != null && (
              <>
                <dl className="mv-cost-sum">
                  <dt>예상 정산 금액</dt>
                  <dd>{won(total)}</dd>
                </dl>
                <p className="field-hint">{MSG.V2S_07}</p>
              </>
            )}
          </div>
        </Sheet>
      )}
      {addOpen && (
        <Sheet title="구간 추가" onClose={() => (addBusy ? undefined : setAddOpen(false))}>
          <div className="form">
            <RouteFields draft={addDraft} onChange={(d) => {
                setAddDraft(d);
                setAddErrors(null);
              }} touched={addTouched} idPrefix="rt-add" serverErrors={addErrors} />
            {addError && (
              <p className="field-error" role="alert">
                {addError}
              </p>
            )}
            <Button variant="primary" block onClick={() => void addRoute()} disabled={addBusy}>
              {addBusy ? '저장 중' : '구간 추가'}
            </Button>
          </div>
        </Sheet>
      )}
      {edit && !removing && (
        <Sheet title="구간 고치기" onClose={() => (edit.busy ? undefined : setEdit(null))}>
          <div className="form">
            <p className="mv-route-name">{routeLabel(edit.route)}</p>
            <KmInput
              id="rt-edit-km"
              value={edit.oneWay}
              onChange={(v) => setEdit({ ...edit, oneWay: v, error: '' })}
              error={edit.error}
              line={String(edit.route.oneWayKm) === edit.oneWay.trim() ? roadLine(edit.route) : null}
              describedBy="rt-edit-km-line"
            />
            <Button variant="primary" block onClick={() => void saveEdit()} disabled={edit.busy}>
              {edit.busy ? '저장 중' : '저장'}
            </Button>
            <button type="button" className="btn-link" onClick={() => setRemoving({ route: edit.route, busy: false, error: '' })} disabled={edit.busy}>
              구간 삭제
            </button>
          </div>
        </Sheet>
      )}
      {removing && (
        <ConfirmSheet
          title={MSG.V2S_15}
          body={
            <>
              {routeLabel(removing.route)}
              <br />
              {MSG.V2S_16}
            </>
          }
          confirmLabel="삭제"
          busy={removing.busy}
          error={removing.error}
          onConfirm={() => void removeRoute()}
          onClose={() => setRemoving(null)}
        />
      )}
      {pickingCar && vehicles && (
        <Sheet title="차 고르기" onClose={() => setPickingCar(false)}>
          <ul className="choice-list">
            {vehicles.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  className="choice"
                  aria-pressed={v.id === vehicleId}
                  onClick={() => {
                    setVehicleId(v.id);
                    setPickingCar(false);
                  }}
                >
                  <span className="mv-vehicle">
                    <CarImage model={v.model} category={v.category} className="car-thumb" />
                    <span className="mv-vehicle-id">
                      <span className="choice-title">{v.model}</span>
                      <span className="choice-sub num">{v.plateNo}</span>
                    </span>
                  </span>
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                className="choice choice-add"
                onClick={() => {
                  setPickingCar(false);
                  setRegistering(true);
                }}
              >
                <span className="choice-title">내 차 등록</span>
              </button>
            </li>
          </ul>
        </Sheet>
      )}
    </DriverShell>
  );
}
