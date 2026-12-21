// 통계(/admin/stats, 목업 a6): 과제의 "차량 운영 현황"만. 탭 [차량별 | 이용자별], 기간, [법인 | 개인].
// 차량별: 차종 | 차량번호 | n월 운행(운행·주행거리·이용자·이용 기간) | 주유(주유량·법인카드·개인카드) + 합계.
// 차 줄을 누르면 그 아래로 이용자 줄(이용자 | 부서 | 운행 | km | 이용 기간 | 주유)이 펼쳐진다(이용자별 탭과 같은 방식).
// 이용자별: 이용자 | 부서 | 이용 차량(대) | 운행 | 주행거리 | 이용 기간(첫날 ~ 마지막 날) | 주유 + 합계.
// 이용자 줄을 누르면 그 아래로 차량별 줄(차종 | 차량번호 …)이 펼쳐지고, 차량 줄의 운행(건)은 운행 기록(그 사람·차·기간)으로 간다.
import { useEffect, useMemo, useState } from 'react';
import { kstDay } from '../../api/flow';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { getStats, type EmployeeStats, type Stats, type StatsUse, type VehicleStats } from '../../api/ops';
import type { VehicleKind } from '../../api/types';
import { GridTable, PeriodPicker, monthRangeOf, type GridColumn } from '../../components/admin';
import { MSG } from '../../messages';
import { AdminLayout } from './AdminLayout';
import './stats.css';

const S = MSG.WS_STATS;

const num = (n: number | null | undefined) => (n ?? 0).toLocaleString('ko-KR');
const liters = (n: number | null | undefined) => (n ?? 0).toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const md = (ymd: string) => `${ymd.slice(5, 7)}.${ymd.slice(8, 10)}`;

/** 한 달 전체를 고른 기간이면 그 달 숫자 */
function fullMonth(from: string, to: string): number | null {
  const r = monthRangeOf(from.slice(0, 7));
  return r.from === from && r.to === to ? Number(from.slice(5, 7)) : null;
}

/** 이용 기간: 운행한 첫날과 마지막 날(출발일). 하루면 날짜 하나 */
function spanOfDays(days: string[]): { first: string; last: string } | null {
  const d = [...days].sort();
  return d.length ? { first: d[0], last: d[d.length - 1] } : null;
}

function spanText(days: string[]): string {
  const s = spanOfDays(days);
  if (!s) return '';
  return s.first === s.last ? md(s.first) : `${md(s.first)} ~ ${md(s.last)}`;
}

/** 차량별 표의 줄: 차 줄, 펼치면 그 아래 이용자 줄 */
type CRow = { kind: 'car'; v: VehicleStats } | { kind: 'user'; v: VehicleStats; u: StatsUse };

/** 이용자별 표의 줄: 사람 줄, 펼치면 그 아래 차량 줄 */
type PRow = { kind: 'person'; p: EmployeeStats } | { kind: 'car'; p: EmployeeStats; c: StatsUse };

const daysOf = (r: PRow) => (r.kind === 'car' ? r.c.days : (r.p.cars ?? []).flatMap((c) => c.days));
const fuelOf = (r: PRow) => {
  const src = r.kind === 'car' ? r.c : r.p;
  return { liters: src.fuelLiters, corp: src.fuelByCard?.corporate, pers: src.fuelByCard?.personal };
};

/** 주유 세 칸(차량별·이용자별 같은 모양) */
function fuelCols<T>(get: (r: T) => { liters?: number; corp?: number; pers?: number }): GridColumn<T>[] {
  return [
    {
      key: 'liters',
      header: S.colLiters,
      group: S.grpFuel,
      kind: 'num',
      render: (r) => liters(get(r).liters),
      sortValue: (r) => get(r).liters ?? 0,
      total: (rows) => liters(rows.reduce((a, r) => a + (get(r).liters ?? 0), 0)),
    },
    {
      key: 'corp',
      header: S.colCorpCard,
      group: S.grpFuel,
      kind: 'num',
      render: (r) => num(get(r).corp),
      sortValue: (r) => get(r).corp ?? 0,
      total: (rows) => num(rows.reduce((a, r) => a + (get(r).corp ?? 0), 0)),
    },
    {
      key: 'pers',
      header: S.colPersCard,
      group: S.grpFuel,
      kind: 'num',
      render: (r) => num(get(r).pers),
      sortValue: (r) => get(r).pers ?? 0,
      total: (rows) => num(rows.reduce((a, r) => a + (get(r).pers ?? 0), 0)),
    },
  ];
}

export function StatsPage() {
  const today = useMemo(() => kstDay(Date.now()), []);
  const first = useMemo(() => monthRangeOf(today.slice(0, 7)), [today]);
  const [tab, setTab] = useState<'cars' | 'people'>('cars');
  const [kind, setKind] = useState<VehicleKind>('corporate');
  const [from, setFrom] = useState(first.from);
  const [to, setTo] = useState(first.to);
  const [stats, setStats] = useState<Stats | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const navigate = useNavigate();

  useEffect(() => {
    let alive = true;
    setFailed(false);
    getStats({ from, to, kind })
      .then((s) => alive && setStats(s))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [from, to, kind, tick]);

  const cars = stats?.vehicles ?? [];
  const people = stats?.employees ?? [];
  const personRows = useMemo<PRow[]>(() => people.map((p) => ({ kind: 'person' as const, p })), [people]);

  const toggle = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const openTrips = (p: EmployeeStats, c: StatsUse) => {
    const q = new URLSearchParams({ view: 'all', from, to, vehicleId: c.id, q: p.name });
    if (kind === 'personal') q.set('kind', 'personal');
    navigate(`/admin/trips?${q}`);
  };

  const personCols: GridColumn<PRow>[] = [
    {
      key: 'name',
      header: S.colPerson,
      render: (r) => {
        if (r.kind === 'car') return <span className="st-sub st-model">{r.c.name}</span>;
        const isOpen = open.has(r.p.employeeId);
        return (
          <button
            type="button"
            className="st-toggle"
            aria-expanded={isOpen}
            aria-label={isOpen ? S.collapse(r.p.name) : S.expand(r.p.name)}
            onClick={() => toggle(r.p.employeeId)}
          >
            {isOpen ? (
              <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
            )}
            <b>{r.p.name}</b>
          </button>
        );
      },
      sortValue: (r) => r.p.name,
    },
    {
      key: 'dept',
      header: S.colDept,
      render: (r) => (r.kind === 'car' ? <span className="st-plate">{r.c.sub}</span> : r.p.department),
      sortValue: (r) => r.p.department,
    },
    {
      key: 'cars',
      header: S.colCars,
      kind: 'num',
      render: (r) => (r.kind === 'car' ? '' : S.carCount(r.p.cars?.length ?? 0)),
      sortValue: (r) => r.p.cars?.length ?? 0,
    },
    {
      key: 'trips',
      header: S.colTrips,
      kind: 'num',
      render: (r) =>
        r.kind === 'car' ? (
          <button
            type="button"
            className="st-link"
            aria-label={S.openTrips(r.p.name, `${r.c.name} ${r.c.sub}`)}
            onClick={() => openTrips(r.p, r.c)}
          >
            {num(r.c.trips)}
          </button>
        ) : (
          num(r.p.trips)
        ),
      sortValue: (r) => r.p.trips,
      total: (rows) => num(rows.reduce((a, r) => a + r.p.trips, 0)),
    },
    {
      key: 'km',
      header: S.colKm,
      kind: 'num',
      render: (r) => num(r.kind === 'car' ? r.c.distanceKm : r.p.distanceKm),
      sortValue: (r) => r.p.distanceKm,
      total: (rows) => num(rows.reduce((a, r) => a + r.p.distanceKm, 0)),
    },
    {
      key: 'span',
      header: S.colPeriod,
      kind: 'date',
      render: (r) => spanText(daysOf(r)),
      sortValue: (r) => spanOfDays(daysOf(r))?.first ?? null,
    },
    ...fuelCols<PRow>(fuelOf),
  ];
  const grp = S.grpTrips(fullMonth(from, to));

  const openCarTrips = (v: VehicleStats, u: StatsUse) => {
    const q = new URLSearchParams({ view: 'all', from, to, vehicleId: v.vehicleId, q: u.name });
    if (kind === 'personal') q.set('kind', 'personal');
    navigate(`/admin/trips?${q}`);
  };

  // 차량별: 차 줄을 누르면 그 아래로 이용자 줄(이용자 | 부서 | 운행 | km | 이용 기간 | 주유)
  const carCols: GridColumn<CRow>[] = [
    {
      key: 'model',
      header: MSG.WS_GRID.colModel,
      className: 'gt-model',
      render: (r) => {
        if (r.kind === 'user') return <span className="st-sub st-model">{r.u.name}</span>;
        const isOpen = open.has(r.v.vehicleId);
        const car = `${r.v.model} ${r.v.plateNo}`;
        return (
          <button
            type="button"
            className="st-toggle"
            aria-expanded={isOpen}
            aria-label={isOpen ? S.collapse(car) : S.expandUsers(car)}
            onClick={(e) => {
              e.stopPropagation();
              toggle(r.v.vehicleId);
            }}
          >
            {isOpen ? (
              <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
            )}
            <b>{r.v.model}</b>
          </button>
        );
      },
      sortValue: (r) => r.v.model,
    },
    {
      key: 'plate',
      header: MSG.WS_GRID.colPlate,
      className: 'gt-plate',
      render: (r) => (r.kind === 'user' ? r.u.sub : r.v.plateNo),
      sortValue: (r) => r.v.plateNo,
    },
    {
      key: 'trips',
      header: S.colTrips,
      group: grp,
      kind: 'num',
      render: (r) =>
        r.kind === 'user' ? (
          <button
            type="button"
            className="st-link"
            aria-label={S.openTrips(r.u.name, `${r.v.model} ${r.v.plateNo}`)}
            onClick={(e) => {
              e.stopPropagation();
              openCarTrips(r.v, r.u);
            }}
          >
            {num(r.u.trips)}
          </button>
        ) : (
          num(r.v.trips)
        ),
      sortValue: (r) => r.v.trips,
      total: (rows) => num(rows.reduce((a, r) => a + r.v.trips, 0)),
    },
    {
      key: 'km',
      header: S.colKm,
      group: grp,
      kind: 'num',
      render: (r) => num(r.kind === 'user' ? r.u.distanceKm : r.v.distanceKm),
      sortValue: (r) => r.v.distanceKm,
      total: (rows) => num(rows.reduce((a, r) => a + r.v.distanceKm, 0)),
    },
    {
      key: 'users',
      header: S.colUsers,
      group: grp,
      kind: 'num',
      // 이용자는 차마다 겹치므로 합계 칸은 비운다
      render: (r) => (r.kind === 'user' ? '' : num(r.v.users?.length ?? 0)),
      sortValue: (r) => r.v.users?.length ?? 0,
    },
    {
      key: 'span',
      header: S.colPeriod,
      group: grp,
      kind: 'date',
      render: (r) => spanText(r.kind === 'user' ? r.u.days : (r.v.users ?? []).flatMap((u) => u.days)),
      sortValue: (r) => spanOfDays((r.v.users ?? []).flatMap((u) => u.days))?.first ?? null,
    },
    ...fuelCols<CRow>((r) =>
      r.kind === 'user'
        ? { liters: r.u.fuelLiters, corp: r.u.fuelByCard?.corporate, pers: r.u.fuelByCard?.personal }
        : { liters: r.v.fuelLiters, corp: r.v.fuelByCard?.corporate, pers: r.v.fuelByCard?.personal },
    ),
  ];
  const carRows = useMemo<CRow[]>(() => cars.map((v) => ({ kind: 'car' as const, v })), [cars]);

  return (
    <AdminLayout>
      <div className="ws-head">
        <h1>{S.title}</h1>
      </div>
      <div className="ws-bar">
        <span className="ws-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'cars'} onClick={() => setTab('cars')}>
            {S.tabCars}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'people'} onClick={() => setTab('people')}>
            {S.tabPeople}
          </button>
        </span>
        <PeriodPicker
          from={from}
          to={to}
          onChange={(f, t) => {
            setFrom(f);
            setTo(t);
          }}
        />
        <span className="ws-sp" />
        <span className="ws-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={kind === 'corporate'} onClick={() => setKind('corporate')}>
            {S.corporate}
          </button>
          <button type="button" role="tab" aria-selected={kind === 'personal'} onClick={() => setKind('personal')}>
            {S.personal}
          </button>
        </span>
      </div>

      {failed ? (
        <p className="st-fail" role="alert">
          {S.loadFailed}{' '}
          <button type="button" onClick={() => setTick((n) => n + 1)}>
            {S.retry}
          </button>
        </p>
      ) : tab === 'cars' ? (
        <GridTable
          key="cars"
          className="st-table"
          rows={carRows}
          columns={carCols}
          rowKey={(r) => (r.kind === 'user' ? `${r.v.vehicleId}:${r.u.id}` : r.v.vehicleId)}
          childRows={(r) =>
            r.kind === 'car' && open.has(r.v.vehicleId) ? (r.v.users ?? []).map((u) => ({ kind: 'user' as const, v: r.v, u })) : null
          }
          onRowClick={(r) => r.kind === 'car' && toggle(r.v.vehicleId)}
          defaultSort={{ key: 'km', dir: 'desc' }}
          stickyFirst
          footLabel={S.total}
          ariaLabel={S.tabCars}
        />
      ) : (
        <GridTable
          key="people"
          className="st-table"
          rows={personRows}
          columns={personCols}
          rowKey={(r) => r.p.employeeId}
          childRows={(r) =>
            r.kind === 'person' && open.has(r.p.employeeId) ? (r.p.cars ?? []).map((c) => ({ kind: 'car' as const, p: r.p, c })) : null
          }
          onRowClick={(r) => r.kind === 'person' && toggle(r.p.employeeId)}
          defaultSort={{ key: 'km', dir: 'desc' }}
          stickyFirst
          footLabel={S.total}
          ariaLabel={S.tabPeople}
        />
      )}
    </AdminLayout>
  );
}
