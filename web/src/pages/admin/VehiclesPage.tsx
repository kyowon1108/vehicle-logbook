// 차량·정비(/admin/vehicles, 목업 a5·a5b). 탭 [차량 | 정비 이력].
// 차량: 표(차량 | 누적 주행거리 | 마지막 운행 | 법정 만료: 정기검사·의무보험 | 소모품) + 줄을 누르면 오른쪽에 그 차 한 대.
// 정비 이력: 기간·차량·항목으로 거르고 비용 합계.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { listTrips, listVehicles, tripStatus } from '../../api/client';
import {
  MAINTENANCE_ITEMS,
  addMonths,
  consumableInterval,
  consumableItemsFor,
  daysBetween,
  fleetFromVehicle,
  listMaintenance,
  onMaintenanceChanged,
  type FleetInfo,
  type MaintenanceRecord,
} from '../../api/ops';
import { t2ms } from '../../api/rules';
import type { Vehicle } from '../../api/types';
import { GridTable, PeriodPicker, VehiclePicker, fmtGridDate, vehicleColumns, type GridColumn } from '../../components/admin';
import { Button } from '../../components/ui';
import { kstDate } from '../../format';
import { MSG } from '../../messages';
import { AdminLayout } from './AdminLayout';
import { useToast } from './parts';
import { AddMaintenanceRecordModal, DeleteVehicleModal, MaintenanceRecordDetailModal, VehicleFormModal } from './VehicleForms';
import './vehicles.css';

const W = MSG.WS_VEH;

type Rec = MaintenanceRecord & { plateNo: string; model: string };
type Cons = { item: string; baseKm: number | null; leftKm: number | null; state: 'over' | 'soon' | 'ok' | 'nobase' };
interface CarRow {
  v: Vehicle;
  fleet: FleetInfo;
  lastTrip: string | null;
  inspection: string | null;
  insurance: string | null;
  cons: Cons[];
  recs: Rec[];
}

const isVanOrTruck = (v: Vehicle) => v.category === '승합' || v.category === '화물' || /카니발|스타리아|포터|봉고/.test(v.model);

/** 정기검사 만료일(ops.ts nextInspection과 같은 규칙): 입력한 날, 없으면 최초 등록일·마지막 검사로 계산 */
function inspectionDue(v: Vehicle, f: FleetInfo, lastInsp: string | null, today: string): string | null {
  if (f.inspectionDueAt) return f.inspectionDueAt;
  if (!f.registeredAt) return null;
  const reg = f.registeredAt;
  const interval = (at: string) => (isVanOrTruck(v) ? (daysBetween(reg, at) > 4 * 365 ? 12 : 24) : 24);
  if (lastInsp) return addMonths(lastInsp, interval(lastInsp));
  let due = isVanOrTruck(v) ? addMonths(reg, 24) : addMonths(reg, reg >= '2025-01-01' ? 60 : 48);
  while (daysBetween(today, due) < -31) due = addMonths(due, interval(due));
  return due;
}

/** 소모품 한 줄: 마지막 교체 기록이 없으면 기준 없음. 지남·임박은 ops.ts computeAlerts와 같은 기준(1,000km·30일) */
function consumables(v: Vehicle, f: FleetInfo, recs: Rec[], today: string): Cons[] {
  return consumableItemsFor(v.model).map((item) => {
    const iv = consumableInterval(item, f);
    const last = recs.find((r) => r.item === item);
    if (!iv || !last) return { item, baseKm: iv?.km ?? null, leftKm: null, state: 'nobase' as const };
    const leftKm = last.odo != null && v.lastOdo != null ? last.odo + iv.km - v.lastOdo : null;
    const leftDays = iv.months ? daysBetween(today, addMonths(last.date, iv.months)) : null;
    const over = (leftKm != null && leftKm <= 0) || (leftDays != null && leftDays <= 0);
    const soon = (leftKm != null && leftKm <= 1000) || (leftDays != null && leftDays <= 30);
    return { item, baseKm: iv.km, leftKm, state: over ? 'over' : soon ? 'soon' : 'ok' };
  });
}

// 날짜는 화면 어디서나 표 날짜 한 규칙("12.15(화)", 해가 다르면 "27.03.02(화)")
const dot = (ymd: string) => fmtGridDate(ymd);
const num = (n: number | null) => (n == null ? '' : n.toLocaleString('ko-KR'));

/** 표의 법정 만료 칸: 지났으면 "12.15(화) 지남"(위험 색), 30일 안이면 주의 색. 날짜가 없으면 빈칸 */
function DueCell({ ymd, today }: { ymd: string | null; today: string }) {
  if (!ymd) return null;
  const left = daysBetween(today, ymd);
  if (left < 0) return <span className="t-danger-txt">{W.passed(dot(ymd))}</span>;
  if (left <= 30) return <span className="t-warn-txt">{dot(ymd)}</span>;
  return <>{dot(ymd)}</>;
}

/** 소모품 칸: 문제가 없는 차는 빈칸 */
function ConsSummary({ row }: { row: CarRow }) {
  if (row.v.status === 'maintenance') return <span className="t-muted-txt">{W.maintenance}</span>;
  const over = row.cons.filter((c) => c.state === 'over').length;
  const soon = row.cons.filter((c) => c.state === 'soon').length;
  const nobase = row.cons.filter((c) => c.state === 'nobase').length;
  const parts: { key: string; text: string; cls?: string }[] = [];
  if (over > 0) parts.push({ key: 'o', text: W.over(over), cls: 't-danger-txt' });
  if (soon > 0) parts.push({ key: 's', text: W.soon(soon), cls: 't-warn-txt' });
  if (nobase > 0) parts.push({ key: 'n', text: W.noBase(nobase) });
  return (
    <>
      {parts.map((p, i) => (
        <span key={p.key}>
          {i > 0 && ' · '}
          <span className={p.cls}>{p.text}</span>
        </span>
      ))}
    </>
  );
}

export function VehiclesPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'maintenance' ? 'log' : 'cars';
  const today = useMemo(() => kstDate(), []);

  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  const [lastTrip, setLastTrip] = useState<Map<string, string>>(new Map());
  const [inUseIds, setInUseIds] = useState<Set<string>>(new Set());
  const [records, setRecords] = useState<Rec[]>([]);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toast, showToast] = useToast();

  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(`${today.slice(0, 4)}-12-31`);
  const carFilter = params.get('vehicleId') ?? '';
  const [itemFilter, setItemFilter] = useState('');

  const [form, setForm] = useState<{ vehicle: Vehicle | null } | null>(null);
  const [deleting, setDeleting] = useState<Vehicle | null>(null);
  const [addRec, setAddRec] = useState<{ vehicleId: string; item: string; title: string } | null>(null);
  const [detail, setDetail] = useState<Rec | null>(null);

  useEffect(() => onMaintenanceChanged(() => setTick((n) => n + 1)), []);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    Promise.all([listVehicles({ includeInactive: true }), listTrips()])
      .then(async ([vList, trips]) => {
        const cars = vList.filter((v) => !v.deletedAt && v.kind === 'corporate');
        const last = new Map<string, string>();
        const using = new Set<string>();
        for (const t of trips) {
          const st = tripStatus(t);
          if (st === 'cancelled') continue;
          if (st === 'in_use') using.add(t.vehicleId);
          const cur = last.get(t.vehicleId);
          if (!cur || t2ms(t.startedAt) > t2ms(cur)) last.set(t.vehicleId, t.startedAt);
        }
        const recs = await Promise.all(
          cars.map((v) =>
            listMaintenance(v.id)
              .then((rs) => rs.map((r) => ({ ...r, plateNo: v.plateNo, model: v.model })))
              .catch(() => [] as Rec[]),
          ),
        );
        if (!alive) return;
        setVehicles(cars);
        setLastTrip(last);
        setInUseIds(using);
        setRecords(recs.flat().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)));
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [tick]);

  const rows = useMemo<CarRow[]>(() => {
    if (!vehicles) return [];
    return vehicles.map((v) => {
      const fleet = fleetFromVehicle(v);
      const recs = records.filter((r) => r.vehicleId === v.id);
      return {
        v,
        fleet,
        lastTrip: lastTrip.get(v.id) ?? null,
        inspection: inspectionDue(v, fleet, recs.find((r) => r.item === '정기검사')?.date ?? null, today),
        insurance: fleet.insuranceDueAt,
        cons: consumables(v, fleet, recs, today),
        recs,
      };
    });
  }, [vehicles, records, lastTrip, today]);

  // 처음에는 정기검사가 가장 가까운 차를 연다(표의 처음 정렬과 같은 순서)
  const selected = useMemo(() => {
    const hit = rows.find((r) => r.v.id === selectedId);
    if (hit) return hit;
    return [...rows].sort((a, b) => (a.inspection ?? '9999').localeCompare(b.inspection ?? '9999'))[0] ?? null;
  }, [rows, selectedId]);

  const switchTab = (next: 'cars' | 'log', vehicleId?: string) => {
    const p = new URLSearchParams(params);
    if (next === 'log') p.set('tab', 'maintenance');
    else p.delete('tab');
    if (vehicleId) p.set('vehicleId', vehicleId);
    else p.delete('vehicleId');
    setParams(p, { replace: true });
  };
  const setCarFilter = (id: string) => {
    const p = new URLSearchParams(params);
    if (id) p.set('vehicleId', id);
    else p.delete('vehicleId');
    setParams(p, { replace: true });
  };

  const carCols = useMemo<GridColumn<CarRow>[]>(
    () => [
      ...vehicleColumns<CarRow>((r) => r.v),
      { key: 'odo', header: W.colOdo, kind: 'num', render: (r) => num(r.v.lastOdo), sortValue: (r) => r.v.lastOdo },
      {
        key: 'last',
        header: W.colLastTrip,
        kind: 'date',
        render: (r) => (r.lastTrip ? fmtGridDate(r.lastTrip) : ''),
        sortValue: (r) => (r.lastTrip ? t2ms(r.lastTrip) : null),
      },
      {
        key: 'insp',
        header: W.colInspection,
        group: W.grpLegal,
        kind: 'date',
        render: (r) => <DueCell ymd={r.inspection} today={today} />,
        sortValue: (r) => r.inspection,
      },
      {
        key: 'ins',
        header: W.colInsurance,
        group: W.grpLegal,
        kind: 'date',
        render: (r) => <DueCell ymd={r.insurance} today={today} />,
        sortValue: (r) => r.insurance,
      },
      { key: 'cons', header: W.colConsumable, render: (r) => <ConsSummary row={r} /> },
    ],
    [today],
  );

  const items = useMemo(() => {
    const set = new Set<string>(MAINTENANCE_ITEMS);
    records.forEach((r) => set.add(r.item));
    return [...set];
  }, [records]);

  const logRows = useMemo(
    () =>
      records.filter(
        (r) => r.date >= from && r.date <= to && (!carFilter || r.vehicleId === carFilter) && (!itemFilter || r.item === itemFilter),
      ),
    [records, from, to, carFilter, itemFilter],
  );

  const logCols = useMemo<GridColumn<Rec>[]>(
    () => [
      { key: 'date', header: W.colDate, kind: 'date', render: (r) => dot(r.date), sortValue: (r) => r.date },
      ...vehicleColumns<Rec>((r) => r),
      { key: 'item', header: W.colItem, render: (r) => r.item, sortValue: (r) => r.item },
      { key: 'odo', header: W.colOdo, kind: 'num', render: (r) => num(r.odo) },
      {
        key: 'cost',
        header: W.colCost,
        kind: 'num',
        render: (r) => num(r.cost),
        sortValue: (r) => r.cost,
        total: (list) => num(list.reduce((s, r) => s + (r.cost ?? 0), 0)),
      },
      { key: 'vendor', header: W.colVendor, render: (r) => [r.vendor, r.memo].filter((x) => x && x.trim()).join(' · ') },
    ],
    [],
  );

  const openRecord = useCallback((vehicleId: string, item: string, title: string) => setAddRec({ vehicleId, item, title }), []);

  return (
    <AdminLayout toast={toast}>
      <div className="ws-head">
        <h1>{W.title}</h1>
        <div className="ws-act">
          {tab === 'cars' ? (
            <Button variant="primary" onClick={() => setForm({ vehicle: null })}>
              {W.addCar}
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={!vehicles || vehicles.length === 0}
              onClick={() => vehicles && openRecord(carFilter || vehicles[0].id, MAINTENANCE_ITEMS[0], MSG.V2A_VEH.recordModalTitle)}
            >
              {W.addRecord}
            </Button>
          )}
        </div>
      </div>

      <div className="ws-bar">
        <span className="ws-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'cars'} onClick={() => switchTab('cars')}>
            {W.tabCars}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'log'} onClick={() => switchTab('log', carFilter || undefined)}>
            {W.tabLog}
          </button>
        </span>
        {tab === 'log' && (
          <>
            <PeriodPicker
              step="year"
              from={from}
              to={to}
              onChange={(f, t) => {
                setFrom(f);
                setTo(t);
              }}
            />
            <VehiclePicker
              vehicles={(vehicles ?? []).map((v) => ({ id: v.id, model: v.model, plateNo: v.plateNo }))}
              value={carFilter}
              onChange={setCarFilter}
              allLabel={W.allCars}
              ariaLabel={W.allCars}
            />
            <span className="ws-select">
              <select className="ws-field" aria-label={W.allItems} value={itemFilter} onChange={(e) => setItemFilter(e.target.value)}>
                <option value="">{W.allItems}</option>
                {items.map((i) => (
                  <option key={i} value={i}>
                    {i}
                  </option>
                ))}
              </select>
              <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
            </span>
          </>
        )}
      </div>

      {failed ? (
        <p className="vh-fail" role="alert">
          {W.loadFailed}{' '}
          <button type="button" onClick={() => setTick((n) => n + 1)}>
            {W.retry}
          </button>
        </p>
      ) : tab === 'cars' ? (
        <div className="vh-split">
          <GridTable
            rows={rows}
            columns={carCols}
            rowKey={(r) => r.v.id}
            stickyFirst
            defaultSort={{ key: 'insp', dir: 'asc' }}
            onRowClick={(r) => setSelectedId(r.v.id)}
            rowClassName={(r) => (selected && r.v.id === selected.v.id ? 'is-sel' : undefined)}
            ariaLabel={W.title}
          />
          {selected && (
            <CarPane
              row={selected}
              today={today}
              onEdit={() => setForm({ vehicle: selected.v })}
              onDelete={() => (inUseIds.has(selected.v.id) ? showToast(W.inUseNoDelete) : setDeleting(selected.v))}
              onRecord={openRecord}
              onAllHistory={() => switchTab('log', selected.v.id)}
            />
          )}
        </div>
      ) : (
        <GridTable
          rows={logRows}
          columns={logCols}
          rowKey={(r) => r.id}
          defaultSort={{ key: 'date', dir: 'desc' }}
          onRowClick={setDetail}
          footLabel={MSG.WS_GRID.total(logRows.length)}
          ariaLabel={W.tabLog}
        />
      )}

      {form && vehicles && (
        <VehicleFormModal
          vehicle={form.vehicle}
          vehicles={vehicles}
          inUse={Boolean(form.vehicle && inUseIds.has(form.vehicle.id))}
          onClose={() => setForm(null)}
          onSaved={(v, message) => {
            setForm(null);
            setSelectedId(v.id);
            showToast(message);
            setTick((n) => n + 1);
          }}
        />
      )}
      {deleting && (
        <DeleteVehicleModal
          vehicle={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            setSelectedId(null);
            showToast(MSG.V2A_VEH.deletedToast);
            setTick((n) => n + 1);
          }}
        />
      )}
      {addRec && vehicles && vehicles.length > 0 && (
        <AddMaintenanceRecordModal
          vehicles={vehicles}
          initialVehicleId={addRec.vehicleId}
          initialItem={addRec.item}
          title={addRec.title}
          onClose={() => setAddRec(null)}
          onSaved={() => {
            setAddRec(null);
            showToast(MSG.V2A_VEH.recordSavedToast);
            setTick((n) => n + 1);
          }}
        />
      )}
      {detail && (
        <MaintenanceRecordDetailModal
          record={detail}
          onClose={() => setDetail(null)}
          onDeleted={() => {
            setDetail(null);
            showToast(MSG.V2A_VEH.recordDeletedToast);
            setTick((n) => n + 1);
          }}
        />
      )}
    </AdminLayout>
  );
}

/** 오른쪽 패널: 차 한 대 */
function CarPane({
  row,
  today,
  onEdit,
  onDelete,
  onRecord,
  onAllHistory,
}: {
  row: CarRow;
  today: string;
  onEdit: () => void;
  onDelete: () => void;
  onRecord: (vehicleId: string, item: string, title: string) => void;
  onAllHistory: () => void;
}) {
  const due = (ymd: string | null) => {
    if (!ymd) return null;
    const left = daysBetween(today, ymd);
    if (left < 0) return <span className="t-danger-txt">{W.duePassed(dot(ymd), -left)}</span>;
    if (left === 0) return <span className="t-danger-txt">{W.dueToday(dot(ymd))}</span>;
    return <span className={left <= 30 ? 't-warn-txt' : undefined}>{W.dueLeft(dot(ymd), left)}</span>;
  };

  const consCols: GridColumn<Cons>[] = [
    { key: 'item', header: W.colItem, render: (c) => c.item },
    {
      key: 'base',
      header: W.colBase,
      kind: 'num',
      render: (c) => (c.baseKm != null ? num(c.baseKm) : ''),
    },
    {
      key: 'left',
      header: W.colLeft,
      kind: 'num',
      render: (c) =>
        c.state === 'nobase' || c.leftKm == null ? (
          ''
        ) : (
          <span className={c.state === 'over' ? 't-danger-txt' : c.state === 'soon' ? 't-warn-txt' : undefined}>
            {c.leftKm < 0 ? `−${num(-c.leftKm)}` : num(c.leftKm)}
          </span>
        ),
    },
    {
      key: 'act',
      header: '',
      kind: 'action',
      // 마지막 교체 기록이 없으면 [마지막 교체] → "마지막 교체 기록" 창, 있으면 [교체] → "교체 기록" 창(버튼 이름 = 창 제목)
      render: (c) =>
        c.state === 'nobase' ? (
          <button type="button" className="btn btn-secondary gt-btn" onClick={() => onRecord(row.v.id, c.item, W.baseTitle(c.item))}>
            {W.setBase}
          </button>
        ) : (
          <button type="button" className="btn btn-secondary gt-btn" onClick={() => onRecord(row.v.id, c.item, W.replaceTitle(c.item))}>
            {W.replace}
          </button>
        ),
    },
  ];

  const histCols: GridColumn<Rec>[] = [
    { key: 'date', header: W.colDate, kind: 'date', render: (r) => dot(r.date) },
    { key: 'item', header: W.colItem, render: (r) => r.item },
    { key: 'cost', header: W.colCost, kind: 'num', render: (r) => num(r.cost) },
  ];

  return (
    <aside className="vh-pane" aria-label={`${row.v.model} ${row.v.plateNo}`}>
      <h2>
        {row.v.model} <small>{row.v.plateNo}</small>
      </h2>
      <div className="vh-acts">
        <button type="button" className="btn btn-secondary ws-btn-sm" onClick={onEdit}>
          {W.edit}
        </button>
        <button type="button" className="btn btn-danger ws-btn-sm" onClick={onDelete}>
          {W.remove}
        </button>
      </div>

      <h3>{W.legal}</h3>
      <div className="vh-row">
        <span>{W.colInspection}</span>
        <span>
          {due(row.inspection)}
          <button type="button" className="btn btn-secondary ws-btn-sm" onClick={() => onRecord(row.v.id, '정기검사', W.inspectionRecord)}>
            {W.inspectionRecord}
          </button>
        </span>
      </div>
      <div className="vh-row">
        <span>{W.colInsurance}</span>
        <span>
          {due(row.insurance)}
          <button type="button" className="btn btn-secondary ws-btn-sm" onClick={() => onRecord(row.v.id, '보험 갱신', W.insuranceRecord)}>
            {W.insuranceRecord}
          </button>
        </span>
      </div>

      <h3>{W.consumables}</h3>
      <GridTable rows={row.cons} columns={consCols} rowKey={(c) => c.item} className="vh-mini" />

      <h3>{W.history}</h3>
      {row.recs.length > 0 && <GridTable rows={row.recs.slice(0, 3)} columns={histCols} rowKey={(r) => r.id} className="vh-mini" />}
      <p className="vh-more">
        <button type="button" className="btn btn-link" onClick={onAllHistory}>
          {W.allHistory}
        </button>
      </p>
    </aside>
  );
}
