// SCR-D06 다녀온 기록(/driver/quick). 목업 v2-driver-more 06, 06b, 06c, 06d.
// 차·도착 계기판 사진·목적지·출발 시각을 한 화면에서 넣고 createQuickTrip 한 번.
// 출발값은 이어받는다. 이어받지 못하면(V2-31) 출발 칸을 비워 연다(R-01). 조건에 걸리면 V2-32 + 걸린 조건 한 줄.
// U-21: 빈 칸 오류는 저장을 눌렀거나 칸을 떠난 뒤에만. 저장 버튼은 처음부터 켜 두고, 누르면 첫 빈 칸으로 간다.
// U-22: 아래 고정 영역은 저장 하나. 다시 찍기·앨범은 사진 아래.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessage, isApiError, listTrips, listVehicles } from '../../api/client';
import { lastVehicleId, rememberVehicle } from '../../api/draft';
import { hm, kstDay, t2ms } from '../../api/rules';
import type { StartCheck, Vehicle } from '../../api/types';
import { createQuickTrip, getStartCheck, mdHm, useRequestId, v2ErrorMessage } from '../../api/flow';
import { DotList, OdoField, OdoPhoto, baselineLine, odoNumber, useOdoReading } from '../../components/flow';
import { DriverShell } from '../../components/DriverShell';
import { PhotoPicker } from '../../components/PhotoPicker';
import { Sheet } from '../../components/Sheet';
import { CarImage } from '../../components/VehicleBlock';
import { ActionBar, AppBar, Button } from '../../components/ui';
import { toKstIso } from '../../format';
import { MSG } from '../../messages';
import { ErrorBand, Loading, TIME_RE, TimeInput, currentEmployee, withMock } from './common';
import './more.css';

type When = '30' | '60' | 'custom';
const MIN = 60_000;

/** 시각 글자: 오늘이면 "10:20", 다른 날이면 "12/17 08:40" */
const whenText = (msv: number, now: number) => (kstDay(msv) === kstDay(now) ? hm(msv) : mdHm(msv));

export function QuickTripPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const employee = currentEmployee();
  const rid = useRequestId();

  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [vehicleId, setVehicleId] = useState<string>(() => params.get('vehicle') ?? lastVehicleId() ?? '');
  const [picking, setPicking] = useState(false);
  const [check, setCheck] = useState<StartCheck | null>(null);
  const [places, setPlaces] = useState<string[]>([]);

  const [endDigits, setEndDigits] = useState('');
  const typedRef = useRef(false);
  const lastFile = useRef<File | null>(null);
  const [startOpen, setStartOpen] = useState(false);
  /** 출발 칸을 연 이유: 이어받지 못함·조건(경고 문구) 또는 사용자가 고침(문구 없음) */
  const [startWarn, setStartWarn] = useState('');
  const [startDigits, setStartDigits] = useState('');
  const startRef = useRef<HTMLInputElement>(null);
  const [destination, setDestination] = useState('');
  const [when, setWhen] = useState<When>('30');
  const [custom, setCustom] = useState(() => hm(Date.now() - 30 * MIN));
  const [now, setNow] = useState(() => Date.now());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [timeError, setTimeError] = useState('');
  /** 저장을 눌렀음(빈 칸 오류를 모두 보임) / 목적지 칸을 떠났음 */
  const [tried, setTried] = useState(false);
  const [destLeft, setDestLeft] = useState(false);
  const [photoZoom, setPhotoZoom] = useState(false);
  const photoRef = useRef<HTMLDivElement>(null);
  const destRef = useRef<HTMLInputElement>(null);

  const odo = useOdoReading({
    vehicleId,
    side: 'end',
    onSettled: (s) => {
      if (!typedRef.current && s.aiValue != null) setEndDigits(String(s.aiValue));
    },
  });

  // 시각 글자(출발 10:20 · 도착 11:20)가 낡지 않게 30초마다
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const loadVehicles = useCallback(() => {
    setLoadError(false);
    listVehicles()
      .then((list) => {
        const usable = list.filter((v) => v.kind === 'corporate' && !v.deletedAt && v.status !== 'maintenance');
        setVehicles(usable);
        setVehicleId((cur) => (usable.some((v) => v.id === cur) ? cur : usable[0]?.id ?? ''));
      })
      .catch(() => setLoadError(true));
  }, []);
  useEffect(() => {
    loadVehicles();
  }, [loadVehicles]);

  // 자주 가는 곳: 내 최근 운행의 목적지(겹치지 않게 셋)
  useEffect(() => {
    if (!employee) return;
    listTrips({ employeeId: employee.id })
      .then((list) => {
        const seen: string[] = [];
        for (const t of list) {
          const d = (t.destination ?? '').trim();
          if (d && !seen.includes(d) && !/위도|경도/.test(d)) seen.push(d);
          if (seen.length === 3) break;
        }
        setPlaces(seen);
      })
      .catch(() => setPlaces([]));
  }, [employee?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const startMs = useMemo(() => {
    if (when === '30') return now - 30 * MIN;
    if (when === '60') return now - 60 * MIN;
    if (!TIME_RE.test(custom)) return Number.NaN;
    return Date.parse(`${kstDay(now)}T${custom}:00+09:00`);
  }, [when, custom, now]);
  const startIso = Number.isFinite(startMs) ? toKstIso(new Date(startMs)) : '';
  const startMinute = startIso.slice(0, 16);

  // 출발 시각 기준 출발 사진 조건·이어받을 값(POL-214). 차나 출발 시각(분)이 바뀌면 다시 본다
  useEffect(() => {
    if (!employee || !vehicleId || !startMinute) return;
    let live = true;
    getStartCheck(vehicleId, { employeeId: employee.id, at: startIso })
      .then((c) => {
        if (!live) return;
        setCheck(c);
        if (c.prevTrip?.open) {
          setStartOpen(true);
          setStartWarn(MSG.V2D.prevOpenQuick(c.prevTrip.employeeName));
        } else if (c.photoRequired) {
          setStartOpen(true);
          // 걸린 조건 목록은 적지 않는다: 운전자가 할 일은 숫자 하나를 넣는 것뿐이다(P6·P7)
          setStartWarn(MSG.V2_32);
        } else {
          setStartWarn('');
        }
      })
      .catch(() => live && setCheck(null));
    return () => {
      live = false;
    };
  }, [vehicleId, startMinute, employee?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!employee) return <Navigate to={withMock('/login')} replace />;

  const vehicle = vehicles?.find((v) => v.id === vehicleId) ?? null;
  const carried = check?.carriedOdo ?? null;
  const start = startOpen ? odoNumber(startDigits) : carried;
  const end = odoNumber(endDigits);
  const readingBusy = odo.busy && odo.phase !== 'gaveUp';
  const photoMissing = !odo.photoId;
  const destMissing = !destination.trim();
  const startMissing = startOpen && startDigits === '';
  const future = Number.isFinite(startMs) && startMs > now;
  const prevEnd = check?.lastEndedAt ? t2ms(check.lastEndedAt) : Number.NaN;
  const early = Number.isFinite(prevEnd) && Number.isFinite(startMs) && startMs < prevEnd;

  // 도착 칸 아래 한 줄: V2-08(이어받은 출발보다 작음) / VAL-11(같음) / 기준값
  let endWarn = '';
  let endAction: { label: string; onClick: () => void } | undefined;
  if (end != null && start != null && !readingBusy) {
    if (end < start && !startOpen) {
      endWarn = MSG.V2_08(end, start);
    } else if (end < start) {
      endWarn = MSG.VAL_01(end, start);
    } else if (end === start) {
      endWarn = MSG.VAL_11;
    }
  }
  if (!startOpen && carried != null) {
    endAction = {
      label: '출발값 고치기',
      onClick: () => {
        setStartOpen(true);
        setStartWarn('');
        setStartDigits('');
        rid.renew();
        window.setTimeout(() => startRef.current?.focus(), 0);
      },
    };
  }

  const timeLine = timeError || (future ? MSG.V2_34 : '');
  const timeWarn = !timeLine && early ? MSG.V2_33(whenText(startMs, now), whenText(prevEnd, now)) : '';
  const canSave = !photoMissing && !destMissing && !startMissing && !future && Number.isFinite(startMs) && !!vehicle && !saving;
  const showPhotoError = tried && photoMissing && !odo.busy;
  const showDestError = (tried || destLeft) && destMissing;

  const pick = (f: File) => {
    lastFile.current = f;
    typedRef.current = false;
    setEndDigits('');
    odo.pick(f);
    rid.renew();
  };

  const save = async () => {
    if (saving || !vehicle) return;
    if (!canSave) {
      // 빈 칸 오류를 보이고 첫 빈 칸으로(사진 → 출발값 → 목적지)
      setTried(true);
      if (photoMissing) photoRef.current?.focus();
      else if (startMissing) startRef.current?.focus();
      else if (destMissing) destRef.current?.focus();
      return;
    }
    setSaving(true);
    setSaveError('');
    setTimeError('');
    const endedAt = toKstIso(new Date(Math.max(Date.now(), startMs + 1000)));
    odo.attach();
    try {
      const trip = await createQuickTrip(
        {
          vehicleId: vehicle.id,
          employeeId: employee.id,
          reservationId: null,
          startOdo: startOpen ? odoNumber(startDigits) : undefined,
          startPhotoId: null,
          manualReason: '',
          origin: vehicle.usualOrigin ?? '',
          originLat: null,
          originLng: null,
          projectCode: '',
          projectName: '',
          usage: 'general',
          startedAt: startIso,
          endOdo: readingBusy ? undefined : end ?? undefined,
          endPhotoId: odo.photoId,
          destination: destination.trim(),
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
          endedAt,
          expenseAccount: '',
        },
        rid.id,
      );
      rid.renew();
      rememberVehicle(vehicle.id);
      navigate(withMock(`/?saved=${encodeURIComponent(trip.id)}`), { replace: true });
    } catch (err) {
      odo.detach();
      setSaving(false);
      if (isApiError(err, 'START_ODO_REQUIRED')) {
        // 그사이 다른 사람이 차를 열었거나 조건이 생김: 출발 칸을 비워 연다(R-01). 보낼 내용이 바뀌니 새 요청 ID
        const base = v2ErrorMessage(err) ?? MSG.V2_32;
        setStartOpen(true);
        setStartDigits('');
        setStartWarn(base);
        rid.renew();
        window.setTimeout(() => startRef.current?.focus(), 0);
        return;
      }
      if (isApiError(err, 'TIME_IN_FUTURE')) {
        setTimeError(MSG.V2_34);
        rid.renew();
        return;
      }
      setSaveError(v2ErrorMessage(err) ?? errorMessage(err, 'save'));
    }
  };

  const band = odo.notice?.kind === 'band' ? odo.notice.text : '';
  const odoLine = odo.notice && odo.notice.kind !== 'band' ? odo.notice.text : '';

  return (
    <DriverShell className="mv2">
      <AppBar title="다녀온 기록" />
      {loadError ? (
        <ErrorBand message={MSG.ERR_02} onRetry={loadVehicles} />
      ) : !vehicles ? (
        <Loading />
      ) : !vehicle ? (
        <p className="empty">{MSG.V2M_02}</p>
      ) : (
        <div className="stack">
          {saveError && <ErrorBand message={saveError} onRetry={() => void save()} busy={saving} />}
          <div className="mv-vehicle">
            <CarImage model={vehicle.model} category={vehicle.category} className="car-thumb" />
            <div className="mv-vehicle-id">
              <span className="mv-vehicle-model">{vehicle.model}</span>
              <span className="mv-vehicle-plate">{vehicle.plateNo}</span>
            </div>
            <button type="button" className="btn-link" onClick={() => setPicking(true)} disabled={saving} aria-label={`차 ${vehicle.model} ${vehicle.plateNo} 바꾸기`}>
              바꾸기
            </button>
          </div>

          <section className="panel form" aria-label="계기판">
            <div className="field">
              {odo.previewUrl ? (
                <>
                  <button
                    type="button"
                    className="photo mv-photo-shot mv-photo-btn"
                    onClick={() => setPhotoZoom(true)}
                    aria-label={MSG.V2C_LABEL.expand('찍은 도착 계기판 사진')}
                  >
                    <OdoPhoto
                      src={odo.previewUrl}
                      alt="찍은 도착 계기판 사진"
                    />
                  </button>
                  <div className="mv-photo-actions">
                    <PhotoPicker onPick={pick} retake disabled={saving} />
                  </div>
                </>
              ) : (
                <div className="mv-photo-empty" ref={photoRef} tabIndex={-1} aria-describedby={showPhotoError ? 'photo-error' : undefined}>
                  <p>{MSG.CAP_01}</p>
                  <PhotoPicker label="계기판 찍기" variant="secondary" onPick={pick} disabled={saving} />
                </div>
              )}
              {showPhotoError && (
                <p className="field-error" id="photo-error">
                  {MSG.V2C_12}
                </p>
              )}
            </div>

            {band && (
              <div className="notice notice-danger" role="alert">
                <p>{band}</p>
                <div className="mv-band-actions">
                  {(odo.phase === 'gaveUp' || odo.phase === 'error' || odo.phase === 'failed' || odo.phase === 'cancelled') && lastFile.current && (
                    <Button variant="secondary" onClick={() => lastFile.current && pick(lastFile.current)}>
                      다시 시도
                    </Button>
                  )}
                </div>
              </div>
            )}

            {odo.previewUrl && (
              <OdoField
                id="end-odo"
                label="도착 누적 주행거리"
                value={endDigits}
                onChange={setEndDigits}
                onTyped={() => {
                  typedRef.current = true;
                }}
                pending={readingBusy}
                hint={odoLine || (readingBusy ? (odo.slow ? '' : MSG.V2_26) : baselineLine({ start, end }))}
                warn={endWarn}
                action={readingBusy && odo.manualOpen ? { label: '직접 입력', onClick: () => odo.giveUp() } : endAction}
              />
            )}

            {startOpen && (
              <OdoField
                id="start-odo"
                label="출발 누적 주행거리"
                value={startDigits}
                onChange={(v) => {
                  setStartDigits(v);
                  rid.renew();
                }}
                large={false}
                inputRef={startRef}
                warn={startWarn}
                hint={!startWarn && carried != null ? baselineLine({ prevEnd: carried }) : undefined}
              />
            )}
          </section>

          <section className="panel form" aria-label="목적지와 시각">
            <div className="field">
              <label htmlFor="dest">목적지</label>
              {places.length > 0 && (
                <div className="mv-chips" role="group" aria-label="자주 가는 곳">
                  {places.map((p) => (
                    <button key={p} type="button" className="mv-chip" aria-pressed={destination.trim() === p} onClick={() => setDestination(p)}>
                      {p}
                    </button>
                  ))}
                </div>
              )}
              <input
                id="dest"
                ref={destRef}
                className="input"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                onBlur={() => setDestLeft(true)}
                autoComplete="off"
                maxLength={100}
                aria-invalid={showDestError ? true : undefined}
                aria-describedby={showDestError ? 'dest-error' : undefined}
              />
              {showDestError && (
                <p className="field-error" id="dest-error">
                  {MSG.FLD_01('목적지를')}
                </p>
              )}
            </div>
            <div className="field">
              <span className="driver-label" id="when-label">
                출발 시각
              </span>
              <div className="segmented" role="radiogroup" aria-labelledby="when-label">
                {(
                  [
                    ['30', '30분 전'],
                    ['60', '1시간 전'],
                    ['custom', '직접 입력'],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={when === v}
                    onClick={() => {
                      setWhen(v);
                      setTimeError('');
                      rid.renew();
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {when === 'custom' && (
                <TimeInput
                  label="출발 시각 직접 입력"
                  value={custom}
                  onChange={(v) => {
                    setCustom(v);
                    setTimeError('');
                    rid.renew();
                  }}
                  invalid={!!timeLine}
                  describedBy="when-line"
                />
              )}
              <p id="when-line" className={timeLine ? 'field-error' : timeWarn ? 'field-warn' : 'field-hint'} aria-live="polite">
                {timeLine || timeWarn || (Number.isFinite(startMs) ? <DotList items={MSG.V2S_04(hm(startMs), hm(now))} /> : '')}
              </p>
            </div>
          </section>
        </div>
      )}

      {vehicle && (
        <ActionBar>
          <Button variant="primary" block onClick={() => void save()} disabled={saving}>
            {saving ? '저장 중' : '기록 저장'}
          </Button>
        </ActionBar>
      )}

      {picking && vehicles && (
        <Sheet title="차 고르기" onClose={() => setPicking(false)}>
          <ul className="choice-list">
            {vehicles.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  className="choice"
                  aria-pressed={v.id === vehicleId}
                  onClick={() => {
                    if (v.id !== vehicleId) {
                      setVehicleId(v.id);
                      setCheck(null);
                      setStartOpen(false);
                      setStartWarn('');
                      setStartDigits('');
                      odo.reset();
                      setEndDigits('');
                      typedRef.current = false;
                      rid.renew();
                    }
                    setPicking(false);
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
          </ul>
        </Sheet>
      )}
      {photoZoom && odo.previewUrl && (
        <Sheet title="찍은 도착 계기판 사진" onClose={() => setPhotoZoom(false)}>
          <div className="mv-photo-zoom">
            <OdoPhoto
              src={odo.previewUrl}
              alt="찍은 도착 계기판 사진"
            />
          </div>
        </Sheet>
      )}
    </DriverShell>
  );
}
