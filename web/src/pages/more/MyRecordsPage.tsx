// SCR-D08 내 기록(/my). 목업 mockups/work-site-m m7-my · m7b-my-personal(휴대폰), w1-my · w1b-my-personal(사원용 PC).
// [법인 | 개인] → ‹ 2026년 12월 › → 요약 3칸 → 날짜 머리로 묶은 카드(차 그림, 시간, 출발지 → 도착지, km, 할 일 한 줄).
// 개인 탭에만 [정산서 받기]. 1024px 이상은 엑셀식 표(법인 탭에는 엑셀 버튼 없음).
// 들어온 사람이 없으면 /login. 관리자 판정 낱말(확인 필요·불일치)은 쓰지 않는다.
import { CarImg } from '../../components/CarImg';
import { Download } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { getAdminSettings, listTrips, tripStatus } from '../../api/client';
import { fuelList, stopList } from '../../api/flow';
import { tripCost } from '../../api/ops';
import type { Employee, Trip, VehicleKind } from '../../api/types';
import { DriverShell } from '../../components/DriverShell';
import { FillRows, WmCarName, WmMonthNav, WmSeg, dayHeadOf, hmOf, hmRange, kstDayOf, mdDayOf, monthBounds, periodText, thisMonth, useFitRows, useIsWide } from '../../components/WmParts';
import { WmSortTh, useWmSort, type WmSortValue } from '../../components/WmSort';
import { MSG } from '../../messages';
import { isMissingRecord, missingTodoText } from '../driver/dmLogic';
import { USAGE_LABEL } from '../reserve/reserveHelpers';
import { currentEmployee, litersText, withMock, won } from './common';
import { downloadMine } from './exportMine';

const W = MSG.WM;
const KIND_OPTIONS = [
  ['corporate', W.corp],
  ['personal', W.personal],
] as const;
const num = (n: number) => Math.round(n).toLocaleString('ko-KR');
const ms = (iso: string) => new Date(iso).getTime();

/** 방문 목적: purpose(도착 2단계에서 저장, 서버 추가 예정) 없으면 적요(memo) */
export function purposeOf(t: Trip): string {
  return ((t as Trip & { purpose?: string }).purpose || t.memo || '').trim();
}

/** 할 일 한 줄(명사형). 홈 "미입력 기록"과 같은 규칙(isMissingRecord). 보완할 운행은 "도착 기록 채우기" */
export function todoOf(t: Trip): string | null {
  if (tripStatus(t) === 'cancelled') return null;
  if (t.needsSupplement) return W.todoSupplement;
  if (!isMissingRecord(t)) return null;
  return missingTodoText(t);
}

/** 할 일이 있는 운행은 그 자리에서 채우는 화면으로(보완은 채우기, 나머지는 한 건 수정), 없으면 읽기 전용 상세 */
function tripHref(t: Trip): string {
  if (t.needsSupplement) return `/my/trips/${t.id}/fill`;
  if (todoOf(t)) return `/driver/tidy?trip=${encodeURIComponent(t.id)}`;
  return `/my/trips/${t.id}`;
}

/** 출발지 → 들른 곳 → 도착지. 도착지가 비면 "도착지 없음"(운행 중이면 비움) */
function RouteLine({ t }: { t: Trip }) {
  const origin = (t.origin ?? '').trim();
  const dest = (t.destination ?? '').trim();
  const parts = [origin, ...stopList(t)].filter(Boolean);
  const inUse = tripStatus(t) === 'in_use';
  const tail = dest ? <span>{dest}</span> : inUse ? null : <span className="wm-miss">{W.noDest}</span>;
  if (parts.length === 0) return tail;
  return (
    <>
      {parts.join(' → ')}
      {tail && <> → {tail}</>}
    </>
  );
}

export function MyRecordsPage() {
  const who = currentEmployee();
  if (!who) return <Navigate to={withMock('/login')} replace />;
  return <MyRecordsScreen who={who} />;
}

function MyRecordsScreen({ who }: { who: Employee }) {
  const navigate = useNavigate();
  const wide = useIsWide();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [toast, setToast] = useState(() => (location.state as { toast?: string } | null)?.toast ?? '');
  useEffect(() => {
    if (!toast) return;
    window.history.replaceState({ ...window.history.state, usr: null }, '');
    const t = window.setTimeout(() => setToast(''), 3000);
    return () => window.clearTimeout(t);
  }, [toast]);
  const [kind, setKind] = useState<VehicleKind>(() => (params.get('kind') === 'personal' ? 'personal' : 'corporate'));
  const [month, setMonth] = useState(() => {
    const m = params.get('month');
    return m && /^\d{4}-\d{2}$/.test(m) && m <= thisMonth() ? m : thisMonth();
  });
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const range = useMemo(() => monthBounds(month), [month]);

  useEffect(() => {
    getAdminSettings()
      .then((s) => setRate(s.fuelRatePerKm))
      .catch(() => setRate(null));
  }, []);

  // 탭·달은 주소에도 남겨 새로고침·뒤로 가기에서 그대로
  useEffect(() => {
    const next = new URLSearchParams(params);
    next.set('kind', kind);
    next.set('month', month);
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [kind, month, params, setParams]);

  const seq = useRef(0);
  const load = useCallback(() => {
    const id = ++seq.current;
    setError(false);
    setTrips(null);
    listTrips({ employeeId: who.id, from: range.from, to: range.to })
      .then((list) => {
        if (id === seq.current) setTrips(list.sort((a, b) => ms(b.startedAt) - ms(a.startedAt)));
      })
      .catch(() => {
        if (id === seq.current) setError(true);
      });
  }, [who.id, range.from, range.to]);
  useEffect(load, [load]);

  const mine = useMemo(() => (trips ?? []).filter((t) => t.kind === kind && tripStatus(t) !== 'cancelled'), [trips, kind]);
  const done = useMemo(() => mine.filter((t) => tripStatus(t) === 'completed'), [mine]);
  const totals = useMemo(() => {
    const distance = done.reduce((s, t) => s + Math.max(0, t.distanceKm ?? 0), 0);
    const costs = done.map((t) => tripCost(t, rate ?? 0));
    const fuels = mine.flatMap((t) => fuelList(t));
    return {
      distance,
      todo: mine.filter((t) => todoOf(t) != null).length,
      fuelCost: costs.reduce((s, c) => s + c.fuel, 0),
      toll: costs.reduce((s, c) => s + c.toll, 0),
      parking: costs.reduce((s, c) => s + c.parking, 0),
      total: costs.reduce((s, c) => s + c.fuel + c.toll + c.parking, 0),
      liters: fuels.reduce((s, f) => s + (f.liters ?? 0), 0),
      fuelAmount: fuels.reduce((s, f) => s + (f.amount ?? 0), 0),
    };
  }, [done, mine, rate]);

  const loading = trips == null && !error;
  const personal = kind === 'personal';
  const [gridRef, fill] = useFitRows<HTMLDivElement>(mine.length);
  const open = (t: Trip) => navigate(withMock(tripHref(t)), { state: { back: `/my?kind=${kind}&month=${month}` } });
  const changeKind = (k: VehicleKind) => {
    setKind(k);
    setExportError('');
  };
  const changeMonth = (m: string) => {
    setMonth(m);
    setExportError('');
  };
  const runExport = () => {
    if (exporting) return;
    setExporting(true);
    setExportError('');
    downloadMine('personal', who, range.from, range.to)
      .catch(() => setExportError(MSG.ERR_03))
      .finally(() => setExporting(false));
  };
  const exportButton = (pc: boolean) => (
    <button type="button" className={pc ? 'wm-pbtn wm-pbtn-p' : 'wm-btn wm-btn-sec wm-btn-block'} onClick={runExport} disabled={exporting || loading || done.length === 0} aria-busy={exporting || undefined}>
      <Download size={pc ? 18 : 22} strokeWidth={1.75} aria-hidden="true" />
      {exporting ? W.making : W.getSettlement}
    </button>
  );
  const toastLine = toast && (
    <p className="wm-toast" role="status">
      {toast}
    </p>
  );
  const errorBand = error && (
    <div className="wm-notice danger" role="alert">
      {MSG.ERR_02}{' '}
      <button type="button" className="wm-btn-text" onClick={load}>
        {W.retry}
      </button>
    </div>
  );
  const exportAlert = exportError && (
    <p className="wm-notice danger" role="alert">
      {exportError}
    </p>
  );

  if (wide) {
    return (
      <DriverShell className="wm-page wm-fit" tabs>
        <div className="wm-head">
          <h1>{W.my}</h1>
          {personal && !error && exportButton(true)}
        </div>
        <div className="wm-toolbar">
          <WmSeg pc value={kind} options={KIND_OPTIONS} onChange={changeKind} label={W.kindLabel} />
          <WmMonthNav pc month={month} onChange={changeMonth} />
          <span className="wm-pfield">{periodText(month)}</span>
          <span className="sp" />
          {personal && rate != null && <span className="wm-note">{W.rateNote(rate)}</span>}
        </div>
        {errorBand}
        {exportAlert}
        {!error && (
          <div className="wm-grid-wrap" ref={gridRef}>
            {personal ? <PersonalTable trips={mine} rate={rate} totals={totals} count={done.length} fill={fill} onOpen={open} /> : <CorporateTable trips={mine} totals={totals} count={done.length} fill={fill} onOpen={open} />}
          </div>
        )}
        {toastLine}
      </DriverShell>
    );
  }

  // 날짜 머리 묶음(최근 날짜 먼저)
  const groups: { day: string; head: string; items: Trip[] }[] = [];
  for (const t of mine) {
    const day = kstDayOf(t.startedAt);
    const g = groups.find((x) => x.day === day);
    if (g) g.items.push(t);
    else groups.push({ day, head: dayHeadOf(t.startedAt), items: [t] });
  }
  const stat = personal
    ? [
        [W.trips, W.count(done.length)],
        [W.distance, `${num(totals.distance)}km`],
        [W.settle, rate == null ? '-' : won(totals.total)],
      ]
    : [
        [W.doneTrips, W.count(done.length)],
        [W.distance, `${num(totals.distance)}km`],
        [W.todo, W.count(totals.todo)],
      ];

  return (
    <DriverShell className="wm-page wm-fit" tabs>
      <h1 className="wm-title">{W.my}</h1>
      <WmSeg value={kind} options={KIND_OPTIONS} onChange={changeKind} label={W.kindLabel} />
      <WmMonthNav month={month} onChange={changeMonth} />
      {!error && (
        <div className="wm-panel wm-stat">
          {stat.map(([k, v]) => (
            <div key={k}>
              <p className="wm-fact-k">{k}</p>
              <p className="wm-fact-v">{loading ? '-' : v}</p>
            </div>
          ))}
        </div>
      )}
      {personal && !error && <div style={{ marginTop: 16 }}>{exportButton(false)}</div>}
      {exportAlert}
      {errorBand}
      <div className="wm-scroll" style={{ marginTop: 4 }}>
      {loading ? (
        <p className="wm-day" role="status">
          {W.loading}
        </p>
      ) : (
        !error &&
        (mine.length === 0 ? (
          <div className="wm-panel wm-empty" style={{ marginTop: 20 }}>
            {W.emptyMonth}
          </div>
        ) : (
          groups.map((g) => (
            <section key={g.day} aria-label={g.head}>
              <h2 className="wm-day">{g.head}</h2>
              <div className="wm-panel">
                {g.items.map((t) => (
                  <TripCard key={t.id} t={t} rate={rate} onOpen={() => open(t)} />
                ))}
              </div>
            </section>
          ))
        ))
      )}
      </div>
      {toastLine}
    </DriverShell>
  );
}

function TripCard({ t, rate, onOpen }: { t: Trip; rate: number | null; onOpen: () => void }) {
  const status = tripStatus(t);
  const inUse = status === 'in_use';
  const todo = todoOf(t);
  const kmText = t.distanceKm != null ? `${num(t.distanceKm)}km` : '-';
  const personal = t.kind === 'personal';
  const cost = personal && !inUse && rate != null ? won(tripCost(t, rate).total) : null;
  return (
    <button type="button" className="wm-li" onClick={onOpen}>
      <CarImg model={t.model} />
      <div className="wm-li-main">
        <p className="wm-l1">{personal && !inUse ? `${hmRange(t.startedAt, t.endedAt)} · ${kmText}` : hmRange(t.startedAt, inUse ? null : t.endedAt)}</p>
        <p className="wm-l2">
          <WmCarName model={t.model} plate={t.plateNo} />
        </p>
        <p className="wm-l3">
          <RouteLine t={t} />
        </p>
        {todo && <p className="wm-todo">{todo}</p>}
      </div>
      {inUse ? <span className="wm-li-val muted">{W.inUse}</span> : <span className="wm-li-val">{personal ? (cost ?? '-') : kmText}</span>}
    </button>
  );
}

type Totals = { distance: number; fuelCost: number; toll: number; parking: number; total: number; liters: number; fuelAmount: number };

/** 도착 칸: 같은 날이면 "19:50", 다른 날이면 "12.16 19:50"(요일은 출발 칸에만) */
function arrivalText(t: Trip): string {
  if (!t.endedAt || tripStatus(t) === 'in_use') return '-';
  return kstDayOf(t.startedAt) === kstDayOf(t.endedAt) ? hmOf(t.endedAt) : `${mdDayOf(t.endedAt).slice(0, -3)} ${hmOf(t.endedAt)}`;
}

const msOrNull = (iso: string | null | undefined) => (iso ? ms(iso) : null);
const fuelLiters = (t: Trip) => fuelList(t).reduce((n, f) => n + (f.liters ?? 0), 0);
const CORP_SORT: Record<string, (t: Trip) => WmSortValue> = {
  depart: (t) => ms(t.startedAt),
  arrive: (t) => (tripStatus(t) === 'in_use' ? null : msOrNull(t.endedAt)),
  model: (t) => t.model,
  plate: (t) => t.plateNo,
  odoBefore: (t) => t.startOdo,
  odoAfter: (t) => (tripStatus(t) === 'in_use' ? null : t.endOdo),
  dist: (t) => (tripStatus(t) === 'in_use' ? null : t.distanceKm),
  origin: (t) => (t.origin ?? '').trim(),
  dest: (t) => (t.destination ?? '').trim(),
  usage: (t) => USAGE_LABEL[t.usage ?? 'general'],
  purpose: (t) => purposeOf(t),
  fuel: (t) => fuelLiters(t) || null,
  status: (t) => (tripStatus(t) === 'in_use' ? W.stRun : todoOf(t)),
};
const DATE_KEYS = ['depart', 'arrive'] as const;

function CorporateTable({ trips, totals, count, fill, onOpen }: { trips: Trip[]; totals: Totals; count: number; fill: number; onOpen: (t: Trip) => void }) {
  const { sorted, sort, toggle } = useWmSort(trips, CORP_SORT, { key: 'depart', dir: 'desc' }, DATE_KEYS);
  const th = (k: string, label: string, cls = '', rowSpan?: number) => (
    <WmSortTh k={k} sort={sort} onSort={toggle} className={cls} rowSpan={rowSpan}>
      {label}
    </WmSortTh>
  );
  return (
    <table className="wm-grid">
      <colgroup>
        <col style={{ width: 150 }} />
        <col style={{ width: 90 }} />
        <col style={{ width: 100 }} />
        <col style={{ width: 110 }} />
        <col style={{ width: 100 }} />
        <col style={{ width: 100 }} />
        <col style={{ width: 110 }} />
        <col />
        <col />
        <col style={{ width: 90 }} />
        <col />
        <col style={{ width: 150 }} />
        <col style={{ width: 150 }} />
      </colgroup>
      <thead>
        <tr>
          <th className="grp" colSpan={2}>
            {W.grpTime}
          </th>
          <th className="grp" colSpan={2}>
            {W.colCar}
          </th>
          <th className="grp" colSpan={5}>
            {W.grpTrip}
          </th>
          {th('usage', W.colUsage, 'c', 2)}
          {th('purpose', W.purpose, '', 2)}
          {th('fuel', W.colFuel, 'r', 2)}
          {th('status', W.colStatus, 'c', 2)}
        </tr>
        <tr>
          {th('depart', W.colDepart, 'dt')}
          {th('arrive', W.colArrive, 'dt')}
          {th('model', W.model)}
          {th('plate', W.plate)}
          {th('odoBefore', W.colOdoBefore, 'r')}
          {th('odoAfter', W.colOdoAfter, 'r')}
          {th('dist', W.colDistKm, 'r')}
          {th('origin', W.colOrigin)}
          {th('dest', W.destination)}
        </tr>
      </thead>
      <tbody>
        {sorted.map((t) => {
          const inUse = tripStatus(t) === 'in_use';
          const fuels = fuelList(t);
          const liters = fuels.reduce((s, f) => s + (f.liters ?? 0), 0);
          const amount = fuels.reduce((s, f) => s + (f.amount ?? 0), 0);
          const card = fuels.some((f) => f.card === 'personal') ? ` ${W.cardPersonal}` : '';
          const todo = todoOf(t);
          return (
            <tr key={t.id} className="clickable" tabIndex={0} onClick={() => onOpen(t)} onKeyDown={(e) => e.key === 'Enter' && onOpen(t)}>
              <td className="dt">
                {mdDayOf(t.startedAt)} {hmOf(t.startedAt)}
              </td>
              <td className="dt">{arrivalText(t)}</td>
              <td className="k">
                <span className="wm-vm">{t.model}</span>
              </td>
              <td>
                <span className="wm-vp">{t.plateNo}</span>
              </td>
              <td className="r">{t.startOdo != null ? num(t.startOdo) : ''}</td>
              <td className="r">{!inUse && t.endOdo != null ? num(t.endOdo) : ''}</td>
              <td className="r">{!inUse && t.distanceKm != null ? num(t.distanceKm) : ''}</td>
              <td>{t.origin || '-'}</td>
              <td>{(t.destination ?? '').trim() || (inUse ? '' : '-')}</td>
              <td className="c">{USAGE_LABEL[t.usage ?? 'general']}</td>
              <td>{purposeOf(t)}</td>
              <td className="r">{fuels.length > 0 ? `${litersText(liters)} / ${num(amount)}${card}` : ''}</td>
              <td className="c">
                {inUse ? (
                  <span className="wm-st wm-st-run">
                    <i />
                    {W.stRun}
                  </span>
                ) : (
                  todo && <span className="why-w">{todo}</span>
                )}
              </td>
            </tr>
          );
        })}
        <FillRows count={fill} cols={13} />
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={4}>{W.footDone(count)}</td>
          <td />
          <td />
          <td className="r">{num(totals.distance)}</td>
          <td />
          <td />
          <td />
          <td />
          <td className="r">{totals.liters > 0 ? `${litersText(Math.round(totals.liters * 10) / 10)} / ${num(totals.fuelAmount)}` : ''}</td>
          <td />
        </tr>
      </tfoot>
    </table>
  );
}

function PersonalTable({ trips, rate, totals, count, fill, onOpen }: { trips: Trip[]; rate: number | null; totals: Totals; count: number; fill: number; onOpen: (t: Trip) => void }) {
  const getters = useMemo<Record<string, (t: Trip) => WmSortValue>>(() => {
    const live = (t: Trip, n: number) => (tripStatus(t) === 'in_use' || n === 0 ? null : n);
    const c = (t: Trip) => tripCost(t, rate ?? 0);
    return {
      depart: CORP_SORT.depart,
      arrive: CORP_SORT.arrive,
      model: CORP_SORT.model,
      plate: CORP_SORT.plate,
      origin: CORP_SORT.origin,
      dest: CORP_SORT.dest,
      dist: CORP_SORT.dist,
      fuelCost: (t) => (rate == null ? null : live(t, c(t).fuel)),
      toll: (t) => live(t, c(t).toll),
      parking: (t) => live(t, c(t).parking),
      total: (t) => (rate == null ? null : live(t, c(t).fuel + c(t).toll + c(t).parking)),
    };
  }, [rate]);
  const { sorted, sort, toggle } = useWmSort(trips, getters, { key: 'depart', dir: 'desc' }, DATE_KEYS);
  const th = (k: string, label: string, cls = '') => (
    <WmSortTh k={k} sort={sort} onSort={toggle} className={cls}>
      {label}
    </WmSortTh>
  );
  return (
    <table className="wm-grid">
      <colgroup>
        <col style={{ width: 200 }} />
        <col style={{ width: 120 }} />
        <col style={{ width: 120 }} />
        <col style={{ width: 120 }} />
        <col />
        <col />
        <col style={{ width: 160 }} />
        <col style={{ width: 160 }} />
        <col style={{ width: 160 }} />
        <col style={{ width: 160 }} />
        <col style={{ width: 170 }} />
      </colgroup>
      <thead>
        <tr>
          <th className="grp" colSpan={2}>
            {W.grpTime}
          </th>
          <th className="grp" colSpan={2}>
            {W.colCar}
          </th>
          <th className="grp" colSpan={3}>
            {W.grpTrip}
          </th>
          <th className="grp" colSpan={4}>
            {W.grpCost}
          </th>
        </tr>
        <tr>
          {th('depart', W.colDepart, 'dt')}
          {th('arrive', W.colArrive, 'dt')}
          {th('model', W.model)}
          {th('plate', W.plate)}
          {th('origin', W.colOrigin)}
          {th('dest', W.destination)}
          {th('dist', W.colDistKm, 'r')}
          {th('fuelCost', W.colFuelCost, 'r')}
          {th('toll', W.colToll, 'r')}
          {th('parking', W.colParking, 'r')}
          {th('total', W.colTotal, 'r')}
        </tr>
      </thead>
      <tbody>
        {sorted.map((t) => {
          const inUse = tripStatus(t) === 'in_use';
          const c = tripCost(t, rate ?? 0);
          const money = (n: number) => (inUse || n === 0 ? '' : num(n));
          return (
            <tr key={t.id} className="clickable" tabIndex={0} onClick={() => onOpen(t)} onKeyDown={(e) => e.key === 'Enter' && onOpen(t)}>
              <td className="dt">
                {mdDayOf(t.startedAt)} {hmOf(t.startedAt)}
              </td>
              <td className="dt">{arrivalText(t)}</td>
              <td className="k">
                <span className="wm-vm">{t.model}</span>
              </td>
              <td>
                <span className="wm-vp">{t.plateNo}</span>
              </td>
              <td>{t.origin || '-'}</td>
              <td>{(t.destination ?? '').trim() || (inUse ? '' : '-')}</td>
              <td className="r">{!inUse && t.distanceKm != null ? num(t.distanceKm) : ''}</td>
              <td className="r">{rate == null ? '' : money(c.fuel)}</td>
              <td className="r">{money(c.toll)}</td>
              <td className="r">{money(c.parking)}</td>
              <td className="r">{rate == null ? '' : money(c.fuel + c.toll + c.parking)}</td>
            </tr>
          );
        })}
        <FillRows count={fill} cols={11} />
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={4}>{W.footCount(count)}</td>
          <td />
          <td />
          <td className="r">{num(totals.distance)}</td>
          <td className="r">{rate == null ? '' : num(totals.fuelCost)}</td>
          <td className="r">{num(totals.toll)}</td>
          <td className="r">{num(totals.parking)}</td>
          <td className="r">{rate == null ? '' : num(totals.total)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
