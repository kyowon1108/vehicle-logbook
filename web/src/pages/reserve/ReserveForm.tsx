// 새 예약 · 예약 변경(목업 m8b-reserve-new 휴대폰, w3-reserve-new 사원용 PC 창).
// 날짜·시간 → 쓸 수 있는 차 / 쓸 수 없는 차(이유) → 목적지·방문 목적 → [예약하기].
// 같은 사람이 같은 시간에 다른 예약이 있으면 시간 칸 바로 아래에 알리고 [예약하기]를 막는다(서버 409 EMPLOYEE_RESERVATION_CONFLICT와 같음).
import { CarImg } from '../../components/CarImg';
import { X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createReservation, errorMessage, getReservation, isApiError, newRequestId, updateReservation } from '../../api/client';
import type { Employee, Reservation } from '../../api/types';
import { DateInput } from '../../components/DateInput';
import { WmAppBar, WmCarName, hmRange, mdDayOf } from '../../components/WmParts';
import { MSG } from '../../messages';
import { reservationOptions, type ReservationOption, type ReservationOptions } from './options';
import { addDays, combineDateTime, toDateStr, toTimeStr } from './reserveHelpers';

const W = MSG.WM;

/** 쓸 수 없는 이유. myId를 주면 본인 예약은 "내 예약" */
export function reasonText(o: Pick<ReservationOption, 'reason' | 'employeeName'> & { reservation?: Reservation | null }, myId?: string): string {
  const mine = !!myId && o.reservation?.employeeId === myId;
  switch (o.reason) {
    case 'in_use':
      return mine ? W.reasonMyInUse : W.reasonInUse(o.employeeName);
    case 'reserved':
      return mine ? W.reasonMine : W.reasonReserved(o.employeeName);
    case 'maintenance':
      return W.reasonMaintenance;
    case 'inspection_expired':
      return W.reasonInspection;
    default:
      return '';
  }
}

/** 시각 고르기: 10분 단위 24시간 글자("15:00"). 브라우저 time 칸은 언어 설정에 따라 "03:00 PM"으로 보여서 쓰지 않는다 */
const TIME_STEPS = Array.from({ length: 144 }, (_, k) => `${String(Math.floor(k / 6)).padStart(2, '0')}:${String((k % 6) * 10).padStart(2, '0')}`);

function TimeSelect({ value, onChange, className, label, invalid }: { value: string; onChange: (v: string) => void; className: string; label?: string; invalid?: boolean }) {
  const list = value && !TIME_STEPS.includes(value) ? [...TIME_STEPS, value].sort() : TIME_STEPS;
  return (
    <select className={`${className} wm-num wm-time`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined}>
      {list.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </select>
  );
}

/** 처음 시간: 다음 정시부터 2시간. 18시가 넘었으면 내일 09:00 */
function defaultSlot(): { date: string; start: string; end: string } {
  const now = new Date();
  const today = toDateStr(now);
  const h = Number(toTimeStr(now).slice(0, 2)) + 1;
  if (h > 18) return { date: addDays(today, 1), start: '09:00', end: '11:00' };
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date: today, start: `${pad(h)}:00`, end: `${pad(Math.min(h + 2, 23))}:00` };
}

export interface ReserveFormProps {
  employee: Employee;
  /** 변경이면 예약 ID */
  editId?: string | null;
  /** 처음 고를 차·날짜(주소 ?car= &date=) */
  initialCar?: string | null;
  initialDate?: string | null;
  onDone: (toast: string) => void;
  onClose: () => void;
}

function useReserveForm({ employee, editId, initialCar, initialDate }: ReserveFormProps) {
  const slot = useMemo(defaultSlot, []);
  const [date, setDate] = useState(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : slot.date);
  const [start, setStart] = useState(slot.start);
  const [end, setEnd] = useState(slot.end);
  const [vehicleId, setVehicleId] = useState<string | null>(initialCar ?? null);
  const [destination, setDestination] = useState('');
  const [purpose, setPurpose] = useState('');
  const [editing, setEditing] = useState<Reservation | null>(null);
  const [loadError, setLoadError] = useState('');
  const [options, setOptions] = useState<ReservationOptions | null>(null);
  const [optError, setOptError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [serverConflict, setServerConflict] = useState<Reservation | null>(null);
  const requestId = useRef(newRequestId());

  // 변경: 예약을 불러와 칸을 채운다
  useEffect(() => {
    if (!editId) return;
    getReservation(editId)
      .then((r) => {
        setEditing(r);
        const s = new Date(r.startAt);
        const e = new Date(r.endAt);
        setDate(toDateStr(s));
        setStart(toTimeStr(s));
        setEnd(toTimeStr(e));
        setVehicleId(r.vehicleId);
        setDestination(r.destination ?? '');
        setPurpose(r.purpose ?? '');
      })
      .catch(() => setLoadError(MSG.ERR_02));
  }, [editId]);

  const startAt = combineDateTime(date, start);
  const endAt = combineDateTime(date, end);
  const timeError = startAt && endAt && new Date(endAt) <= new Date(startAt) ? W.endBeforeStart : '';
  const ready = !!startAt && !!endAt && !timeError && (!editId || !!editing);

  const seq = useRef(0);
  const loadOptions = useCallback(() => {
    if (!ready || !startAt || !endAt) {
      setOptions(null);
      return;
    }
    const id = ++seq.current;
    setOptError(false);
    reservationOptions(startAt, endAt, employee.id, editId ?? undefined)
      .then((o) => {
        if (id === seq.current) setOptions(o);
      })
      .catch(() => {
        if (id === seq.current) setOptError(true);
      });
  }, [ready, startAt, endAt, employee.id, editId]);

  useEffect(() => {
    setServerConflict(null);
    const t = window.setTimeout(loadOptions, 200);
    return () => window.clearTimeout(t);
  }, [loadOptions]);

  const usable = options?.options.filter((o) => o.available) ?? [];
  const unusable = options?.options.filter((o) => !o.available) ?? [];
  // 고른 차가 그 시간에 쓸 수 없게 되면 고른 것을 푼다
  useEffect(() => {
    if (!options || !vehicleId) return;
    if (!options.options.some((o) => o.available && o.vehicle.id === vehicleId)) setVehicleId(null);
  }, [options, vehicleId]);

  const conflict = serverConflict ?? options?.employeeConflict ?? null;
  const conflictText = conflict ? W.myConflict(`${mdDayOf(conflict.startAt)} ${hmRange(conflict.startAt, conflict.endAt)}`, conflict.model || '') : '';
  const canSubmit = ready && !!vehicleId && !conflict && !busy;

  const submit = async (): Promise<string | null> => {
    if (!canSubmit || !startAt || !endAt || !vehicleId) return null;
    setBusy(true);
    setSaveError('');
    try {
      if (editId) {
        await updateReservation(editId, { employeeId: employee.id, vehicleId, startAt, endAt, destination, purpose });
        return W.toastChanged;
      }
      await createReservation({ vehicleId, employeeId: employee.id, startAt, endAt, usage: 'general', destination, projectCode: '', purpose }, requestId.current);
      // RSV-02: 예약 생성은 알리지 않는다(목록에 새 예약이 보임)
      return '';
    } catch (err) {
      if (isApiError(err, 'EMPLOYEE_RESERVATION_CONFLICT') && err.conflict?.reservation) {
        setServerConflict(err.conflict.reservation);
      } else {
        setSaveError(errorMessage(err, 'save'));
        if (isApiError(err, 'RESERVATION_CONFLICT', 'VEHICLE_UNAVAILABLE')) loadOptions();
      }
      requestId.current = newRequestId();
      return null;
    } finally {
      setBusy(false);
    }
  };

  return {
    date, setDate, start, setStart, end, setEnd, vehicleId, setVehicleId, destination, setDestination, purpose, setPurpose,
    usable, unusable, options, optError, loadOptions, loadError, timeError, conflictText, canSubmit, busy, saveError, submit, ready,
  };
}

type Form = ReturnType<typeof useReserveForm>;

function Alerts({ f }: { f: Form }) {
  return (
    <>
      {f.timeError && (
        <p className="wm-err" role="alert">
          {f.timeError}
        </p>
      )}
      {f.conflictText && (
        <p className="wm-notice" role="alert">
          {f.conflictText}
        </p>
      )}
    </>
  );
}

function OptionsState({ f }: { f: Form }) {
  if (f.optError)
    return (
      <p className="wm-notice danger" role="alert">
        {MSG.ERR_02}{' '}
        <button type="button" className="wm-btn-text" onClick={f.loadOptions}>
          {W.retry}
        </button>
      </p>
    );
  if (f.ready && !f.options)
    return (
      <p className="wm-why" role="status">
        {W.loading}
      </p>
    );
  return null;
}

/** 휴대폰: 화면 하나(뒤로 + 제목, 아래 고정 [예약하기]) */
export function ReserveFormMobile(props: ReserveFormProps) {
  const f = useReserveForm(props);
  const title = props.editId ? W.editReservation : W.newReservation;
  const go = async () => {
    const toast = await f.submit();
    if (toast !== null) props.onDone(toast);
  };
  return (
    <>
      <WmAppBar title={title} onBack={props.onClose} />
      {f.loadError && (
        <p className="wm-notice danger" role="alert">
          {f.loadError}
        </p>
      )}
      <div className="wm-field">
        <label htmlFor="rf-date">{W.date}</label>
        <DateInput id="rf-date" className="wm-date" value={f.date} onChange={(v) => v && f.setDate(v)} ariaLabel={W.date} required />
      </div>
      <div className="wm-field">
        <span className="wm-label" id="rf-time">
          {W.time}
        </span>
        <div className="wm-pair" role="group" aria-labelledby="rf-time">
          <TimeSelect className="wm-input" label={W.start} value={f.start} onChange={f.setStart} invalid={!!f.timeError} />
          <span className="wm-tilde" aria-hidden="true">
            ~
          </span>
          <TimeSelect className="wm-input" label={W.end} value={f.end} onChange={f.setEnd} invalid={!!f.timeError} />
        </div>
        <Alerts f={f} />
      </div>

      <div className="wm-scroll" style={{ marginTop: 4 }}>
        <p className="wm-group-k" id="rf-usable">
          {W.usable}
        </p>
        <OptionsState f={f} />
        {f.options && (
          <div className="wm-panel" role="radiogroup" aria-labelledby="rf-usable">
            {f.usable.length === 0 ? (
              <p className="wm-empty">{W.noUsable}</p>
            ) : (
              f.usable.map((o) => {
                const on = f.vehicleId === o.vehicle.id;
                return (
                  <button key={o.vehicle.id} type="button" role="radio" aria-checked={on} className={`wm-li${on ? ' sel' : ''}`} onClick={() => f.setVehicleId(o.vehicle.id)}>
                    <span className={`wm-radio${on ? ' on' : ''}`} aria-hidden="true" />
                    <CarImg model={o.vehicle.model} category={o.vehicle.category} />
                    <span className="wm-li-main">
                      <span className="wm-l1">
                        <WmCarName model={o.vehicle.model} plate={o.vehicle.plateNo} />
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}
        {f.unusable.length > 0 && (
          <>
            <p className="wm-group-k">{W.unusable}</p>
            <div className="wm-panel">
              {f.unusable.map((o) => (
                <div key={o.vehicle.id} className="wm-li off" aria-disabled="true">
                  <CarImg model={o.vehicle.model} category={o.vehicle.category} />
                  <div className="wm-li-main">
                    <p className="wm-l1">
                      <WmCarName model={o.vehicle.model} plate={o.vehicle.plateNo} />
                    </p>
                    <p className="wm-why">{reasonText(o, props.employee.id)}</p>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

      </div>
      <div className="wm-cols" style={{ marginTop: 8, marginBottom: 12 }}>
        <div className="wm-field">
          <label htmlFor="rf-dest">{W.destination}</label>
          <input id="rf-dest" className="wm-input" value={f.destination} maxLength={100} onChange={(e) => f.setDestination(e.target.value)} />
        </div>
        <div className="wm-field">
          <label htmlFor="rf-purpose">{W.purpose}</label>
          <input id="rf-purpose" className="wm-input" value={f.purpose} maxLength={100} onChange={(e) => f.setPurpose(e.target.value)} />
        </div>
      </div>
      {f.saveError && (
        <p className="wm-notice danger" role="alert">
          {f.saveError}
        </p>
      )}
      <div className="wm-bar">
        <button type="button" className="wm-btn wm-btn-primary wm-btn-block" disabled={!f.canSubmit} aria-busy={f.busy || undefined} onClick={go}>
          {props.editId ? W.submitChange : W.submit}
        </button>
      </div>
    </>
  );
}

/** 사원용 PC: 예약 표 위에 뜨는 창 */
export function ReserveFormModal(props: ReserveFormProps) {
  const f = useReserveForm(props);
  const title = props.editId ? W.editReservation : W.newReservation;
  const ref = useRef<HTMLDivElement>(null);
  const onClose = props.onClose;
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const go = async () => {
    const toast = await f.submit();
    if (toast !== null) props.onDone(toast);
  };
  return (
    <div className="wm-dim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="wm-modal" role="dialog" aria-modal="true" aria-labelledby="rfm-title">
        <div className="wm-modal-head">
          <h2 id="rfm-title">{title}</h2>
          <button type="button" className="wm-icon-btn" aria-label={W.close} onClick={onClose}>
            <X size={22} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        {f.loadError && (
          <p className="wm-notice danger" role="alert">
            {f.loadError}
          </p>
        )}
        <div className="wm-form">
          <div>
            <div className="wm-form-row three">
              <label>
                {W.date}
                <DateInput className="wm-date wm-date-pin" value={f.date} onChange={(v) => v && f.setDate(v)} ariaLabel={W.date} required />
              </label>
              <label>
                {W.start}
                <TimeSelect className="wm-pin" value={f.start} onChange={f.setStart} invalid={!!f.timeError} />
              </label>
              <label>
                {W.end}
                <TimeSelect className="wm-pin" value={f.end} onChange={f.setEnd} invalid={!!f.timeError} />
              </label>
            </div>
            <Alerts f={f} />
          </div>
          <div className="wm-carscroll">
            <p className="wm-grp-k" id="rfm-usable">
              {W.usable}
            </p>
            <OptionsState f={f} />
            {f.options && (
              <div className="wm-cars" role="radiogroup" aria-labelledby="rfm-usable">
                {f.usable.length === 0 ? (
                  <p className="wm-why">{W.noUsable}</p>
                ) : (
                  f.usable.map((o) => (
                    <button key={o.vehicle.id} type="button" role="radio" aria-checked={f.vehicleId === o.vehicle.id} className="wm-opt" onClick={() => f.setVehicleId(o.vehicle.id)}>
                      <span className="wm-r" aria-hidden="true" />
                      <b>{o.vehicle.model}</b> <span className="plate">{o.vehicle.plateNo}</span>
                    </button>
                  ))
                )}
              </div>
            )}
            {f.unusable.length > 0 && (
              <>
                <p className="wm-grp-k">{W.unusable}</p>
                <div className="wm-cars">
                  {f.unusable.map((o) => (
                    <div key={o.vehicle.id} className="wm-opt off" aria-disabled="true">
                      <span className="wm-num">
                        {o.vehicle.model} {o.vehicle.plateNo}
                      </span>
                      <small>{reasonText(o, props.employee.id)}</small>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="wm-form-row two">
            <label>
              {W.destination}
              <input className="wm-pin" value={f.destination} maxLength={100} onChange={(e) => f.setDestination(e.target.value)} />
            </label>
            <label>
              {W.purpose}
              <input className="wm-pin" value={f.purpose} maxLength={100} onChange={(e) => f.setPurpose(e.target.value)} />
            </label>
          </div>
        </div>
        {f.saveError && (
          <p className="wm-notice danger" role="alert">
            {f.saveError}
          </p>
        )}
        <div className="wm-modal-foot">
          <button type="button" className="wm-pbtn wm-pbtn-s" onClick={onClose}>
            {W.close}
          </button>
          <button type="button" className="wm-pbtn wm-pbtn-p" disabled={!f.canSubmit} aria-busy={f.busy || undefined} onClick={go}>
            {props.editId ? W.submitChange : W.submit}
          </button>
        </div>
      </div>
    </div>
  );
}
