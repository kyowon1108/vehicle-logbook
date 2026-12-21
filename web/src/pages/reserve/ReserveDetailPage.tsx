import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  availability,
  cancelReservation,
  errorMessage,
  getReservation,
  getTrip,
  listProjects,
  listVehicles,
  tripStatus,
} from '../../api/client';
import { draftFromTrip, isInProgress, loadDraft, rememberVehicle, saveDraft } from '../../api/draft';
import type { Employee, ProjectOption, Reservation, Vehicle } from '../../api/types';
import { VehicleBlock } from '../../components/VehicleBlock';
import { ActionBar, AppBar, Badge, Button, Panel } from '../../components/ui';
import { isOverdue as isOverdueAt, km, ms } from '../../format';
import { MSG } from '../../messages';
import {
  BackArrowIcon,
  CloseIcon,
  ReserveTopbar,
  statusMetaOf,
  USAGE_LABEL,
  currentEmployee,
  dayBoundsIso,
  fallbackVehicle,
  formatFullDateTime,
  formatPeriod,
  toDateStr,
  toTimeStr,
  withMock,
} from './reserveHelpers';

interface LocationState {
  toast?: string;
}

export function ReserveDetailPage() {
  const employee = currentEmployee();
  if (!employee) return <Navigate to={withMock('/login')} replace />;
  return <ReserveDetailScreen employee={employee} />;
}

function ReserveDetailScreen({ employee }: { employee: Employee }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();

  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [nextReservation, setNextReservation] = useState<Reservation | null>(null);

  const [showSpinner, setShowSpinner] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [toast, setToast] = useState('');

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeModalBtnRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setError('');
    const timer = window.setTimeout(() => setShowSpinner(true), 300);
    try {
      const [r, vList, pList] = await Promise.all([getReservation(id), listVehicles(), listProjects()]);
      const matchedVehicle = vList.find((v) => v.id === r.vehicleId) ?? fallbackVehicle(r);
      setReservation(r);
      setVehicle(matchedVehicle);
      setProjects(pList);

      // 같은 날 다음 예약 조회(반납 지연/운행 중 안내용)
      const { from, to } = dayBoundsIso(toDateStr(new Date(r.endAt)));
      const avail = await availability(r.vehicleId, from, to, r.id);
      const endMs = ms(r.endAt);
      const next = avail.reservations.find((item) => ms(item.startAt) >= endMs) ?? null;
      setNextReservation(next);
    } catch {
      setError(MSG.ERR_02);
    } finally {
      window.clearTimeout(timer);
      setShowSpinner(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const state = location.state as LocationState | null;
    if (state?.toast) {
      setToast(state.toast);
      navigate(location.pathname + location.search, { replace: true, state: null });
    }
  }, [location.pathname, location.search, location.state, navigate]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(''), 3000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!confirmOpen) return;
    closeModalBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !cancelling) {
        setConfirmOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancelling, confirmOpen]);

  const openCancelModal = (btn: HTMLButtonElement) => {
    triggerRef.current = btn;
    setActionError('');
    setConfirmOpen(true);
  };

  const closeCancelModal = () => {
    if (cancelling) return;
    setConfirmOpen(false);
    triggerRef.current?.focus();
  };

  const handleConfirmCancel = async () => {
    if (!reservation || !employee || cancelling) return;
    setCancelling(true);
    setActionError('');
    try {
      await cancelReservation(reservation.id, employee.id);
      navigate(withMock('/reserve'), { state: { toast: MSG.RSV_05 } });
    } catch (err) {
      setActionError(errorMessage(err, 'save'));
      setConfirmOpen(false);
    } finally {
      setCancelling(false);
    }
  };

  // 운행 중에는 다른 차를 섞지 않는다. 차 고르기(/driver)에서 예약 차량·프로젝트·돌아오는 날이 미리 선택된다.
  const handleStartDrive = () => {
    if (!vehicle || !reservation) return;
    if (isInProgress(loadDraft())) {
      navigate(withMock('/'));
      return;
    }
    rememberVehicle(vehicle.id);
    navigate(withMock('/driver'));
  };

  const handleArriveDrive = async () => {
    if (!vehicle || !reservation) return;
    const draft = loadDraft();
    if (isInProgress(draft)) {
      navigate(withMock(draft.tripId === reservation.tripId ? '/driver/end' : '/'));
      return;
    }
    if (!reservation.tripId) {
      navigate(withMock('/'));
      return;
    }
    try {
      const trip = await getTrip(reservation.tripId);
      if (tripStatus(trip) !== 'in_use') {
        navigate(withMock('/'));
        return;
      }
      saveDraft(draftFromTrip(trip, vehicle, employee));
      navigate(withMock('/driver/end'));
    } catch (err) {
      setActionError(errorMessage(err, 'load'));
    }
  };

  const nowMs = Date.now();
  // 본인 예약만 바꾸거나 취소·출발한다(api-contract 0장 403 NOT_OWNER)
  const isOwner = reservation != null && employee != null && reservation.employeeId === employee.id;
  const canStartDrive =
    isOwner &&
    reservation != null &&
    reservation.status === 'active' &&
    nowMs >= ms(reservation.startAt) - 3600_000;
  const isInUse = isOwner && reservation?.status === 'in_use';
  const isActive = isOwner && reservation?.status === 'active';
  // 반납 지연: in_use + 반납 예정 + 30분(api-contract 12:55 결정 1)
  const isOverdue = reservation != null && isOverdueAt(reservation, nowMs);

  const projectLabel = useMemo(() => {
    if (!reservation?.projectCode) return '';
    if (reservation.projectName) return `${reservation.projectCode} · ${reservation.projectName}`;
    const found = projects.find((p) => p.code === reservation.projectCode);
    return found ? `${found.code} · ${found.name}` : reservation.projectCode;
  }, [projects, reservation?.projectCode, reservation?.projectName]);

  const statusMeta = reservation ? statusMetaOf(reservation) : null;
  const hasTwoBarButtons = isActive || isInUse;

  return (
    <div className="rsv-shell">
      <ReserveTopbar employee={employee} />

      <main className={`mobile rsv rsv-narrow ${hasTwoBarButtons ? 'rsv-bar-2' : ''}`}>
        <AppBar title="예약 상세" />

        <div className="rsv-page-head rsv-only-desktop">
          <div className="rsv-head-title">
            <Link to={withMock('/reserve')} className="rsv-back-link" aria-label="예약 목록으로">
              <BackArrowIcon />
            </Link>
            <h1 className="t-page">예약 상세</h1>
          </div>

          {reservation && (
            <div className="rsv-actions">
              {isActive && (
                <>
                  <Button variant="secondary" onClick={(e) => openCancelModal(e.currentTarget)}>
                    예약 취소
                  </Button>
                  <Link to={withMock(`/reserve/new?edit=${reservation.id}`)} className="btn btn-secondary">
                    예약 수정
                  </Link>
                  {canStartDrive && (
                    <Button variant="primary" onClick={handleStartDrive}>
                      운행 시작
                    </Button>
                  )}
                </>
              )}
              {isInUse && (
                <>
                  <Link to={withMock(`/reserve/new?edit=${reservation.id}`)} className="btn btn-secondary">
                    예약 수정
                  </Link>
                  <Button variant="primary" onClick={() => void handleArriveDrive()}>
                    도착 기록하기
                  </Button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="stack">
          {error && (
            <div className="notice notice-danger rsv-error-bar" role="alert">
              <span>{error}</span>
              <Button variant="secondary" onClick={() => void load()}>
                다시 시도
              </Button>
            </div>
          )}

          {actionError && (
            <p className="notice notice-danger" role="alert">
              {actionError}
            </p>
          )}

          {showSpinner && !reservation && (
            <Panel>
              <div className="rsv-loading" role="status">
                <span className="spinner" aria-hidden="true" />
                <span>불러오는 중</span>
              </div>
            </Panel>
          )}

          {isOverdue && reservation && (
            <p className="notice notice-warning" role="alert">
              {MSG.RSV_08(toTimeStr(new Date(reservation.endAt)))}
            </p>
          )}

          {reservation && vehicle && statusMeta && (
            <Panel>
              <div className="rsv-detail-grid">
                <div className="rsv-veh-block">
                  <div className="rsv-veh-status">
                    <span className="t-label t-muted">예약 차량</span>
                    <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                  </div>
                  <VehicleBlock vehicle={vehicle} hero />
                  {vehicle.lastOdo != null && (
                    <p className="rsv-veh-num">
                      <span>{isInUse ? '출발 누적 주행거리' : '직전 도착 누적 주행거리'}</span>
                      <strong>{km(vehicle.lastOdo)}km</strong>
                    </p>
                  )}
                </div>

                <dl className="rsv-kv">
                  <dt>출발</dt>
                  <dd className="rsv-kv-strong">{formatFullDateTime(reservation.startAt)}</dd>

                  <dt>{isInUse ? '반납 예정' : '반납'}</dt>
                  <dd className="rsv-kv-strong">{formatFullDateTime(reservation.endAt)}</dd>

                  <dt>목적</dt>
                  <dd>{USAGE_LABEL[reservation.usage ?? 'general']}</dd>

                  <dt>행선지</dt>
                  <dd>{reservation.destination || '-'}</dd>

                  {projectLabel && (
                    <>
                      <dt>프로젝트</dt>
                      <dd>{projectLabel}</dd>
                    </>
                  )}

                  {isInUse && nextReservation && (
                    <>
                      <dt>다음 예약</dt>
                      <dd>
                        {toTimeStr(new Date(nextReservation.startAt))} · {nextReservation.employeeName}
                      </dd>
                    </>
                  )}

                  <dt>사용자</dt>
                  <dd>
                    {reservation.employeeName}
                    {reservation.department ? ` · ${reservation.department}` : ''}
                  </dd>

                  {reservation.cancelReason && (
                    <>
                      <dt>취소 사유</dt>
                      <dd>{reservation.cancelReason}</dd>
                    </>
                  )}
                </dl>
              </div>

              {isActive && canStartDrive && (
                <div className="rsv-panel-foot rsv-only-mobile">
                  <button
                    type="button"
                    className="btn rsv-btn-text"
                    onClick={(e) => openCancelModal(e.currentTarget)}
                  >
                    예약 취소
                  </button>
                </div>
              )}
            </Panel>
          )}
        </div>

        {reservation && hasTwoBarButtons && (
          <ActionBar>
            {isActive && canStartDrive && (
              <>
                <Button variant="primary" block onClick={handleStartDrive}>
                  운행 시작
                </Button>
                <Link to={withMock(`/reserve/new?edit=${reservation.id}`)} className="btn btn-secondary btn-block">
                  예약 수정
                </Link>
              </>
            )}
            {isActive && !canStartDrive && (
              <>
                <Link to={withMock(`/reserve/new?edit=${reservation.id}`)} className="btn btn-secondary btn-block">
                  예약 수정
                </Link>
                <button
                  type="button"
                  className="btn rsv-btn-text btn-block"
                  onClick={(e) => openCancelModal(e.currentTarget)}
                >
                  예약 취소
                </button>
              </>
            )}
            {isInUse && (
              <>
                <Button variant="primary" block onClick={() => void handleArriveDrive()}>
                  도착 기록
                </Button>
                <Link to={withMock(`/reserve/new?edit=${reservation.id}`)} className="btn btn-secondary btn-block">
                  예약 수정
                </Link>
              </>
            )}
          </ActionBar>
        )}
      </main>

      {confirmOpen && reservation && vehicle && (
        <div
          className="rsv-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCancelModal();
          }}
        >
          <div
            className="rsv-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rsv-cancel-title"
            aria-describedby="rsv-cancel-body"
          >
            <div className="rsv-modal-head">
              <h2 className="t-section" id="rsv-cancel-title">
                {MSG.RSV_04_TITLE}
              </h2>
              <button
                ref={closeModalBtnRef}
                type="button"
                className="rsv-icon-btn rsv-icon-btn-plain"
                aria-label="닫기"
                disabled={cancelling}
                onClick={closeCancelModal}
              >
                <CloseIcon />
              </button>
            </div>
            <p className="rsv-modal-body" id="rsv-cancel-body">
              {MSG.RSV_04_BODY(
                `${vehicle.model} · ${vehicle.plateNo}`,
                formatPeriod(reservation.startAt, reservation.endAt).split('~')[0],
                formatPeriod(reservation.startAt, reservation.endAt).split('~')[1] ?? '',
              )}
            </p>
            <div className="rsv-modal-actions">
              <Button variant="secondary" disabled={cancelling} onClick={closeCancelModal}>
                돌아가기
              </Button>
              <Button variant="danger" disabled={cancelling} onClick={() => void handleConfirmCancel()}>
                {cancelling ? '취소 중' : '예약 취소'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <p className={`toast rsv-toast ${hasTwoBarButtons ? 'rsv-toast-bar-2' : ''}`} role="status">
          {toast}
        </p>
      )}
    </div>
  );
}
