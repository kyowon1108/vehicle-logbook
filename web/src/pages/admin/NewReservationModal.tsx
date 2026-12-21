// 새 예약 창(배차 현황 [새 예약]·시간표 빈 칸 누름)
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ReservationConflictError, createReservation, errorMessage, searchEmployees } from '../../api/client';
import type { Employee, ReservationConflict, Vehicle } from '../../api/types';
import { DateInput, isValidYmd } from '../../components/DateInput';
import { Button } from '../../components/ui';
import { EmployeePicker, VehiclePicker, fmtGridDate } from '../../components/admin';
import { EMPTY_CELL, fmtTimeOnly, fmtYmd, ms } from '../../format';
import { MSG } from '../../messages';
import { Modal } from './AdminLayout';

const DS = MSG.V2A_DISPATCH;
const U = MSG.V2A_UI;
const W = MSG.WS_DISPATCH;

export interface NewRsvSeed {
  /** 빈 칸이면 '' (예약자·차량을 직접 고른다) */
  vehicleId: string;
  date: string;
  startTime: string;
  endDate: string;
  endTime: string;
}

export function NewReservationModal({
  seed,
  vehicles,
  onClose,
  onCreated,
  onToast,
}: {
  seed: NewRsvSeed;
  vehicles: Vehicle[];
  onClose: () => void;
  onCreated: () => void;
  onToast: (msg: string) => void;
}) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [vehicleId, setVehicleId] = useState(seed.vehicleId);
  const [startDate, setStartDate] = useState(seed.date);
  const [startTime, setStartTime] = useState(seed.startTime);
  const [endDate, setEndDate] = useState(seed.endDate);
  const [endTime, setEndTime] = useState(seed.endTime);
  const [destination, setDestination] = useState('');
  const [usage, setUsage] = useState<'general' | 'commute'>('general');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<{ emp?: boolean; veh?: boolean }>({});
  const [conflict, setConflict] = useState<ReservationConflict | null>(null);

  const availVehicles = useMemo(
    () => vehicles.filter((v) => v.kind === 'corporate' && !v.deletedAt && v.status !== 'maintenance'),
    [vehicles],
  );

  useEffect(() => {
    searchEmployees('')
      .then(setEmployees)
      .catch(() => undefined);
  }, []);

  // 정기검사·의무보험이 지난 차: 막지는 않고 한 줄 알린다
  const legal = availVehicles.find((v) => v.id === vehicleId)?.legalAlert;
  const legalWarn = legal?.expired || legal?.level === 'overdue' ? W.legalWarn(legal.label, fmtGridDate(legal.date)) : null;

  // 빠진 칸 수(저장을 누른 뒤에만 센다). 칸을 채우면 위 띠도 줄거나 사라진다
  const missing = Number(Boolean(fieldErr.emp)) + Number(Boolean(fieldErr.veh));

  const applySuggested = () => {
    if (!conflict?.suggestedStartAt || !conflict.suggestedEndAt) return;
    const sYmd = fmtYmd(conflict.suggestedStartAt);
    const eYmd = fmtYmd(conflict.suggestedEndAt);
    if (sYmd !== EMPTY_CELL) setStartDate(sYmd);
    if (eYmd !== EMPTY_CELL) setEndDate(eYmd);
    setStartTime(fmtTimeOnly(conflict.suggestedStartAt));
    setEndTime(fmtTimeOnly(conflict.suggestedEndAt));
    setConflict(null);
    setErr(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const normStart = /^\d:\d{2}$/.test(startTime) ? `0${startTime}` : startTime;
    const normEnd = /^\d:\d{2}$/.test(endTime) ? `0${endTime}` : endTime;
    if (!employeeId || !vehicleId) {
      const fe = { emp: !employeeId, veh: !vehicleId };
      setFieldErr(fe);
      setErr(null);
      setConflict(null);
      document.getElementById(fe.emp ? 'nr-emp' : 'nr-veh')?.focus();
      return;
    }
    setFieldErr({});
    if (!isValidYmd(startDate) || !isValidYmd(endDate) || !/^\d{2}:\d{2}$/.test(normStart) || !/^\d{2}:\d{2}$/.test(normEnd)) {
      setErr(MSG.FLD_08('예약 일시를'));
      return;
    }
    const startIso = `${startDate}T${normStart}:00+09:00`;
    const endIso = `${endDate}T${normEnd}:00+09:00`;
    if (ms(endIso) <= ms(startIso)) {
      setErr(MSG.FLD_04);
      return;
    }
    setSubmitting(true);
    setErr(null);
    setConflict(null);
    try {
      await createReservation({
        vehicleId,
        employeeId,
        startAt: startIso,
        endAt: endIso,
        usage,
        destination: destination.trim(),
        projectCode: '',
      });
      onToast(DS.newRsvSaved);
      onCreated();
      onClose();
    } catch (error) {
      if (error instanceof ReservationConflictError) {
        setConflict(error.conflict);
      }
      setErr(errorMessage(error, 'save'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title={DS.newRsvTitle} size="wide" showCloseIcon onClose={() => !submitting && onClose()}>
      <form onSubmit={handleSubmit}>
        <div className="modal-body">
          {missing > 0 && !err && (
            <div className="notice notice-danger" role="alert">
              {W.checkInput(missing)}
            </div>
          )}
          {err && (
            <div className="notice notice-danger" role="alert">
              <div>{err}</div>
              {conflict?.suggestedStartAt && conflict.suggestedEndAt && (
                <div className="notice-row" style={{ marginTop: 8 }}>
                  <span className="tnum">
                    {MSG.RSV_09(fmtTimeOnly(conflict.suggestedStartAt), fmtTimeOnly(conflict.suggestedEndAt))}
                  </span>
                  <Button type="button" variant="secondary" onClick={applySuggested}>
                    {DS.useSuggestedSlot}
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="fields-2">
            <div className="field">
              <label htmlFor="nr-emp">{DS.newRsvEmployee}</label>
              <EmployeePicker
                id="nr-emp"
                employees={employees}
                value={employeeId}
                invalid={fieldErr.emp}
                ariaLabel={DS.newRsvEmployee}
                onChange={(v) => {
                  setEmployeeId(v);
                  setFieldErr((f) => ({ ...f, emp: false }));
                }}
              />
              {fieldErr.emp && <p className="field-error">{W.pickEmployeeErr}</p>}
            </div>

            <div className="field">
              <label htmlFor="nr-veh">{DS.newRsvVehicle}</label>
              <VehiclePicker
                id="nr-veh"
                vehicles={availVehicles}
                value={vehicleId}
                onChange={(v) => {
                  setVehicleId(v);
                  setFieldErr((f) => ({ ...f, veh: false }));
                }}
                allowAll={false}
                ariaLabel={MSG.WS_PICK.pick}
                invalid={fieldErr.veh}
                width="100%"
              />
              {fieldErr.veh && <p className="field-error">{W.pickVehicleErr}</p>}
              {legalWarn && <p className="field-hint t-warn-txt">{legalWarn}</p>}
            </div>
          </div>

          <div className="fields-2">
            <div className="field">
              <label htmlFor="nr-sdate">{DS.newRsvDate}</label>
              <DateInput
                id="nr-sdate"
                value={startDate}
                ariaLabel={DS.newRsvDate}
                required
                onChange={(v) => {
                  setStartDate(v);
                  if (endDate < v) setEndDate(v);
                }}
              />
            </div>

            <div className="field">
              <label htmlFor="nr-stime">{DS.newRsvStartTime}</label>
              <input
                id="nr-stime"
                type="text"
                inputMode="numeric"
                className="input tnum"
                maxLength={5}
                placeholder="09:00"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
          </div>

          <div className="fields-2">
            <div className="field">
              <label htmlFor="nr-edate">{DS.newRsvEndDate}</label>
              <DateInput id="nr-edate" value={endDate} ariaLabel={DS.newRsvEndDate} required onChange={setEndDate} />
            </div>

            <div className="field">
              <label htmlFor="nr-etime">{DS.newRsvEndTime}</label>
              <input
                id="nr-etime"
                type="text"
                inputMode="numeric"
                className="input tnum"
                maxLength={5}
                placeholder="11:00"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>

          <div className="fields-2">
            <div className="field">
              <label htmlFor="nr-dest">{W.destOptional}</label>
              <input
                id="nr-dest"
                type="text"
                className="input"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              />
            </div>

            <div className="field">
              <label>{DS.newRsvUsage}</label>
              <div className="tabs tabs-block" role="radiogroup" aria-label={DS.newRsvUsage}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={usage === 'general'}
                  onClick={() => setUsage('general')}
                >
                  {DS.newRsvUsageGeneral}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={usage === 'commute'}
                  onClick={() => setUsage('commute')}
                >
                  {DS.newRsvUsageCommute}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="modal-actions">
          <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
            {U.close}
          </Button>
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? U.processing : DS.newRsvSubmit}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

