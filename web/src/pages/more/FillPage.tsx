// SCR-D08 마무리된 운행 보완(/my/trips/:id/fill).
// 다음 운행 출발값으로 마무리된 운행(V2-06)에 도착지·출발/도착 일시를 채운다(FR-112, FR-115, S7: 예약 목적지 미리 채움, A11: 한국식 날짜 칸).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { ApiError, errorMessage, getTrip, isApiError } from '../../api/client';
import { kstDay, t2ms } from '../../api/rules';
import type { Trip } from '../../api/types';
import { mdHm, supplementTrip, useRequestId, v2ErrorMessage } from '../../api/flow';
import { DateInput } from '../../components/DateInput';
import { DotList, dayShort, todayKst } from '../../components/flow';
import { DriverShell } from '../../components/DriverShell';
import { CarImage } from '../../components/VehicleBlock';
import { ActionBar, AppBar, Button } from '../../components/ui';
import { km, toKstIso } from '../../format';
import { MSG } from '../../messages';
import {
  ErrorBand,
  FUTURE_SLACK_MS,
  Loading,
  TimeInput,
  currentEmployee,
  joinDayTimeMs,
  splitIsoDayTime,
  withMock,
} from './common';
import './more.css';

const L = MSG.V2C_LABEL;

export function FillPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const employee = currentEmployee();
  const rid = useRequestId();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'notfound' | 'error'>('loading');
  const [nextStart, setNextStart] = useState<string | null>(null);
  const [destination, setDestination] = useState('');
  /** 출발·도착 날짜(YYYY-MM-DD, A11 DateInput)와 시각(HH:MM, 24시간 글자 칸). 기본은 접혀 있음 */
  const [timeOpen, setTimeOpen] = useState(false);
  const [startDay, setStartDay] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endDay, setEndDay] = useState('');
  const [endTime, setEndTime] = useState('');
  const [objection, setObjection] = useState('');
  const [objectionOpen, setObjectionOpen] = useState(false);
  const [touched, setTouched] = useState(false);
  const [left, setLeft] = useState<{ dest?: boolean; time?: boolean }>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [serverTimeError, setServerTimeError] = useState('');
  const destRef = useRef<HTMLInputElement>(null);
  const startTimeRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const objectionRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(() => {
    if (!id) return;
    setState('loading');
    getTrip(id)
      .then(async (t) => {
        setTrip(t);
        setDestination((t.destination ?? '').trim() || (t.suggestedDestination ?? '').trim());
        const s = splitIsoDayTime(t.startedAt);
        setStartDay(s.day);
        setStartTime(s.time);
        const e = splitIsoDayTime(t.endedAt ?? t.startedAt);
        setEndDay(e.day);
        setEndTime(e.time);
        setTimeOpen(false);
        let next = t.closedBy?.at ?? null;
        if (t.closedBy?.tripId) {
          try {
            next = (await getTrip(t.closedBy.tripId)).startedAt;
          } catch {
            /* 마무리된 시각으로 */
          }
        }
        setNextStart(next);
        setState('ok');
      })
      .catch((err) => setState(err instanceof ApiError && err.status === 404 ? 'notfound' : 'error'));
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  if (!employee) return <Navigate to={withMock('/login')} replace />;

  const startMs = joinDayTimeMs(startDay, startTime);
  const endMs = joinDayTimeMs(endDay, endTime);
  const origStart = trip ? splitIsoDayTime(trip.startedAt) : { day: '', time: '' };
  const origEnd = trip ? splitIsoDayTime(trip.endedAt ?? trip.startedAt) : { day: '', time: '' };
  const startTimeChanged = Boolean(trip) && (startDay !== origStart.day || startTime !== origStart.time);
  const nextMs = nextStart ? t2ms(nextStart) : Number.NaN;
  const nowMs = Date.now();
  const destError = !destination.trim() ? MSG.FLD_01('도착지를') : '';
  let timeError = '';
  let timeErrorTarget: 'start' | 'end' = 'end';
  if (!Number.isFinite(startMs)) {
    timeError = MSG.FLD_01('출발 일시를');
    timeErrorTarget = 'start';
  } else if (!Number.isFinite(endMs)) {
    timeError = MSG.FLD_01('도착 일시를');
  } else if (startMs > nowMs + FUTURE_SLACK_MS) {
    timeError = MSG.TIME_IN_FUTURE;
    timeErrorTarget = 'start';
  } else if (endMs <= startMs) {
    timeError = MSG.VAL_02;
  } else if (Number.isFinite(nextMs) && endMs > nextMs) {
    timeError = MSG.V2_61(mdHm(nextMs));
  } else if (endMs > nowMs + FUTURE_SLACK_MS) {
    timeError = MSG.TIME_IN_FUTURE;
  }
  const shownTimeError = serverTimeError || (touched || left.time ? timeError : '');
  const shownDestError = touched || left.dest ? destError : '';
  if (state === 'ok' && trip && !trip.needsSupplement) return <Navigate to={withMock(`/my/trips/${trip.id}`)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!trip || saving) return;
    if (destError) {
      destRef.current?.focus();
      return;
    }
    if (timeError) {
      if (!timeOpen) setTimeOpen(true);
      window.setTimeout(() => {
        (timeErrorTarget === 'start' ? startTimeRef : timeRef).current?.focus();
      }, 0);
      return;
    }
    setSaving(true);
    setSaveError('');
    setServerTimeError('');
    try {
      await supplementTrip(trip.id, {
        employeeId: employee.id,
        destination: destination.trim(),
        ...(startTimeChanged ? { startedAt: toKstIso(new Date(startMs)) } : {}),
        endedAt: toKstIso(new Date(endMs)),
        objection: objection.trim() || undefined,
      });
      rid.renew();
      navigate(withMock('/my'), { replace: true });
    } catch (err) {
      setSaving(false);
      if (isApiError(err, 'TIME_REVERSED', 'END_AFTER_NEXT_START', 'TIME_IN_FUTURE')) {
        setTimeOpen(true);
        setServerTimeError(v2ErrorMessage(err, { nextStartAt: nextStart ?? undefined }) ?? errorMessage(err, 'save'));
        window.setTimeout(() => {
          (err.field === 'startedAt' ? startTimeRef : timeRef).current?.focus();
        }, 0);
        return;
      }
      if (isApiError(err, 'NOT_CLOSED_BY_NEXT')) {
        setSaveError(v2ErrorMessage(err) ?? errorMessage(err, 'save'));
        load();
        return;
      }
      setSaveError(v2ErrorMessage(err) ?? errorMessage(err, 'save'));
    }
  };

  let body;
  if (state === 'loading') body = <Loading />;
  else if (state === 'error') body = <ErrorBand message={MSG.ERR_02} onRetry={load} />;
  else if (state === 'notfound' || !trip) {
    body = (
      <div className="panel empty">
        <p>{MSG.EMP_01}</p>
        <div className="empty-actions">
          <Button variant="secondary" onClick={() => navigate(withMock('/my'))}>
            내 기록으로 돌아가기
          </Button>
        </div>
      </div>
    );
  } else {
    const today = todayKst();
    const maxDay = kstDay(Number.isFinite(nextMs) ? Math.min(nextMs, nowMs) : nowMs) || today;
    const shownStartDay = startDay || origStart.day;
    const shownStartHm = startTime || origStart.time;
    const shownEndDay = endDay || origEnd.day;
    const shownEndHm = endTime || origEnd.time;
    const whenParts = [
      L.startWhen(`${dayShort(shownStartDay)} ${shownStartHm}`),
      L.endWhen(shownEndDay === shownStartDay ? shownEndHm : `${dayShort(shownEndDay)} ${shownEndHm}`),
    ];
    const suggested = (trip.suggestedDestination ?? '').trim();
    const showSuggestedHint = !shownDestError && !(trip.destination ?? '').trim() && Boolean(suggested) && destination.trim() === suggested;
    body = (
      <form id="fill-form" className="stack" onSubmit={submit} noValidate>
        {saveError && <ErrorBand message={saveError} onRetry={() => document.getElementById('fill-form')?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))} busy={saving} />}
        <div className="mv-vehicle">
          <CarImage model={trip.model} className="car-thumb" />
          <div className="mv-vehicle-id">
            <span className="mv-vehicle-model">{trip.model}</span>
            <span className="mv-vehicle-plate">{trip.plateNo}</span>
          </div>
        </div>

        <section className="panel form" aria-labelledby="fill-arrive">
          <h2 className="mv-panel-title" id="fill-arrive">
            도착 정보
          </h2>
          <div className="field">
            <label htmlFor="fill-dest">도착지</label>
            <input
              id="fill-dest"
              ref={destRef}
              className="input"
              value={destination}
              maxLength={100}
              autoComplete="off"
              onChange={(e) => setDestination(e.target.value)}
              onBlur={() => setLeft((l) => ({ ...l, dest: true }))}
              aria-invalid={shownDestError ? true : undefined}
              aria-describedby={shownDestError ? 'fill-dest-e' : showSuggestedHint ? 'fill-dest-h' : undefined}
            />
            {shownDestError ? (
              <p className="field-error" id="fill-dest-e">
                {shownDestError}
              </p>
            ) : showSuggestedHint ? (
              <p className="field-hint" id="fill-dest-h">
                {MSG.V2M_03}
              </p>
            ) : null}
          </div>

          <div className="field">
            <span className="fill-when-label">{L.tripDateTime}</span>
            <div className="fill-when-row">
              <DotList className="fill-when" items={whenParts} />
              {timeOpen ? (
                <button
                  type="button"
                  className="btn-link fill-time-btn"
                  onClick={() => {
                    setStartDay(origStart.day);
                    setStartTime(origStart.time);
                    setEndDay(origEnd.day);
                    setEndTime(origEnd.time);
                    setServerTimeError('');
                    setTimeOpen(false);
                  }}
                >
                  {L.revert}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-link fill-time-btn"
                  aria-expanded={false}
                  onClick={() => setTimeOpen(true)}
                >
                  {L.fixTime}
                </button>
              )}
            </div>

            {timeOpen && (
              <div className="fill-time-box">
                <div className="field">
                  <label htmlFor="fill-start-time">{L.startDateTime}</label>
                  <div className="mv-grid-2">
                    <DateInput
                      id="fill-start-day"
                      value={startDay}
                      max={endDay && endDay < maxDay ? endDay : maxDay}
                      ariaLabel={L.startDateLabel}
                      required
                      invalid={!!shownTimeError}
                      onChange={(d) => {
                        if (d) {
                          setStartDay(d);
                          setServerTimeError('');
                        }
                      }}
                    />
                    <TimeInput
                      id="fill-start-time"
                      inputRef={startTimeRef}
                      value={startTime}
                      label={L.startTimeLabel}
                      onChange={(v) => {
                        setStartTime(v);
                        setServerTimeError('');
                      }}
                      onBlur={() => setLeft((l) => ({ ...l, time: true }))}
                      invalid={!!shownTimeError}
                      describedBy={shownTimeError ? 'fill-time-e' : 'fill-time-h'}
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="fill-time">{L.endDateTime}</label>
                  <div className="mv-grid-2">
                    <DateInput
                      id="fill-day"
                      value={endDay}
                      min={startDay || undefined}
                      max={maxDay}
                      ariaLabel={L.endDateLabel}
                      required
                      invalid={!!shownTimeError}
                      onChange={(d) => {
                        if (d) {
                          setEndDay(d);
                          setServerTimeError('');
                        }
                      }}
                    />
                    <TimeInput
                      id="fill-time"
                      inputRef={timeRef}
                      value={endTime}
                      label={L.endTimeLabel}
                      onChange={(v) => {
                        setEndTime(v);
                        setServerTimeError('');
                      }}
                      onBlur={() => setLeft((l) => ({ ...l, time: true }))}
                      invalid={!!shownTimeError}
                      describedBy={shownTimeError ? 'fill-time-e' : 'fill-time-h'}
                    />
                  </div>
                </div>
              </div>
            )}

            {shownTimeError ? (
              <p className="field-error" id="fill-time-e" role="alert">
                {shownTimeError}
              </p>
            ) : (
              Number.isFinite(nextMs) && (
                <p className="field-hint" id="fill-time-h">
                  다음 운행 출발 <span className="nw">{mdHm(nextMs)}</span>
                </p>
              )
            )}
          </div>
        </section>

        <section className="panel mv-stack-md" aria-label="마무리된 운행">
          <dl className="kv mv-kv">
            <div>
              <dt>출발</dt>
              <dd>
                <DotList items={[`${dayShort(shownStartDay)} ${shownStartHm}`, (trip.origin ?? '').trim()]} />
              </dd>
            </div>
            <div>
              <dt>출발 누적 주행거리</dt>
              <dd className="num">{trip.startOdo != null ? `${km(trip.startOdo)}km` : '-'}</dd>
            </div>
          </dl>
          <div className="mv-readout" aria-describedby="end-odo-hint">
            <span className="mv-readout-label">도착 누적 주행거리</span>
            <strong className="num">
              {trip.endOdo != null ? km(trip.endOdo) : '-'}
              <small>km</small>
            </strong>
          </div>
          <p className="field-hint" id="end-odo-hint">
            {MSG.V2_19}
          </p>
          {objectionOpen ? (
            <div className="field">
              <label htmlFor="fill-objection">
                사유 <span className="t-muted">(선택)</span>
              </label>
              <textarea id="fill-objection" ref={objectionRef} className="input" rows={2} maxLength={200} value={objection} onChange={(e) => setObjection(e.target.value)} />
            </div>
          ) : (
            <button
              type="button"
              className="btn-link mv-link-start"
              aria-expanded={false}
              onClick={() => {
                setObjectionOpen(true);
                window.setTimeout(() => objectionRef.current?.focus(), 0);
              }}
            >
              숫자가 다릅니다
            </button>
          )}
        </section>
      </form>
    );
  }

  return (
    <DriverShell className="mv2">
      <AppBar title="도착 기록 보완" />
      {body}
      {state === 'ok' && trip && (
        <ActionBar>
          <Button variant="primary" block type="submit" form="fill-form" disabled={saving}>
            {saving ? '저장 중' : '보완 저장'}
          </Button>
        </ActionBar>
      )}
    </DriverShell>
  );
}
