// 운행 상세 (/admin/trips/:id) — 목업 mockups/work-site/a3-trip-detail.html
// 제목(차종 번호 + 상태) 아래 메타 줄 없음. 왼쪽 사진 2장(4:3, 돌리기 아이콘 하나·각도를 계속 더함),
// 오른쪽 정보 표 → "계기판 숫자" 표(사진에서 읽은 값 | 기록 값 입력칸(사진 값과 다르면 파란 테두리) | 비고) → 주유 표.
// 기록 값을 고치면 표 위에 [되돌리기] [값 저장]이 나타난다.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, RotateCw } from 'lucide-react';
import {
  adminEmployeeId,
  confirmTrip,
  errorMessage,
  getAdminTrip,
  isApiError,
  listAdminTrips,
  tripStatus,
  unconfirmTrip,
  updateTripOdo,
} from '../../api/client';
import { adminCloseTrip, fuelList, getTripGap, isWaitingTrip, kstDay, listAdminRecordRequests, stopList } from '../../api/flow';
import { previousTrip, t2ms } from '../../api/rules';
import type { Fuel, LedgerRowGap, OdoAi, RecordRequest, RecordRequestItem, Trip, TripCheck } from '../../api/types';
import { GridTable, fmtGridDateTime, fmtGridNum, fmtGridPeriod, monthRangeOf, type GridColumn } from '../../components/admin';
import { OdoPhoto } from '../../components/OdoPhoto';
import { joinDayTimeMs, splitIsoDayTime } from '../../components/TimeInput';
import { tripSources } from '../../components/flow';
import { toKstIso } from '../../format';
import { MSG } from '../../messages';
import { AdminDialog } from './AdminDialog';
import { AdminLayout } from './AdminLayout';
import { GapButtons, gapRequestText } from './GapActions';
import { RecordRequestModal } from './RecordRequestModal';
import { useToast } from './parts';
import './trip-detail.css';

const T = MSG.WS_DETAIL;

const START_CODES = new Set(['ODO_GAP', 'ODO_BACKWARD', 'ODO_ORDER', 'START_PHOTO_MISSING', 'DUPLICATE_PHOTO']);
const END_CODES = new Set(['ODO_MISSING', 'ODO_REVERSED', 'END_DISPUTED', 'CLOSED_BY_NEXT', 'CLOSED_BY_ADMIN', 'OPEN_TOO_LONG']);

const firstSentence = (s: string) => s.trim().split(/(?<=[.!?])\s/)[0].replace(/[.]$/, '');

/** 빈 칸 = null, 숫자가 아니면 NaN */
function parseOdo(raw: string): number | null {
  const t = raw.replace(/[,\s]/g, '');
  if (!t) return null;
  return /^\d+$/.test(t) ? Number(t) : Number.NaN;
}

const odoText = (n: number | null) => (n == null ? '' : fmtGridNum(n));
const aiValue = (ai: OdoAi | null | undefined) => (ai?.value == null ? null : ai.value);

/** 사진 한 장: 4:3 칸, 오른쪽 위 돌리기 아이콘. 각도는 계속 더해 270 다음에 거꾸로 돌지 않는다 */
function PhotoCard({ title, url, why, onZoom }: { title: string; url: string | null; why?: string; onZoom: (deg: number) => void }) {
  const [deg, setDeg] = useState(0);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setDeg(0);
    setBroken(false);
  }, [url]);
  const has = Boolean(url) && !broken;
  return (
    <section className="td-photo-sec">
      <h2 className="td-cap">{title}</h2>
      <div className="td-photo" data-deg={deg}>
        {has ? (
          <button type="button" className="td-photo-hit" aria-label={T.zoom(title)} onClick={() => onZoom(deg)}>
            <OdoPhoto src={url as string} alt={title} rotate={deg} onError={() => setBroken(true)} />
          </button>
        ) : (
          <span className="td-photo-none">
            {T.noPhoto}
            {why && <small>{T.noPhotoWhy(why)}</small>}
          </span>
        )}
        {has && (
          <button type="button" className="td-rot" aria-label={T.rotate} title={T.rotate} onClick={() => setDeg((d) => d + 90)}>
            <RotateCw size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}

const startPhotoUrlOf = (t: Trip) => t.startPhotoUrl;

/** 계기판 표 비고: 확인 사유(경고색) + 사진 없이 입력한 사유 */
function OdoNote({ warn, why }: { warn: string; why: string }) {
  return (
    <>
      {warn && <span className="t-warn-txt">{warn}</span>}
      {warn && why && ' · '}
      {why && <span>{T.whyOnly(why)}</span>}
    </>
  );
}

interface OdoRow {
  key: string;
  kind: ReactNode;
  read: number | null;
  record: ReactNode;
  note: ReactNode;
}

export function TripDetailPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const [toast, showToast] = useToast();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [siblings, setSiblings] = useState<Trip[]>([]);
  const navigate = useNavigate();
  /** 이 운행 바로 앞의 기록 없는 구간(있으면) */
  const [gap, setGap] = useState<LedgerRowGap | null>(null);
  /** 이 운행에 걸린 가장 최근 담당자 요청 */
  const [req, setReq] = useState<{ request: RecordRequest; item: RecordRequestItem } | null>(null);
  /** '확인할 것' 목록 순서(목록과 같은 기간·구분, 출발 늦은 순) */
  const [queue, setQueue] = useState<Trip[]>([]);
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'failed'>('loading');
  const [busy, setBusy] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [zoom, setZoom] = useState<{ title: string; url: string; deg: number } | null>(null);
  const [startText, setStartText] = useState('');
  const [endText, setEndText] = useState('');
  const seq = useRef(0);

  const resetDrafts = (t: Trip) => {
    setStartText(odoText(t.startOdo));
    setEndText(odoText(t.endOdo));
  };

  const load = useCallback(() => {
    const n = ++seq.current;
    setState('loading');
    getAdminTrip(id)
      .then(async (t) => {
        const back = new URLSearchParams(params.get('back') ?? '');
        const range = /^\d{4}-\d{2}-\d{2}$/.test(back.get('from') ?? '') && /^\d{4}-\d{2}-\d{2}$/.test(back.get('to') ?? '')
          ? { from: back.get('from') as string, to: back.get('to') as string }
          : monthRangeOf(back.get('month') || kstDay(t2ms(t.startedAt)).slice(0, 7));
        const [list, g, reqs, waiting] = await Promise.all([
          listAdminTrips({ kind: t.kind, vehicleId: t.vehicleId }).catch(() => [] as Trip[]),
          t.checks.some((c) => c.code === 'ODO_GAP') ? getTripGap(t.id).catch(() => null) : Promise.resolve(null),
          listAdminRecordRequests().catch(() => ({ requests: [] as RecordRequest[] })),
          listAdminTrips({ kind: t.kind, ...range }).catch(() => [] as Trip[]),
        ]);
        if (n !== seq.current) return;
        setTrip(t);
        setSiblings(list);
        setGap(g);
        let found: { request: RecordRequest; item: RecordRequestItem } | null = null;
        for (const r of reqs.requests) {
          const it = r.items.find((x) => x.tripId === t.id);
          if (it && (!found || t2ms(r.createdAt) > t2ms(found.request.createdAt))) found = { request: r, item: it };
        }
        setReq(found);
        setQueue(waiting.filter((x) => x.id === t.id || isWaitingTrip(x)).sort((a, b) => t2ms(b.startedAt) - t2ms(a.startedAt)));
        resetDrafts(t);
        setState('ok');
      })
      .catch((err) => n === seq.current && setState(isApiError(err, 'NOT_FOUND') ? 'missing' : 'failed'));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => load(), [load]);

  const backHref = useMemo(() => {
    const q = new URLSearchParams(params.get('back') ?? '');
    const mock = params.get('mock');
    if (mock) q.set('mock', mock);
    const s = q.toString();
    return `/admin/trips${s ? `?${s}` : ''}`;
  }, [params]);

  const prevEnd = useMemo(() => {
    if (!trip) return null;
    if (trip.prevEnd) return trip.prevEnd;
    const p = previousTrip(
      trip,
      siblings.filter((t) => t.status !== 'cancelled'),
    );
    return p && p.endOdo != null && p.endedAt ? { odo: p.endOdo, endedAt: p.endedAt, employeeName: p.employeeName } : null;
  }, [trip, siblings]);

  const prevTrip = useMemo(() => (trip ? previousTrip(trip, siblings.filter((t) => t.status !== 'cancelled')) : null), [trip, siblings]);

  /** 확인 처리 뒤 갈 '확인할 것' 다음 건: 목록 순서에서 이 운행 다음, 없으면 맨 앞 */
  const nextWaiting = useMemo(() => {
    const i = queue.findIndex((x) => x.id === id);
    const rest = queue.filter((x) => x.id !== id && isWaitingTrip(x));
    if (rest.length === 0) return null;
    return queue.slice(i + 1).find((x) => x.id !== id && isWaitingTrip(x)) ?? rest[0];
  }, [queue, id]);

  const nextTrip = useMemo(
    () => (trip?.closedBy?.tripId ? siblings.find((t) => t.id === trip.closedBy?.tripId) ?? null : null),
    [trip, siblings],
  );

  if (state !== 'ok' || !trip) {
    return (
      <AdminLayout toast={toast} fill={false}>
        <Link className="td-crumb" to={backHref}>
          <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          {T.back}
        </Link>
        {state === 'missing' && <p className="td-msg">{T.notFound}</p>}
        {state === 'failed' && (
          <div className="dp-fail" role="alert">
            <span>{T.loadFailed}</span>
            <button type="button" className="btn btn-secondary ws-btn-sm" onClick={load}>
              {T.retry}
            </button>
          </div>
        )}
      </AdminLayout>
    );
  }

  const status = tripStatus(trip);
  const isOpen = status === 'in_use';
  const locked = status === 'cancelled';
  const isRoute = trip.startOdoSource === 'route' || Boolean(trip.route);
  const closable = !locked && !isRoute && (isOpen || (trip.endedAt != null && trip.endOdo == null));
  const confirmed = trip.reviewStatus === 'confirmed';
  const canConfirm = status === 'completed' && !confirmed && (isRoute || trip.endOdo != null);
  const sources = tripSources(trip);

  const chip = isOpen
    ? { cls: 'chip-i', text: T.chipOpen }
    : confirmed
      ? { cls: 'chip-ok', text: T.chipDone }
      : isWaitingTrip(trip)
        ? { cls: 'chip-w', text: T.chipWaiting }
        : null;

  const checks = trip.checks.filter((c): c is TripCheck => c.level === 'mismatch' || c.level === 'check');
  const startAi = aiValue(trip.odoAi.start);
  const endFromNext = sources.end === 'next_start' && !trip.endPhotoUrl && nextTrip ? nextTrip : null;
  const endAi = endFromNext ? aiValue(endFromNext.odoAi.start) : aiValue(trip.odoAi.end);
  const startDraft = parseOdo(startText);
  const endDraft = parseOdo(endText);
  const startDirty = startDraft !== trip.startOdo;
  const endDirty = endDraft !== trip.endOdo;
  const dirty = !locked && !isRoute && (startDirty || endDirty);
  // 비고는 고치는 중인 값으로 다시 계산한다(숫자가 아니면 저장된 값)
  const liveStart = startDraft != null && Number.isNaN(startDraft) ? trip.startOdo : startDraft;
  const liveEnd = endDraft != null && Number.isNaN(endDraft) ? trip.endOdo : endDraft;
  const liveDist = dirty ? (liveStart != null && liveEnd != null ? liveEnd - liveStart : null) : trip.distanceKm;
  /** 앞뒤 값 비교로 정해지는 확인 사유: 고치는 중이면 서버 판정 대신 지금 값으로 */
  const LIVE_CODES = new Set(['ODO_BACKWARD', 'ODO_ORDER', 'ODO_GAP', 'ODO_REVERSED', 'LONG_TRIP']);

  /** 비고 칸 한 줄: 숫자로 말할 수 있으면 숫자로, 아니면 짧은 낱말 */
  const shortNote = (c: TripCheck): string => {
    const prevOdo = prevEnd?.odo ?? null;
    const st = liveStart;
    if ((c.code === 'ODO_BACKWARD' || c.code === 'ODO_ORDER') && prevOdo != null && st != null && st < prevOdo) {
      return T.noteLess(fmtGridNum(prevOdo - st));
    }
    if (c.code === 'ODO_GAP' && prevOdo != null && st != null && st > prevOdo) return T.noteMore(fmtGridNum(st - prevOdo));
    if (c.code === 'USUAL_FAR' && trip.usualDistanceKm != null) return T.noteUsual(fmtGridNum(trip.usualDistanceKm), liveDist != null ? fmtGridNum(liveDist) : undefined);
    if (c.code === 'LONG_TRIP' && liveDist != null) return T.noteLong(fmtGridNum(liveDist));
    return T.noteWord[c.code] ?? firstSentence(c.reason);
  };
  const liveNotes = (side: 'start' | 'end' | 'dist'): string[] => {
    const prevOdo = prevEnd?.odo ?? null;
    if (side === 'start' && prevOdo != null && liveStart != null) {
      if (liveStart < prevOdo) return [T.noteLess(fmtGridNum(prevOdo - liveStart))];
      if (liveStart > prevOdo) return [T.noteMore(fmtGridNum(liveStart - prevOdo))];
    }
    if (side === 'end' && liveStart != null && liveEnd != null && liveEnd < liveStart) return [T.noteWord.ODO_REVERSED];
    if (side === 'dist' && liveDist != null && checks.some((c) => c.code === 'LONG_TRIP')) return [T.noteLong(fmtGridNum(liveDist))];
    return [];
  };
  const noteFor = (side: 'start' | 'end' | 'dist') =>
    [
      ...checks
        .filter((c) => !(dirty && LIVE_CODES.has(c.code)))
        .filter((c) => {
          if (c.code === 'AI_EDITED' || c.code === 'MANUAL_ODO') {
            const startSide = c.code === 'AI_EDITED' ? startAi != null && trip.startOdo !== startAi : sources.start === 'manual';
            return side === (startSide ? 'start' : 'end');
          }
          if (START_CODES.has(c.code)) return side === 'start';
          if (END_CODES.has(c.code)) return side === 'end';
          return side === 'dist';
        })
        .map((c) => shortNote(c)),
      ...(dirty ? liveNotes(side) : []),
    ]
      .filter(Boolean)
      .join(' · ');

  const putTrip = (t: Trip) => {
    setTrip(t);
    resetDrafts(t);
    setSiblings((prev) => prev.map((x) => (x.id === t.id ? t : x)));
  };

  const saveValues = async () => {
    if (busy) return;
    if (Number.isNaN(startDraft) || Number.isNaN(endDraft)) {
      showToast(MSG.FLD_02);
      return;
    }
    if (startDraft != null && endDraft != null && endDraft < startDraft) {
      showToast(MSG.VAL_01(endDraft, startDraft));
      return;
    }
    // 끝나지 않았거나 도착값이 빈 운행에 도착값을 넣으면 사유를 받아 마무리한다
    if (closable && endDraft != null) {
      setCloseOpen(true);
      return;
    }
    setBusy(true);
    try {
      putTrip(await updateTripOdo(trip.id, { startOdo: startDraft, endOdo: endDraft }));
      showToast(T.saved);
    } catch (err) {
      showToast(errorMessage(err, 'save', { startOdo: startDraft ?? undefined, endOdo: endDraft ?? undefined }));
    } finally {
      setBusy(false);
    }
  };

  const doConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      putTrip(confirmed ? await unconfirmTrip(trip.id) : await confirmTrip(trip.id));
      showToast(confirmed ? T.unconfirmedToast : T.confirmedToast);
    } catch (err) {
      showToast(errorMessage(err, 'save'));
    } finally {
      setBusy(false);
    }
  };

  const usageText = trip.tripType?.trim() || T.usage[trip.usage] || '';
  const stops = stopList(trip);
  const origin = trip.origin?.trim();
  const dest = (trip.destination || trip.suggestedDestination || '').trim();
  const route = origin && dest ? `${origin} → ${dest}` : dest || origin || '';

  const odoInput = (label: string, text: string, setText: (v: string) => void, saved: number | null, read: number | null) => {
    const v = parseOdo(text);
    const edited = v != null && !Number.isNaN(v) && read != null && v !== read;
    return (
      <input
        className={`td-in${edited ? ' is-edited' : ''}${v !== saved ? ' is-dirty' : ''}`}
        inputMode="numeric"
        aria-label={label}
        aria-invalid={Number.isNaN(v) || undefined}
        value={text}
        disabled={locked}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const n = parseOdo(text);
          if (n != null && !Number.isNaN(n)) setText(odoText(n));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && dirty) void saveValues();
        }}
      />
    );
  };

  const distNote = noteFor('dist');
  // 직원이 '사진 없이 입력'에서 적은 사유(출발 manualReason, 도착 endPhotoMissingReason)
  const startWhy = (!startPhotoUrlOf(trip) && trip.manualReason?.trim()) || '';
  const endWhy = (!trip.endPhotoUrl && trip.endPhotoMissingReason?.trim()) || '';
  /** 다른 운행 상세로(목록으로 돌아갈 주소·가짜 데이터 표시는 그대로) */
  const detailHref = (tripId: string) => `/admin/trips/${encodeURIComponent(tripId)}${params.toString() ? `?${params.toString()}` : ''}`;
  const odoRows: OdoRow[] = [
    {
      key: 'prev',
      kind: prevTrip ? (
        <Link className="td-prev-link" to={detailHref(prevTrip.id)} aria-label={T.prevOpen(fmtGridDateTime(prevTrip.startedAt))}>
          {T.rPrev}
        </Link>
      ) : (
        T.rPrev
      ),
      read: null,
      record: fmtGridNum(prevEnd?.odo),
      note: prevEnd ? T.prevNote(fmtGridDateTime(prevEnd.endedAt), prevEnd.employeeName) : '',
    },
    {
      key: 'start',
      kind: T.rStart,
      read: startAi,
      record: isRoute ? '' : odoInput(T.startInput, startText, setStartText, trip.startOdo, startAi),
      note: <OdoNote warn={noteFor('start')} why={startWhy} />,
    },
    {
      key: 'end',
      kind: T.rEnd,
      read: endAi,
      record: isRoute ? '' : odoInput(T.endInput, endText, setEndText, trip.endOdo, endAi),
      note: <OdoNote warn={noteFor('end')} why={endWhy} />,
    },
    {
      key: 'dist',
      kind: T.rDist,
      read: null,
      record: <b>{fmtGridNum(liveDist)}</b>,
      note: distNote ? (
        <span className="t-warn-txt">{distNote}</span>
      ) : trip.usualDistanceKm != null ? (
        T.usual(fmtGridNum(trip.usualDistanceKm))
      ) : (
        ''
      ),
    },
  ];

  const odoCols: GridColumn<OdoRow>[] = [
    { key: 'kind', header: T.cKind, width: 120, render: (r) => r.kind },
    { key: 'read', header: T.cRead, kind: 'num', render: (r) => fmtGridNum(r.read) },
    { key: 'rec', header: T.cRecord, kind: 'num', width: 150, className: 'td-rec', render: (r) => r.record },
    { key: 'note', header: T.cNote, className: 'td-note', render: (r) => r.note },
  ];

  type FuelRow = Fuel & { i: number };
  const fuels: FuelRow[] = fuelList(trip).map((f, i) => ({ ...f, i }));
  const fuelCols: GridColumn<FuelRow>[] = [
    { key: 'at', header: T.fAt, kind: 'date', render: (f) => fmtGridDateTime(f.at) },
    { key: 'l', header: T.fLiters, kind: 'num', render: (f) => fmtGridNum(f.liters, 1) },
    { key: 'won', header: T.fAmount, kind: 'num', render: (f) => fmtGridNum(f.amount) },
    { key: 'card', header: T.fCard, render: (f) => T.card[f.card] ?? '' },
    {
      key: 'rc',
      header: T.fReceipt,
      render: (f) =>
        f.receiptUrl ? (
          <a className="btn-link gt-btn" href={f.receiptUrl} target="_blank" rel="noreferrer">
            {T.view}
          </a>
        ) : null,
    },
  ];

  const startPhotoUrl = trip.startPhotoUrl;
  const endPhotoUrl = endFromNext ? endFromNext.startPhotoUrl : trip.endPhotoUrl;
  const endTitle = endFromNext ? T.nextStartPhoto : T.endPhoto;

  return (
    <AdminLayout toast={toast} fill={false}>
      <Link className="td-crumb" to={backHref}>
        <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
        {T.back}
      </Link>
      <div className="ws-head td-head">
        <h1>
          {trip.model} <span className="td-plate">{trip.plateNo}</span>
          {chip && <span className={`chip ${chip.cls}`}>{chip.text}</span>}
        </h1>
        <div className="ws-act">
          {!locked && (
            <button type="button" className="btn btn-secondary" onClick={() => setRequestOpen(true)}>
              {T.recordReq}
            </button>
          )}
          {confirmed && nextWaiting && (
            <button type="button" className="btn btn-primary" onClick={() => navigate(detailHref(nextWaiting.id))}>
              {T.nextWaiting}
            </button>
          )}
          {confirmed ? (
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void doConfirm()}>
              {T.unconfirm}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" disabled={busy || !canConfirm || dirty} onClick={() => void doConfirm()}>
              {T.confirm}
            </button>
          )}
        </div>
      </div>

      <div className="td-grid">
        <div className="td-photos">
          <PhotoCard
            title={T.startPhoto}
            url={startPhotoUrl}
            why={startWhy}
            onZoom={(deg) => startPhotoUrl && setZoom({ title: T.startPhoto, url: startPhotoUrl, deg })}
          />
          <PhotoCard title={endTitle} url={endPhotoUrl} why={endFromNext ? '' : endWhy} onZoom={(deg) => endPhotoUrl && setZoom({ title: endTitle, url: endPhotoUrl, deg })} />
        </div>
        <div className="td-info">
          <table className="td-kv">
            <tbody>
              <tr>
                <th scope="row">{T.kDriver}</th>
                <td>
                  {trip.employeeName} {trip.department}
                </td>
                <th scope="row">{T.kWhen}</th>
                <td className="num">
                  <span className="td-when">
                    {fmtGridPeriod(trip.startedAt, trip.endedAt)}
                    {!locked && (
                      <button type="button" className="btn btn-secondary gt-btn" onClick={() => setTimeOpen(true)}>
                        {T.fix}
                      </button>
                    )}
                  </span>
                </td>
              </tr>
              <tr>
                <th scope="row">{T.kRoute}</th>
                <td>{route}</td>
                <th scope="row">{T.kPurpose}</th>
                <td>{usageText}</td>
              </tr>
              <tr>
                <th scope="row">{T.kProject}</th>
                <td>{trip.projectName || trip.projectCode || T.none}</td>
                <th scope="row">{T.kStops}</th>
                <td>{stops.length > 0 ? stops.join(', ') : T.none}</td>
              </tr>
            </tbody>
          </table>

          <section className="td-sec">
            <div className="td-sec-head">
              <h2>{T.odoTitle}</h2>
              {dirty && (
                <span className="td-sec-acts">
                  <button type="button" className="btn btn-secondary ws-btn-sm" disabled={busy} onClick={() => resetDrafts(trip)}>
                    {T.revert}
                  </button>
                  <button type="button" className="btn btn-primary ws-btn-sm" disabled={busy} onClick={() => void saveValues()}>
                    {T.saveValues}
                  </button>
                </span>
              )}
            </div>
            {gap && (
              <div className="td-gap">
                <span className="t-warn-txt tnum">{MSG.WS_TRIPS.gap(fmtGridNum(gap.km), fmtGridNum(gap.fromOdo), fmtGridNum(gap.toOdo))}</span>
                {gap.request && <span className="t-muted-txt">{gapRequestText(gap)}</span>}
                {!gap.ack && !locked && (
                  <GapButtons beforeTripId={trip.id} gap={gap} model={trip.model} onChanged={load} onToast={showToast} showStatus={false} />
                )}
              </div>
            )}
            <GridTable rows={odoRows} columns={odoCols} rowKey={(r) => r.key} ariaLabel={T.odoTitle} />
          </section>

          {req && (
            <section className="td-sec td-req">
              <div className="td-sec-head">
                <h2>{T.request}</h2>
              </div>
              <p className="tnum">
                {T.requestLine(req.request.employeeName, fmtGridDateTime(req.request.createdAt), MSG.WS_TRIPS.reqState[req.item.state ?? 'requested'] ?? '')}
              </p>
              {req.request.note && <p className="td-req-note">{req.request.note}</p>}
              {req.item.reply && <p className="td-req-reply">{T.replyLine(req.item.reply)}</p>}
              {req.item.fixed && req.item.fixed.length > 0 && (
                <p className="t-muted-txt">{T.fixedLine(req.item.fixed.map((f) => T.fieldName[f] ?? f).join(', '))}</p>
              )}
            </section>
          )}

          {fuels.length > 0 && (
            <section className="td-sec">
              <div className="td-sec-head">
                <h2>{T.fuelTitle}</h2>
              </div>
              <GridTable rows={fuels} columns={fuelCols} rowKey={(f) => String(f.i)} ariaLabel={T.fuelTitle} />
            </section>
          )}
        </div>
      </div>

      {requestOpen && <RecordRequestModal trips={[trip]} onClose={() => setRequestOpen(false)} onSubmitted={() => load()} onToast={showToast} />}

      {timeOpen && (
        <TimeDialog
          trip={trip}
          onClose={() => setTimeOpen(false)}
          onSaved={(t) => {
            putTrip(t);
            setTimeOpen(false);
            showToast(T.saved);
          }}
        />
      )}

      {closeOpen && endDraft != null && (
        <CloseDialog
          onClose={() => setCloseOpen(false)}
          onConfirm={async (reason) => {
            const updated = await adminCloseTrip(trip.id, {
              employeeId: adminEmployeeId(),
              endOdo: endDraft,
              reason,
              ...(startDirty && startDraft != null ? { startOdo: startDraft } : {}),
            });
            putTrip(updated);
            setCloseOpen(false);
            showToast(T.saved);
          }}
        />
      )}

      {zoom && (
        <AdminDialog title={zoom.title} width={880} onClose={() => setZoom(null)}>
          <div className="td-zoom">
            <OdoPhoto src={zoom.url} alt={zoom.title} rotate={zoom.deg} />
          </div>
        </AdminDialog>
      )}
    </AdminLayout>
  );
}

function TimeDialog({ trip, onClose, onSaved }: { trip: Trip; onClose: () => void; onSaved: (t: Trip) => void }) {
  const s0 = splitIsoDayTime(trip.startedAt);
  const e0 = trip.endedAt ? splitIsoDayTime(trip.endedAt) : { day: '', time: '' };
  const [sd, setSd] = useState(s0.day);
  const [st, setSt] = useState(s0.time);
  const [ed, setEd] = useState(e0.day);
  const [et, setEt] = useState(e0.time);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const sMs = joinDayTimeMs(sd, st);
    if (!Number.isFinite(sMs)) return setErr(MSG.FLD_01('출발 일시를'));
    const patch: { startedAt?: string; endedAt?: string } = {};
    if (sd !== s0.day || st !== s0.time) patch.startedAt = toKstIso(new Date(sMs));
    if (trip.endedAt) {
      const eMs = joinDayTimeMs(ed, et);
      if (!Number.isFinite(eMs)) return setErr(MSG.FLD_01('도착 일시를'));
      if (eMs <= sMs) return setErr(MSG.VAL_02);
      if (ed !== e0.day || et !== e0.time) patch.endedAt = toKstIso(new Date(eMs));
    }
    if (!patch.startedAt && !patch.endedAt) return onClose();
    setBusy(true);
    try {
      onSaved(await updateTripOdo(trip.id, patch));
    } catch (error) {
      setErr(errorMessage(error, 'save'));
      setBusy(false);
    }
  };
  return (
    <AdminDialog title={T.timeTitle} width={520} onClose={() => !busy && onClose()}>
      <form className="wsd-form" onSubmit={submit}>
        <div className="td-time-row">
          <span className="wsd-label">{T.startAt}</span>
          <input className="wsd-in" type="date" aria-label={`${T.startAt} ${T.date}`} value={sd} onChange={(e) => setSd(e.target.value)} />
          <input className="wsd-in" type="time" aria-label={`${T.startAt} ${T.time}`} value={st} onChange={(e) => setSt(e.target.value)} />
        </div>
        {trip.endedAt && (
          <div className="td-time-row">
            <span className="wsd-label">{T.endAt}</span>
            <input className="wsd-in" type="date" aria-label={`${T.endAt} ${T.date}`} value={ed} onChange={(e) => setEd(e.target.value)} />
            <input className="wsd-in" type="time" aria-label={`${T.endAt} ${T.time}`} value={et} onChange={(e) => setEt(e.target.value)} />
          </div>
        )}
        {err && (
          <p className="wsd-err" role="alert">
            {err}
          </p>
        )}
        <div className="wsd-foot">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            {T.cancel}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {T.save}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}

function CloseDialog({ onClose, onConfirm }: { onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!reason.trim()) return setErr(MSG.FLD_01('마무리 사유를'));
    setBusy(true);
    try {
      await onConfirm(reason.trim());
    } catch (error) {
      setErr(errorMessage(error, 'save'));
      setBusy(false);
    }
  };
  return (
    <AdminDialog title={T.closeTitle} width={480} onClose={() => !busy && onClose()}>
      <form className="wsd-form" onSubmit={submit}>
        <label htmlFor="td-close-why">
          {T.closeReason}
          <input
            id="td-close-why"
            className="wsd-in"
            value={reason}
            placeholder={T.closeReasonPh}
            onChange={(e) => setReason(e.target.value)}
            autoFocus
          />
        </label>
        {err && (
          <p className="wsd-err" role="alert">
            {err}
          </p>
        )}
        <div className="wsd-foot">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            {T.cancel}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {T.closeSubmit}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}
