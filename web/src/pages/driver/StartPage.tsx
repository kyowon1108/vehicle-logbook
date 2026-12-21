// SCR-D03 출발(mockups/work-site-m m3-start, m3b-start-gap).
// 차 머리 + "다른 차 타기" → 계기판 사진 → 큰 숫자 [수정] → 아래 [다시 찍기][출발].
// 사진을 못 찍으면 사진 아래 "사진 없이 입력" → 숫자 + 사유(서버는 사유가 있으면 확인 대기로 둔다).
// 앞 운행 도착보다 많으면 숫자 아래 한 줄 + 출발 전 확인 시트.
import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessage, isApiError, listVehicles, startTrip } from '../../api/client';
import { draftFromTrip, isInProgress, loadDraft, rememberEmployee, rememberVehicle, saveDraft } from '../../api/draft';
import type { Employee, StartCheck, TripStartInput, Vehicle } from '../../api/types';
import { getStartCheck, needsStartPhoto, useRequestId, v2ErrorMessage } from '../../api/flow';
import { odoNumber, todayKst } from '../../components/flow';
import { MSG } from '../../messages';
import { DmAppBar, DmBand, DmBar, DmCarHead, DmLoading, DmSheet, DmShell } from './dm';
import { PersonalRouteLink, PersonalStartHead } from '../more/PersonalCost';
import { DmNoPhotoFields, DmNoPhotoLink, DmOdo } from './DmOdo';
import { odoStepReady, photoTakenNote, startGap } from './dmLogic';
import { useOdoCapture } from './OdoCapture';
import { currentEmployee, photoFieldError, withMock } from './shared';
import { bindPendingStartPhoto, clearStartNav, loadStartNav, type StartNav } from './startNav';

const M = MSG.DM;

export function StartPage() {
  const location = useLocation();
  const [params] = useSearchParams();
  const who = currentEmployee();
  const stateNav = location.state as (StartNav & { vehicle?: Vehicle }) | null;
  const car = params.get('car');
  // ?car=<차 id>: 개인차량 등록 뒤처럼 다른 화면에서 차만 정해 들어올 때
  const nav: StartNav | null =
    stateNav ?? (car ? { vehicleId: car, returnDate: todayKst(), projectCode: '', projectName: '', reservationId: null, usage: 'general' } : loadStartNav());
  if (!who) return <Navigate to={withMock('/login')} replace />;
  if (isInProgress(loadDraft())) return <Navigate to={withMock('/')} replace />;
  if (!nav) return <Navigate to={withMock('/driver')} replace />;
  return <StartScreen key={nav.vehicleId} nav={nav} initialVehicle={stateNav?.vehicle ?? null} who={who} />;
}

function StartScreen({ nav, initialVehicle, who }: { nav: StartNav; initialVehicle: Vehicle | null; who: Employee }) {
  const navigate = useNavigate();
  const [vehicle, setVehicle] = useState<Vehicle | null>(initialVehicle?.id === nav.vehicleId ? initialVehicle : null);
  const [check, setCheck] = useState<StartCheck | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const cap = useOdoCapture({ vehicleId: nav.vehicleId, side: 'start' });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [askGap, setAskGap] = useState(false);
  const [noPhoto, setNoPhoto] = useState(false);
  const [manualDigits, setManualDigits] = useState('');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const rid = useRequestId();
  const openedAt = useRef(Date.now());
  const pickRef = useRef(cap.pick);
  pickRef.current = cap.pick;

  useEffect(() => bindPendingStartPhoto((f) => pickRef.current(f)), []);

  useEffect(() => {
    let alive = true;
    setLoadError('');
    Promise.all([getStartCheck(nav.vehicleId, { employeeId: who.id }), vehicle ? Promise.resolve(null) : listVehicles()])
      .then(([c, vs]) => {
        if (!alive) return;
        setCheck(c);
        if (vs) setVehicle(vs.find((v) => v.id === nav.vehicleId) ?? null);
      })
      .catch(() => alive && setLoadError(MSG.ERR_02));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.vehicleId, who.id, reload]);

  const prevOpen = check?.prevTrip?.open ? check.prevTrip : null;
  const prevEnd = check?.carriedOdo ?? null;
  // 사진 없이 입력: 사진을 찍으면 저절로 사진 쪽으로 돌아간다
  const manual = noPhoto && !cap.hasPhoto;
  const manualVal = odoNumber(manualDigits);
  const odo = manual ? manualVal : cap.hasPhoto ? (cap.finalOdo ?? null) : null;
  const gap = prevOpen ? null : startGap(odo, prevEnd);
  // 사진 없이 이어받기: 사진이 꼭 필요하지 않고 앞 운행 도착값이 있을 때
  const canCarry = !!check && !check.photoRequired && prevEnd != null;
  // 사진이 있으면 읽기가 끝나야 출발(읽는 중엔 버튼을 끄고 "읽는 중")
  const canSave = manual
    ? manualVal != null && reason.trim() !== ''
    : cap.hasPhoto
      ? odoStepReady({ hasPhoto: true, busy: cap.busy, photoId: cap.photoId, inputOpen: cap.inputOpen, odo })
      : canCarry;

  let help: React.ReactNode = null;
  let helpTone: 'warn' | 'err' | undefined;
  if (prevOpen?.startOdo != null && odo != null && odo < prevOpen.startOdo) {
    help = MSG.V2D.belowPrevStart(prevOpen.startOdo);
    helpTone = 'warn';
  } else if (gap?.kind === 'more') {
    help = (
      <>
        {M.gapPre(prevEnd!)}
        <b>{M.gapVal(gap.diff)}</b>
        {M.gapSuf}
      </>
    );
    helpTone = 'warn';
  } else if (gap?.kind === 'less') {
    help = M.belowPrev(prevEnd!);
    helpTone = 'warn';
  } else if (!manual && !cap.hasPhoto && canCarry) {
    help = M.carriedLine(prevEnd!);
  } else if (cap.hasPhoto && cap.lowConfidence && !cap.inputOpen) {
    help = MSG.CAP_11;
    helpTone = 'warn';
  }

  const save = async (confirmed = false) => {
    if (saving) return;
    if (!canSave) {
      // 사진 없이 입력에서 빈 칸이 있으면 칸 아래에 알린다
      if (manual) setTried(true);
      return;
    }
    if (gap?.kind === 'more' && !confirmed) {
      setAskGap(true);
      return;
    }
    setAskGap(false);
    setSaving(true);
    setSaveError('');
    const input: TripStartInput = {
      vehicleId: nav.vehicleId,
      employeeId: who.id,
      reservationId: nav.reservationId,
      startPhotoId: !manual && cap.hasPhoto ? cap.photoId : null,
      startOdo: manual ? (manualVal ?? undefined) : cap.hasPhoto ? cap.finalOdo : undefined,
      manualReason: manual ? reason.trim() : '',
      // 출발지: 예약에는 출발지 칸이 없어 그 차(없으면 회사)가 가장 많이 출발한 곳(서버도 빈 값이면 같은 값으로 채운다)
      origin: (vehicle?.usualOrigin ?? '').trim(),
      originLat: null,
      originLng: null,
      projectCode: nav.projectCode,
      projectName: nav.projectName,
      usage: nav.usage,
      returnDate: nav.returnDate || undefined,
      startEntryMs: Date.now() - openedAt.current,
    };
    const withPhoto = !manual && cap.hasPhoto;
    if (withPhoto) cap.reading.attach();
    try {
      const trip = await startTrip(input, rid.id);
      rememberEmployee(who);
      rememberVehicle(nav.vehicleId);
      saveDraft(draftFromTrip(trip, vehicle ?? undefined, who));
      clearStartNav();
      navigate(withMock('/'), { replace: true });
    } catch (err) {
      if (withPhoto) cap.reading.detach();
      if (isApiError(err, 'VEHICLE_IN_USE')) {
        navigate(withMock('/'), { replace: true });
        return;
      }
      rid.renew();
      setSaveError(needsStartPhoto(err) ? MSG.V2_03 : (photoFieldError(err) ?? v2ErrorMessage(err) ?? errorMessage(err, 'save')));
      setSaving(false);
    }
  };

  const otherCar = () => {
    cap.reading.reset();
    clearStartNav();
    navigate(withMock('/driver'));
  };
  const personal = vehicle?.kind === 'personal';
  // 개인차: 사진 촬영 시각(증빙). EXIF가 없으면 "미확인"(서버 EXIF_MISSING과 같은 기준)
  const taken = cap.hasPhoto ? photoTakenNote(cap.takenAt, Date.now()) : null;
  const otherCarBtn = (
    <button type="button" className="dm-btn-text" onClick={otherCar} disabled={saving}>
      {M.otherCar}
    </button>
  );

  return (
    <DmShell bar>
      <DmAppBar title={personal ? M.personalStartTitle : M.startTitle} onBack={() => navigate(withMock('/'))} />
      {loadError && <DmBand tone="danger" text={loadError} onRetry={() => setReload((n) => n + 1)} />}
      {saveError && <DmBand tone="danger" text={saveError} />}
      {vehicle ? (
        personal ? (
          <div className="dm-car-head">
            <PersonalStartHead vehicle={vehicle} />
            <span className="dm-side-link">{otherCarBtn}</span>
          </div>
        ) : (
          <DmCarHead model={vehicle.model} plate={vehicle.plateNo} side={otherCarBtn} />
        )
      ) : (
        !loadError && <DmLoading />
      )}
      <div style={{ marginTop: 16 }}>
        {manual ? (
          <>
            {cap.photos.inputs}
            <DmNoPhotoFields digits={manualDigits} onDigits={setManualDigits} reason={reason} onReason={setReason} help={help} helpTone={helpTone} disabled={saving} showErrors={tried} />
          </>
        ) : (
          <DmOdo cap={cap} help={help} helpTone={helpTone} fallbackOdo={canCarry ? prevEnd : null} disabled={saving} />
        )}
        {personal && !manual && taken && <p className={`dm-help${taken.tone ? ` ${taken.tone}` : ''}`}>{taken.text}</p>}
      </div>
      {!cap.hasPhoto && !manual && check && <DmNoPhotoLink onClick={() => setNoPhoto(true)} disabled={saving} />}
      {personal && <PersonalRouteLink />}

      <DmBar kind={cap.hasPhoto || canCarry || manual ? 'two' : 'one'}>
        {cap.hasPhoto || canCarry || manual ? (
          <>
            <button type="button" className="dm-btn dm-btn-sec" onClick={cap.photos.openCamera} disabled={saving}>
              {cap.hasPhoto ? M.retake : M.shoot}
            </button>
            <button type="button" className="dm-btn dm-btn-primary" onClick={() => void save()} disabled={saving || (!canSave && !manual)}>
              {saving ? M.departing : cap.busy ? M.reading : M.depart}
            </button>
          </>
        ) : (
          <button type="button" className="dm-btn dm-btn-primary" onClick={cap.photos.openCamera} disabled={saving || !check}>
            {M.shoot}
          </button>
        )}
      </DmBar>

      {askGap && odo != null && prevEnd != null && (
        <DmSheet title={M.gapAsk(odo)} onClose={() => setAskGap(false)}>
          <p className="dm-body">{M.gapBody(prevEnd)}</p>
          <div className="dm-acts">
            <button
              type="button"
              className="dm-btn dm-btn-sec"
              onClick={() => {
                setAskGap(false);
                if (!manual) cap.openEdit();
              }}
            >
              {M.edit}
            </button>
            <button type="button" className="dm-btn dm-btn-primary" onClick={() => void save(true)}>
              {M.depart}
            </button>
          </div>
        </DmSheet>
      )}
    </DmShell>
  );
}
