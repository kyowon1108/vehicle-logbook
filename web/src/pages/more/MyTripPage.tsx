// SCR-D08 내 운행 한 건(/my/trips/:id, 읽기 전용). 기존 화면(pages/my/MyTripPage)의 요약·확인할 내용·계기판 사진 크게 보기·경로·주유·증빙을 그대로 두고
// v2에서 더한 것: 며칠짜리 일시(TripPeriod)와 돌아오는 날, 값의 출처(이어받음·사진·직접 입력·다음 운행 출발값), 들른 곳 순서, 주유 여러 건,
// 다음 운행 출발값으로 마무리된 운행의 "채우기"(보완), 구간 거리 운행(V2S-14 한 줄, 사진 영역 없음).
// U-26: 사진이 없으면 사진 자리를 그리지 않고, AI가 읽은 값·출처 배지는 운전자 화면에서 뺀다. 운행 일수는 달력 날짜 기준 하나. 기존 화면 부품은 밖으로 내보내지 않아 같은 모양(my.css의 mt-*)으로 다시 만들었다.
import { ChevronLeft } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { ApiError, getAdminSettings, getTrip, tripStatus } from '../../api/client';
import { tripCost } from '../../api/ops';
import type { Fuel, Trip } from '../../api/types';
import { fuelList, stopList } from '../../api/flow';
import { DotList, TripPeriod, calendarDays, dayShort } from '../../components/flow';
import { DriverShell } from '../../components/DriverShell';
import { CarThumb } from '../../components/VehicleBlock';
import { ActionBar, Badge, Button } from '../../components/ui';
import { km, ms } from '../../format';
import { spanText } from '../../relTime';
import { MSG } from '../../messages';
import { ErrorBand, Loading, currentEmployee, litersText, ownReasonText, withMock, won } from './common';
import { isRouteDistance, routeDistanceLine } from './personalRoutes';
import '../../styles/my.css';
import './more.css';

function Sec({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel mt-sec" aria-labelledby={id}>
      <div className="mt-sec-head">
        <h2 className="t-sub" id={id}>
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** 왼쪽 라벨 · 오른쪽 값. 값이 비면 행을 숨긴다 */
function Dl({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false);
  if (shown.length === 0) return null;
  return (
    <dl className="mt-dl">
      {shown.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

interface Viewing {
  src: string;
  title: string;
}

function PhotoBox({ src, label, onOpen }: { src: string | null; label: string; onOpen: (v: Viewing) => void }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <div className="photo mt-photo-none">사진 없음</div>;
  return (
    <button type="button" className="photo mt-photo-btn" aria-label={`${label} 크게 보기`} onClick={() => onOpen({ src, title: label })}>
      <img src={src} alt={label} onError={() => setBroken(true)} />
    </button>
  );
}

function Viewer({ v, onClose }: { v: Viewing; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="mt-viewer" role="dialog" aria-modal="true" aria-label={v.title} onClick={onClose}>
      <div className="mt-viewer-bar">
        <span>{v.title}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} autoFocus>
          닫기
        </button>
      </div>
      <img src={v.src} alt={v.title} onClick={(e) => e.stopPropagation()} />
    </div>
  );
}

/** 출발·도착 한 칸: 사진이 있을 때만 사진, 값은 숫자 한 줄(출처 배지·AI가 읽은 값·읽은 자리 표시는 담당자 화면에만, U-26) */
function OdoCol({ label, src, final, note, onOpen }: { label: string; src: string | null; final: number | null; note?: string; onOpen: (v: Viewing) => void }) {
  return (
    <div className="mt-photo-col">
      <h3 className="t-label">{label}</h3>
      {src && <PhotoBox src={src} label={`${label} 계기판 사진`} onOpen={onOpen} />}
      <Dl
        rows={[
          ['누적 주행거리', final != null ? <strong className="tnum">{km(final)}km</strong> : <span className="t-muted">기록 전</span>],
          ['사진 없는 이유', src ? '' : note],
        ]}
      />
    </div>
  );
}

const fuelParts = (f: Fuel) => [f.liters != null && `${litersText(f.liters)}L`, f.amount != null && won(f.amount), f.card === 'corporate' ? '법인카드' : '개인카드'];

/** 줄 끝 배지 하나(P8): 취소 · 운행 중. 직원 화면에는 관리자 판정 낱말을 쓰지 않는다 */
function stateBadge(status: string) {
  if (status === 'cancelled') return <Badge tone="neutral">취소</Badge>;
  if (status === 'in_use') return <Badge tone="info">운행 중</Badge>;
  return undefined;
}

export function MyTripPage() {
  const who = currentEmployee();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'notfound' | 'error'>('loading');
  const [rate, setRate] = useState<number | null>(null);
  const [viewing, setViewing] = useState<Viewing | null>(null);

  const load = useCallback(() => {
    if (!id) return;
    setState('loading');
    getTrip(id)
      .then((t) => {
        setTrip(t);
        setState('ok');
      })
      .catch((err) => setState(err instanceof ApiError && err.status === 404 ? 'notfound' : 'error'));
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    getAdminSettings()
      .then((s) => setRate(s.fuelRatePerKm))
      .catch(() => setRate(null));
  }, []);

  const closeViewer = useCallback(() => setViewing(null), []);
  if (!who) return <Navigate to={withMock('/login')} replace />;
  const goBack = () => (window.history.length > 1 ? navigate(-1) : navigate(withMock('/my')));

  let body: ReactNode;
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
    const t = trip;
    const status = tripStatus(t);
    const personal = t.kind === 'personal';
    const cost = rate != null ? tripCost(t, rate) : null;
    // 마무리 안내(V2-06)를 위에 띠로 보일 때는 같은 문장을 확인할 내용에 또 적지 않는다
    const supplementBand = t.needsSupplement && t.endOdo != null;
    const checks = [...t.checks]
      .filter((c) => c.level !== 'info' && !(supplementBand && c.code === 'CLOSED_BY_NEXT'))
      .sort((a, b) => (a.level === b.level ? 0 : a.level === 'mismatch' ? -1 : 1));
    const duration = t.endedAt ? spanText(ms(t.endedAt) - ms(t.startedAt)) : null;
    const stops = stopList(t);
    const fuels = fuelList(t);
    const days = calendarDays(t.startedAt, t.endedAt);
    const project = [t.projectCode, t.projectName].filter(Boolean).join(' ');
    const expenseRows: [string, ReactNode][] = [
      ['외근·출장', t.tripType],
      ['업체명', t.clientName],
      ['계정과목', t.expenseAccount || t.accountTitle],
      ['프로젝트', project],
      ['용도', t.usage === 'commute' ? '출퇴근' : ''],
      ['통행료', t.tollCost ? <span className="tnum">{won(t.tollCost)}</span> : ''],
      ['주차비', t.parkingCost ? <span className="tnum">{won(t.parkingCost)}</span> : ''],
      ['일비', t.dailyAllowance ? <span className="tnum">{won(t.dailyAllowance)}</span> : ''],
      ['휴일 근무', t.holidayPay ? <span className="tnum">{won(t.holidayPay)}</span> : ''],
      ['기타', t.etcCost ? <span className="tnum">{won(t.etcCost)}</span> : ''],
      ['적요', t.memo],
    ];
    const hasExpense = expenseRows.some(([, v]) => v !== '' && v != null);
    const showCost = personal && status === 'completed' && cost != null;

    body = (
      <div className="mt-stack">
        <Sec id="mt-sum" title="요약" aside={t.needsSupplement ? <Badge tone="warning">미입력</Badge> : stateBadge(status)}>
          <div className="mt-car">
            <div className="lrow-media mt-car-media">
              <CarThumb model={t.model} />
            </div>
            <div className="mt-car-text">
              <span className="mt-car-model">
                {t.model} {personal && <Badge tone="neutral">개인차량</Badge>}
              </span>
              <span className="mt-plate tnum">{t.plateNo}</span>
            </div>
          </div>
          <div className="mt-figures">
            <div>
              <span className="mt-fig-label">주행거리</span>
              <span className={`mt-fig tnum${t.distanceKm != null && t.distanceKm < 0 ? ' t-danger' : ''}`}>
                {t.distanceKm != null ? (
                  <>
                    {km(t.distanceKm)}
                    <small>km</small>
                  </>
                ) : (
                  '-'
                )}
              </span>
              {/* 구간 거리 운행: 누적 주행거리 대신 한 줄(V2S-14) */}
              {t.route && (
                <span className="mv-route-line">
                  <DotList items={routeDistanceLine(t)} />
                </span>
              )}
            </div>
            {showCost && (
              <div>
                <span className="mt-fig-label">정산 금액</span>
                <span className="mt-fig tnum">{won(cost.total)}</span>
              </div>
            )}
          </div>
          <Dl
            rows={[
              [
                '일시',
                <span className="tnum">
                  {/* 돌아오는 날은 아래 줄 하나로(같은 날짜를 두 번 쓰지 않음) */}
                  <TripPeriod startedAt={t.startedAt} endedAt={t.endedAt} showEnd />
                </span>,
              ],
              // 운행 일수는 달력 날짜 기준 하나(U-26): 며칠짜리는 "3일", 하루짜리만 걸린 시간
              ['운행 시간', !t.endedAt ? '' : <span className="tnum">{days > 1 ? `${days}일` : duration}</span>],
              ['돌아오는 날', status === 'in_use' && t.returnDate ? <span className="tnum">{dayShort(t.returnDate)}</span> : ''],
            ]}
          />
        </Sec>

        {supplementBand && t.endOdo != null && (
          <div className="notice notice-warning" role="status">
            <p>{MSG.V2_06(t.endOdo)}</p>
            <div className="mv-band-actions">
              <Link to={withMock(`/my/trips/${t.id}/fill`)} className="btn btn-secondary">
                채우기
              </Link>
            </div>
          </div>
        )}

        {checks.length > 0 && (
          <Sec id="mt-checks" title="확인할 내용" aside={t.reviewStatus === 'confirmed' ? <Badge tone="info">관리자 확인 완료</Badge> : undefined}>
            <ul className="mt-checks">
              {checks.map((c, i) => (
                <li key={`${c.code}-${i}`}>
                  <span className={c.level === 'mismatch' ? 't-danger' : 't-warning'}>{ownReasonText(c)}</span>
                </li>
              ))}
            </ul>
          </Sec>
        )}

        {/* 구간 거리 운행에는 계기판 값·사진이 없다(route-contract): 사진 영역을 그리지 않는다 */}
        {!isRouteDistance(t) && (
          <Sec id="mt-photos" title={t.startPhotoUrl || t.endPhotoUrl ? '계기판 사진' : '누적 주행거리'}>
            {t.startPhotoUrl || t.endPhotoUrl ? (
              <div className="mt-photos">
                <OdoCol label="출발" src={t.startPhotoUrl} final={t.startOdo} note={t.manualReason} onOpen={setViewing} />
                <OdoCol label="도착" src={t.endPhotoUrl} final={t.endOdo} note={t.endPhotoMissingReason} onOpen={setViewing} />
              </div>
            ) : (
              // 사진이 하나도 없으면 사진 자리 없이 숫자 두 줄(P2)
              <Dl
                rows={[
                  ['출발', t.startOdo != null ? <strong className="tnum">{km(t.startOdo)}km</strong> : <span className="t-muted">기록 전</span>],
                  ['도착', t.endOdo != null ? <strong className="tnum">{km(t.endOdo)}km</strong> : <span className="t-muted">기록 전</span>],
                  ['사진 없는 이유', [t.manualReason, t.endPhotoMissingReason].filter(Boolean).join(' / ')],
                ]}
              />
            )}
          </Sec>
        )}

        <Sec id="mt-route" title="경로">
          <Dl
            rows={[
              ['출발지', t.origin || <span className="t-muted">-</span>],
              ['도착지', status === 'cancelled' ? '취소' : t.destination ? t.destination : status === 'in_use' ? '운행 중' : MSG.V2M_04],
            ]}
          />
          {stops.length > 0 && (
            <>
              <h3 className="t-label mt-subhead">들른 곳</h3>
              <ol className="mv-detail-stops" aria-label="들른 곳 순서">
                {stops.map((s, i) => (
                  <li key={`${i}-${s}`}>{s}</li>
                ))}
              </ol>
            </>
          )}
        </Sec>

        {fuels.length > 0 && (
          <Sec id="mt-fuel" title="주유" aside={fuels.length > 1 ? <span className="t-muted tnum">{fuels.length}건</span> : undefined}>
            {fuels.map((f, i) => (
              <div className="mt-fuel mv-fuel-item" key={i}>
                {f.receiptUrl && (
                  <div className="mt-receipt">
                    <PhotoBox src={f.receiptUrl} label={`주유 영수증 ${fuels.length > 1 ? i + 1 : ''}`.trim()} onOpen={setViewing} />
                  </div>
                )}
                <div className="mt-fuel-text tnum">
                  <DotList items={fuelParts(f)} />
                </div>
              </div>
            ))}
          </Sec>
        )}

        {(personal || hasExpense) && (
          <Sec id="mt-expense" title="증빙·정산">
            <Dl rows={expenseRows} />
            {personal && cost && status === 'completed' && rate != null && (
              <dl className="mt-dl mt-cost">
                <div>
                  <dt>유류비</dt>
                  <dd className="tnum">
                    <span className="t-muted">
                      {km(Math.max(0, t.distanceKm ?? 0))}km × {km(rate)}원 ={' '}
                    </span>
                    {won(cost.fuel)}
                  </dd>
                </div>
                {cost.toll > 0 && (
                  <div>
                    <dt>+ 통행료</dt>
                    <dd className="tnum">{won(cost.toll)}</dd>
                  </div>
                )}
                {cost.parking > 0 && (
                  <div>
                    <dt>+ 주차비</dt>
                    <dd className="tnum">{won(cost.parking)}</dd>
                  </div>
                )}
                {cost.other > 0 && (
                  <div>
                    <dt>+ 일비·휴일·기타</dt>
                    <dd className="tnum">{won(cost.other)}</dd>
                  </div>
                )}
                <div className="mt-cost-total">
                  <dt>합계</dt>
                  <dd className="tnum">{won(cost.total)}</dd>
                </div>
              </dl>
            )}
          </Sec>
        )}
      </div>
    );
  }

  return (
    <DriverShell className="my mt mv2">
      {/* 공용 AppBar는 navigate(-1)만 해서, 바로 열린 주소면 내 기록으로 보낸다 */}
      <header className="appbar">
        <button type="button" className="appbar-back" aria-label="뒤로" onClick={goBack}>
          <ChevronLeft size={24} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <h1>운행 기록</h1>
      </header>
      {body}
      {viewing && <Viewer v={viewing} onClose={closeViewer} />}
      {trip && state === 'ok' && tripStatus(trip) === 'in_use' && trip.employeeId === who.id && (
        <ActionBar>
          <Button variant="primary" block onClick={() => navigate(withMock('/driver/trip'))}>
            운행 중 화면
          </Button>
        </ActionBar>
      )}
    </DriverShell>
  );
}
