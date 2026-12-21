// 차량·정비 창들: 차량 추가·수정, 차량 삭제 확인, 정비 기록 추가, 정비 기록 상세(삭제).
import { useState } from 'react';
import { adminEmployeeId, createVehicle, deleteVehicle, errorMessage, isApiError, updateVehicle } from '../../api/client';
import {
  MAINTENANCE_ITEMS,
  OWNERSHIP_LABEL,
  addMaintenance,
  defaultNextDue,
  deleteMaintenance,
  fleetFromVehicle,
  updateFleet,
  type FleetInfo,
  type MaintenanceRecord,
  type Ownership,
} from '../../api/ops';
import type { Vehicle, VehicleCategory, VehicleInput } from '../../api/types';
import { DateInput } from '../../components/DateInput';
import { Button } from '../../components/ui';
import { EMPTY_CELL, fmtCell, fmtKmText, fmtPlate, fmtVehicleText, fmtWonText, km, kstDate } from '../../format';
import { MSG } from '../../messages';
import { ChevronDown, Modal } from './AdminLayout';
import { formatCommaInput, parseNumberInput } from './parts';
import './admin-pages.css';

const V = MSG.V2A_VEH;
const U = MSG.V2A_UI;

const MODEL_OPTIONS = [
  '카니발',
  'K5',
  '아반떼',
  '아이오닉 5',
  '셀토스',
  '그랜저',
  '쏘나타',
  '싼타페',
  '레이',
  'G90',
  'G80',
  'GV80',
  'K8',
  '투싼',
  '쏘렌토',
  '스타리아',
  '포터',
] as const;

const CATEGORY_OPTIONS: VehicleCategory[] = ['승용', 'SUV', '승합', '화물', '경차'];

function defaultCategory(model: string): VehicleCategory {
  if (model.includes('레이')) return '경차';
  if (/카니발|스타리아/.test(model)) return '승합';
  if (/포터|봉고/.test(model)) return '화물';
  if (/GV80|싼타페|쏘렌토|투싼|팰리세이드|아이오닉|셀토스/.test(model)) return 'SUV';
  return '승용';
}

const EMPTY_FLEET: FleetInfo = { registeredAt: null, ownership: 'owned', inspectionDueAt: null, insuranceDueAt: null, harshUse: true, turbo: false };

/** 차량 추가(vehicle=null)·수정 창. 저장하면 onSaved(바뀐 차, 토스트 문구) */
export function VehicleFormModal({
  vehicle,
  vehicles,
  inUse,
  onClose,
  onSaved,
}: {
  vehicle: Vehicle | null;
  vehicles: Vehicle[];
  inUse: boolean;
  onClose: () => void;
  onSaved: (v: Vehicle, message: string) => void;
}) {
  const editing = vehicle;
  const [model, setModel] = useState<string>(vehicle?.model ?? 'K5');
  const [category, setCategory] = useState<VehicleCategory>(vehicle?.category ?? defaultCategory(vehicle?.model ?? 'K5'));
  const [plateNo, setPlateNo] = useState(vehicle?.plateNo ?? '');
  const [odoInput, setOdoInput] = useState(vehicle?.lastOdo == null ? '' : km(vehicle.lastOdo));
  const [maintStatus, setMaintStatus] = useState(vehicle?.status === 'maintenance');
  const [fleetForm, setFleetForm] = useState<FleetInfo>(vehicle ? fleetFromVehicle(vehicle) : EMPTY_FLEET);
  const [plateErr, setPlateErr] = useState<string | null>(null);
  const [odoErr, setOdoErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const validatePlate = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed) return MSG.FLD_01('차량번호를');
    const norm = (s: string) => s.replace(/\s+/g, '');
    if (vehicles.some((v) => v.id !== editing?.id && !v.deletedAt && norm(v.plateNo) === norm(trimmed))) return MSG.FLD_06;
    return null;
  };
  const validateOdo = (val: string) => {
    const parsed = parseNumberInput(val);
    if (parsed == null) return null;
    if (Number.isNaN(parsed)) return MSG.FLD_02;
    return null;
  };

  const handleSaveVehicle = async () => {
    if (saving) return;
    const pErr = validatePlate(plateNo);
    const oErr = validateOdo(odoInput);
    setPlateErr(pErr);
    setOdoErr(oErr);
    if (pErr || oErr) return;
    const parsedOdo = parseNumberInput(odoInput);
    const payload: VehicleInput = {
      plateNo: plateNo.trim(),
      model,
      kind: editing?.kind ?? 'corporate',
      category,
      lastOdo: parsedOdo == null || Number.isNaN(parsedOdo) ? null : parsedOdo,
      status: editing ? (maintStatus ? 'maintenance' : inUse ? 'in_use' : 'available') : 'available',
      ownerEmployeeId: editing?.ownerEmployeeId ?? null,
    };
    setSaving(true);
    try {
      const saved = editing ? await updateVehicle(editing.id, payload) : await createVehicle(payload);
      const savedFleet = await updateFleet(saved.id, fleetForm);
      onSaved({ ...saved, ...savedFleet } as Vehicle, editing ? V.savedToast : V.addedToast);
    } catch (e) {
      setPlateErr(errorMessage(e, 'save'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={editing ? V.editTitle : V.addTitle} size="wide" showCloseIcon onClose={() => !saving && onClose()}>
      <div className="modal-body">
        <div className="fields-2">
          <div className="field">
            <label htmlFor="v-plate">{V.fieldPlate}</label>
            <input
              id="v-plate"
              className="input tnum"
              placeholder="예: 12가3456"
              value={plateNo}
              aria-invalid={plateErr ? 'true' : undefined}
              aria-describedby={plateErr ? 'v-plate-err' : undefined}
              onChange={(e) => {
                setPlateNo(e.target.value);
                if (plateErr) setPlateErr(validatePlate(e.target.value));
              }}
              onBlur={() => setPlateErr(validatePlate(plateNo))}
            />
            {plateErr && (
              <p className="field-error" id="v-plate-err">
                {plateErr}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="v-model">{V.fieldModel}</label>
            <span className="select-wrap">
              <select
                id="v-model"
                className="input"
                value={model}
                onChange={(e) => {
                  const next = e.target.value;
                  setModel(next);
                  setCategory(defaultCategory(next));
                }}
              >
                {!MODEL_OPTIONS.includes(model as (typeof MODEL_OPTIONS)[number]) && (
                  <option value={model}>{model}</option>
                )}
                {MODEL_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </span>
          </div>

          <div className="field">
            <span className="field-label" id="v-kind">
              {V.fieldCategory}
            </span>
            <div className="tabs tabs-block" role="tablist" aria-labelledby="v-kind">
              {CATEGORY_OPTIONS.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={category === cat}
                  onClick={() => setCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="v-odo">{V.fieldOdo}</label>
            <div className="input-unit">
              <input
                id="v-odo"
                className="input num"
                inputMode="numeric"
                placeholder="0"
                value={odoInput}
                aria-invalid={odoErr ? 'true' : undefined}
                aria-describedby={odoErr ? 'v-odo-err' : undefined}
                onChange={(e) => {
                  const formatted = formatCommaInput(e.target.value);
                  setOdoInput(formatted);
                  if (odoErr) setOdoErr(validateOdo(formatted));
                }}
                onBlur={() => setOdoErr(validateOdo(odoInput))}
              />
              <span>km</span>
            </div>
            {odoErr && (
              <p className="field-error" id="v-odo-err">
                {odoErr}
              </p>
            )}
          </div>

          <div className="field">
            <span className="field-label" id="v-own">
              {V.fieldOwnership}
            </span>
            <div className="tabs tabs-block" role="radiogroup" aria-labelledby="v-own">
              {(Object.keys(OWNERSHIP_LABEL) as Ownership[]).map((o) => (
                <button
                  key={o}
                  type="button"
                  role="radio"
                  aria-checked={fleetForm.ownership === o}
                  onClick={() => setFleetForm((f) => ({ ...f, ownership: o }))}
                >
                  {OWNERSHIP_LABEL[o]}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="v-reg">{V.fieldRegisteredAt}</label>
            <DateInput
              id="v-reg"
              value={fleetForm.registeredAt ?? ''}
              ariaLabel={V.fieldRegisteredAt}
              onChange={(val) => setFleetForm((f) => ({ ...f, registeredAt: val || null }))}
            />
          </div>

          <div className="field">
            <label htmlFor="v-insp">{V.fieldInspectionDue}</label>
            <DateInput
              id="v-insp"
              value={fleetForm.inspectionDueAt ?? ''}
              ariaLabel={V.fieldInspectionDue}
              onChange={(val) => setFleetForm((f) => ({ ...f, inspectionDueAt: val || null }))}
            />
          </div>

          <div className="field">
            <label htmlFor="v-insu">{V.fieldInsuranceDue}</label>
            <DateInput
              id="v-insu"
              value={fleetForm.insuranceDueAt ?? ''}
              ariaLabel={V.fieldInsuranceDue}
              onChange={(val) => setFleetForm((f) => ({ ...f, insuranceDueAt: val || null }))}
            />
          </div>
        </div>

        <div className="veh-modal-checks">
          {editing && (
            <label className="check-field">
              <input
                type="checkbox"
                className="check"
                checked={maintStatus}
                onChange={(e) => setMaintStatus(e.target.checked)}
              />
              <span>{V.fieldMaintCheck}</span>
            </label>
          )}
          <label className="check-field">
            <input
              type="checkbox"
              className="check"
              checked={fleetForm.harshUse}
              onChange={(e) => setFleetForm((f) => ({ ...f, harshUse: e.target.checked }))}
            />
            <span>{V.fieldHarsh}</span>
          </label>
          <label className="check-field">
            <input
              type="checkbox"
              className="check"
              checked={fleetForm.turbo}
              onChange={(e) => setFleetForm((f) => ({ ...f, turbo: e.target.checked }))}
            />
            <span>{V.fieldTurbo}</span>
          </label>
        </div>
      </div>
      <div className="modal-actions">
        <Button variant="secondary" disabled={saving} onClick={onClose}>
          {U.close}
        </Button>
        <Button variant="primary" disabled={saving} onClick={handleSaveVehicle}>
          {saving ? U.saving : editing ? U.save : '추가'}
        </Button>
      </div>
    </Modal>
  );
}

/** 차량 삭제 확인 */
export function DeleteVehicleModal({ vehicle, onClose, onDeleted }: { vehicle: Vehicle; onClose: () => void; onDeleted: () => void }) {
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const run = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await deleteVehicle(vehicle.id);
      onDeleted();
    } catch (e) {
      setDeleteError(isApiError(e, 'VEHICLE_IN_USE') ? '운행 중인 차량은 삭제할 수 없습니다.' : errorMessage(e, 'save'));
    } finally {
      setDeleting(false);
    }
  };
  return (
    <Modal title={V.deleteConfirmTitle(fmtVehicleText(vehicle.model, vehicle.plateNo))} onClose={() => !deleting && onClose()}>
      <div className="modal-body">
        <div className="modal-target">
          <strong>{vehicle.model}</strong>
          <span className="tnum">{fmtPlate(vehicle.plateNo)}</span>
        </div>
        <p>{V.deleteConfirmBody}</p>
        {deleteError && (
          <div className="notice notice-danger" role="alert">
            {deleteError}
          </div>
        )}
      </div>
      <div className="modal-actions">
        <Button variant="secondary" disabled={deleting} onClick={onClose}>
          {U.close}
        </Button>
        <Button variant="danger" disabled={deleting} onClick={run}>
          {deleting ? '삭제 중' : '삭제'}
        </Button>
      </div>
    </Modal>
  );
}

export function AddMaintenanceRecordModal({
  vehicles,
  initialVehicleId,
  initialItem,
  title,
  onClose,
  onSaved,
}: {
  vehicles: Vehicle[];
  initialVehicleId: string;
  initialItem: string;
  title: string;
  onClose: () => void;
  onSaved: (r: MaintenanceRecord) => void;
}) {
  const [vehicleId, setVehicleId] = useState(initialVehicleId);
  const selectedVehicle = vehicles.find((v) => v.id === vehicleId) ?? vehicles[0];
  const [item, setItem] = useState(initialItem);
  const [date, setDate] = useState(() => kstDate());
  const [odoInput, setOdoInput] = useState(() =>
    selectedVehicle?.lastOdo != null ? km(selectedVehicle.lastOdo) : '',
  );
  const [costInput, setCostInput] = useState('');
  const [vendor, setVendor] = useState('');
  const [memo, setMemo] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [tried, setTried] = useState(false);
  // 정기검사·보험 갱신: 다음 만료일(기본값은 날짜에서 계산, 고치면 그 값을 보낸다)
  const [nextDueEdit, setNextDueEdit] = useState<string | null>(null);

  const today = kstDate();
  const dateError =
    tried && !date ? '날짜를 입력해 주세요.' : date > today ? '오늘 이후 날짜는 기록할 수 없습니다.' : '';
  const hasNextDue = item === '정기검사' || item === '보험 갱신';
  const nextDueDefault = selectedVehicle
    ? defaultNextDue(item, date, fleetFromVehicle(selectedVehicle), selectedVehicle.category)
    : null;
  const nextDue = nextDueEdit ?? nextDueDefault ?? '';
  const defaultYears = nextDueDefault && date ? Number(nextDueDefault.slice(0, 4)) - Number(date.slice(0, 4)) : 0;
  const nextDueHint =
    item === '정기검사'
      ? `처음에는 검사일 + ${defaultYears || 2}년입니다. 검사증의 다음 만료일과 다르면 고쳐 주세요.`
      : '처음에는 갱신일 + 1년입니다. 증권의 만료일과 다르면 고쳐 주세요.';
  const nextDueError =
    hasNextDue && tried && !nextDue
      ? '다음 만료일을 입력해 주세요.'
      : hasNextDue && nextDue && date && nextDue <= date
        ? '다음 만료일은 날짜보다 뒤여야 합니다.'
        : '';

  const handleVehicleChange = (nextId: string) => {
    setVehicleId(nextId);
    setNextDueEdit(null);
    const nextVeh = vehicles.find((v) => v.id === nextId);
    setOdoInput(nextVeh?.lastOdo != null ? km(nextVeh.lastOdo) : '');
  };

  const handleSubmit = () => {
    setTried(true);
    if (!selectedVehicle || !date || date > today) return;
    if (hasNextDue && (!nextDue || nextDue <= date)) return;
    const odoNum = parseNumberInput(odoInput);
    const costNum = parseNumberInput(costInput);
    if (Number.isNaN(odoNum) || Number.isNaN(costNum)) {
      setError(MSG.FLD_02);
      return;
    }
    setSaving(true);
    setError('');
    addMaintenance(selectedVehicle.id, {
      date,
      odo: odoNum ?? selectedVehicle.lastOdo,
      item,
      cost: costNum,
      vendor: vendor.trim(),
      memo: memo.trim(),
      employeeId: adminEmployeeId(),
      nextDueAt: hasNextDue ? nextDue : null,
    })
      .then(onSaved)
      .catch(() => setError(MSG.ERR_01))
      .finally(() => setSaving(false));
  };

  return (
    <Modal title={title} size="wide" showCloseIcon onClose={() => !saving && onClose()}>
      <div className="modal-body">
        {error && (
          <div className="notice notice-danger" role="alert">
            {error}
          </div>
        )}
        <div className="fields-2">
          <div className="field">
            <label htmlFor="mr-veh">차량</label>
            <span className="select-wrap">
              <select
                id="mr-veh"
                className="input"
                value={vehicleId}
                onChange={(e) => handleVehicleChange(e.target.value)}
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {fmtVehicleText(v.model, v.plateNo)}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </span>
          </div>

          <div className="field">
            <label htmlFor="mr-item">항목</label>
            <span className="select-wrap">
              <select
                id="mr-item"
                className="input"
                value={item}
                onChange={(e) => {
                  setItem(e.target.value);
                  setNextDueEdit(null);
                }}
              >
                {MAINTENANCE_ITEMS.map((i) => (
                  <option key={i} value={i}>
                    {i}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </span>
          </div>

          <div className="field">
            <label htmlFor="mr-date">날짜</label>
            <DateInput
              id="mr-date"
              value={date}
              max={today}
              ariaLabel="정비 날짜"
              invalid={Boolean(dateError)}
              required
              onChange={setDate}
            />
            {dateError && <span className="field-error">{dateError}</span>}
          </div>

          {hasNextDue && (
            <div className="field">
              <label htmlFor="mr-next">다음 만료일</label>
              <DateInput
                id="mr-next"
                value={nextDue}
                min={date || undefined}
                ariaLabel="다음 만료일"
                invalid={Boolean(nextDueError)}
                required
                onChange={(val) => setNextDueEdit(val)}
              />
              {nextDueError ? (
                <span className="field-error">{nextDueError}</span>
              ) : (
                <span className="field-hint">
                  {nextDueHint}
                </span>
              )}
            </div>
          )}

          <div className="field">
            <label htmlFor="mr-odo">
              누적 주행거리 <span className="field-optional">(선택)</span>
            </label>
            <div className="input-unit">
              <input
                id="mr-odo"
                className="input num"
                inputMode="numeric"
                value={odoInput}
                onChange={(e) => setOdoInput(formatCommaInput(e.target.value))}
              />
              <span>km</span>
            </div>
          </div>

          <div className="field">
            <label htmlFor="mr-cost">
              비용 <span className="field-optional">(선택)</span>
            </label>
            <div className="input-unit">
              <input
                id="mr-cost"
                className="input num"
                inputMode="numeric"
                value={costInput}
                onChange={(e) => setCostInput(formatCommaInput(e.target.value))}
              />
              <span>원</span>
            </div>
          </div>

          <div className="field">
            <label htmlFor="mr-vendor">
              정비소 <span className="field-optional">(선택)</span>
            </label>
            <input
              id="mr-vendor"
              className="input"
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              placeholder="예: 현대 블루핸즈 성수"
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="mr-memo">
            메모 <span className="field-optional">(선택)</span>
          </label>
          <input id="mr-memo" className="input" value={memo} onChange={(e) => setMemo(e.target.value)} />
        </div>
      </div>

      <div className="modal-actions">
        <Button variant="secondary" disabled={saving} onClick={onClose}>
          {U.close}
        </Button>
        <Button variant="primary" disabled={saving} onClick={handleSubmit}>
          {saving ? U.saving : U.save}
        </Button>
      </div>
    </Modal>
  );
}

export function MaintenanceRecordDetailModal({
  record,
  onClose,
  onDeleted,
}: {
  record: MaintenanceRecord & { plateNo: string; model: string };
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const runDelete = () => {
    setBusy(true);
    setError('');
    deleteMaintenance(record.id)
      .then(onDeleted)
      .catch(() => setError(MSG.ERR_01))
      .finally(() => setBusy(false));
  };

  return (
    <Modal title={V.recordDetailTitle} showCloseIcon onClose={() => !busy && onClose()}>
      <div className="modal-body">
        <div className="modal-target">
          <strong>
            {record.item} · {record.date}
          </strong>
          <span className="tnum">{fmtVehicleText(record.model, record.plateNo)}</span>
        </div>

        <dl className="rsv-detail-kv">
          <div>
            <dt>누적 주행거리</dt>
            <dd className="tnum">{fmtKmText(record.odo)}</dd>
          </div>
          <div>
            <dt>비용</dt>
            <dd className="tnum">{record.cost && record.cost > 0 ? fmtWonText(record.cost) : EMPTY_CELL}</dd>
          </div>
          <div>
            <dt>정비소</dt>
            <dd>{fmtCell(record.vendor)}</dd>
          </div>
          <div>
            <dt>메모</dt>
            <dd>{fmtCell(record.memo)}</dd>
          </div>
        </dl>

        {confirmingDelete && <p className="t-danger">{V.deleteRecordConfirm}</p>}

        {error && (
          <div className="notice notice-danger" role="alert">
            {error}
          </div>
        )}
      </div>

      <div className="modal-foot">
        <div>
          {!confirmingDelete ? (
            <Button variant="danger" disabled={busy} onClick={() => setConfirmingDelete(true)}>
              {V.deleteRecordBtn}
            </Button>
          ) : (
            <Button variant="danger" disabled={busy} onClick={runDelete}>
              {busy ? '삭제 중' : '삭제 확인'}
            </Button>
          )}
        </div>
        <div className="modal-actions">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {U.close}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
