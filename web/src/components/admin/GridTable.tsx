/*
 * 쓰는 법: 관리자 화면의 표는 모두 이 부품으로 그린다(회사 엑셀 양식처럼 모든 칸에 선, 줄 높이 36px 고정).
 * columns에 칸을 적는다. kind로 정렬을 정한다(num=오른쪽, date·status=가운데, 나머지=왼쪽; vehicle은 차종 폭 고정).
 * group을 같은 값으로 이어 적으면 위에 묶은 머리 줄이 생기고, group이 없는 칸은 두 줄을 차지한다.
 * sortValue를 주면 머리 칸을 눌러 정렬한다(화살표). total을 하나라도 주면 맨 아래 합계 줄이 생기고,
 * 합계 글자(footLabel)는 total이 없는 앞쪽 칸들을 합쳐 쓴다. selection을 주면 첫 칸에 체크가 붙는다.
 * onRowClick은 줄을 누를 때(버튼·입력·링크를 누른 경우는 빼고), insertBefore·insertAfter는 줄 앞뒤에 끼움 줄을 넣는다.
 * childRows는 펼친 줄 아래에 같은 칸 모양의 하위 줄을 그린다(정렬은 위 줄 기준, 하위 줄 class gt-child).
 * stickyFirst는 가로로 밀 때 체크와 첫 칸을 고정한다(첫 칸이 묶음 머리에 들면 그 묶음 칸을 모두 고정해 머리·몸·합계가 늘 맞는다). 밀다 멈추면 고정 칸 바로 뒤가 칸 경계에 맞춰 서서, 고정 칸 밑으로 반쯤 들어간 글자 조각이 남지 않는다. minRows를 주면 모자란 줄을 빈 줄로 채운다(엑셀 미리 보기).
 * 칸 안 버튼은 className="btn btn-secondary gt-btn"(24px)을 쓴다. 날짜는 fmtGridDate·fmtGridDateTime으로 적는다.
 * 차량은 엑셀처럼 "차종 | 차량번호" 두 칸: columns에 ...vehicleColumns((row) => ({ model, plateNo }))를 펼쳐 넣는다(둘 다 정렬).
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type MouseEvent } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { kstPartsOf } from '../../format';
import { MSG } from '../../messages';
import './GridTable.css';

const G = MSG.WS_GRID;

export type GridKind = 'text' | 'num' | 'date' | 'status' | 'vehicle' | 'action';
export type SortDir = 'asc' | 'desc';
export interface GridSort {
  key: string;
  dir: SortDir;
}

export interface GridColumn<T> {
  key: string;
  header: ReactNode;
  /** 정렬 버튼의 읽는 이름(header가 글자가 아닐 때) */
  label?: string;
  /** 이어지는 칸끼리 같은 값이면 위 머리 줄에서 묶는다 */
  group?: string;
  kind?: GridKind;
  width?: number | string;
  render: (row: T, index: number) => ReactNode;
  /** 있으면 머리 칸을 눌러 정렬한다. null은 늘 뒤로 */
  sortValue?: (row: T) => string | number | null | undefined;
  /** 합계 칸. 함수면 지금 보이는 줄을 받는다 */
  total?: ReactNode | ((rows: T[]) => ReactNode);
  className?: string;
}

export interface GridSelection {
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}

export interface GridTableProps<T> {
  rows: T[];
  columns: GridColumn<T>[];
  rowKey: (row: T) => string;
  selection?: GridSelection;
  /** false면 그 줄 체크를 막는다 */
  isSelectable?: (row: T) => boolean;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string | undefined;
  insertBefore?: (row: T, index: number) => ReactNode;
  insertAfter?: (row: T, index: number) => ReactNode;
  /** 펼친 줄 아래에 같은 칸으로 그릴 하위 줄(엑셀 그룹 펼치기). 정렬은 위 줄만 하고 하위 줄은 위 줄을 따라간다 */
  childRows?: (row: T) => T[] | null | undefined;
  /** 처음 정렬. 주지 않으면 받은 순서 */
  defaultSort?: GridSort;
  /** 바깥에서 정렬을 쥘 때 */
  sort?: GridSort | null;
  onSortChange?: (next: GridSort) => void;
  /** 합계 줄 첫 글자. 기본 "합계 n건" */
  footLabel?: ReactNode;
  stickyFirst?: boolean;
  minRows?: number;
  /** 줄이 없을 때 표 안에 한 줄로 */
  empty?: ReactNode;
  ariaLabel?: string;
  className?: string;
}

const KIND_CLASS: Record<GridKind, string> = {
  text: '',
  num: 'gt-r',
  date: 'gt-c gt-num',
  status: 'gt-c',
  vehicle: 'gt-veh',
  action: 'gt-c gt-act',
};

function compare(a: string | number | null | undefined, b: string | number | null | undefined): number {
  const an = a == null || a === '';
  const bn = b == null || b === '';
  if (an && bn) return 0;
  if (an) return 1;
  if (bn) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'ko');
}

function isInteractive(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el?.closest('button, a, input, select, textarea, label'));
}

export function GridTable<T>(props: GridTableProps<T>) {
  const {
    rows,
    columns,
    rowKey,
    selection,
    isSelectable,
    onRowClick,
    rowClassName,
    insertBefore,
    insertAfter,
    childRows,
    defaultSort,
    footLabel,
    stickyFirst,
    minRows,
    empty,
    ariaLabel,
    className,
  } = props;

  const [innerSort, setInnerSort] = useState<GridSort | null>(defaultSort ?? null);
  const sort = props.sort !== undefined ? props.sort : innerSort;

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const get = col.sortValue;
    const out = [...rows];
    out.sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      const blankA = va == null || va === '';
      const blankB = vb == null || vb === '';
      if (blankA || blankB) return compare(va, vb);
      const c = compare(va, vb);
      return sort.dir === 'asc' ? c : -c;
    });
    return out;
  }, [rows, columns, sort]);

  const toggleSort = (col: GridColumn<T>) => {
    if (!col.sortValue) return;
    const next: GridSort =
      sort && sort.key === col.key ? { key: col.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: col.key, dir: col.kind === 'date' ? 'desc' : 'asc' };
    if (props.onSortChange) props.onSortChange(next);
    if (props.sort === undefined) setInnerSort(next);
  };

  const hasGroups = columns.some((c) => c.group);
  const hasTotal = columns.some((c) => c.total !== undefined);
  const colCount = columns.length + (selection ? 1 : 0);

  // 고정 칸: 첫 칸이 묶음 머리에 들면 그 묶음 전체를 고정한다(머리와 몸이 어긋나지 않게)
  const stickN = useMemo(() => {
    if (!stickyFirst || columns.length === 0) return 0;
    const g = columns[0].group;
    if (!g) return 1;
    let n = 0;
    while (n < columns.length && columns[n].group === g) n += 1;
    return n;
  }, [stickyFirst, columns]);
  const tableRef = useRef<HTMLTableElement>(null);
  const [lefts, setLefts] = useState<number[]>([]);
  // 고정 칸의 left는 실제 칸 폭으로 잰다(체크 칸 포함)
  useLayoutEffect(() => {
    if (!stickN) return;
    const table = tableRef.current;
    if (!table) return;
    const measure = () => {
      const tr = table.querySelector<HTMLTableRowElement>('tbody tr[data-row]');
      const cells = tr ? (Array.from(tr.children) as HTMLElement[]) : [];
      const skip = selection ? 1 : 0;
      let x = selection ? cells[0]?.getBoundingClientRect().width ?? 40 : 0;
      const out: number[] = [];
      for (let i = 0; i < stickN; i += 1) {
        out.push(x);
        x += cells[skip + i]?.getBoundingClientRect().width ?? 0;
      }
      // 맨 끝 값은 고정 칸 전체 폭: 가로로 밀 때 칸 경계에서 멈추게(scroll-padding) 쓴다
      out.push(x);
      setLefts((prev) => (prev.length === out.length && prev.every((v, i) => Math.abs(v - out[i]) < 0.5) ? prev : out));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(table);
    return () => ro.disconnect();
  });
  const isStick = (ci: number) => ci >= 0 && ci < stickN;
  const stickCls = (ci: number) => (isStick(ci) ? `gt-stick${ci === stickN - 1 ? ' gt-stick-end' : ''}` : '');
  const stickStyle = (ci: number, base?: CSSProperties): CSSProperties | undefined =>
    isStick(ci) ? { ...base, left: lefts[ci] ?? (selection ? 40 : 0) } : base;
  const chkCls = stickN ? ' gt-stick gt-stick0' : '';

  // 묶은 머리 줄
  const groupRuns = useMemo(() => {
    const runs: { group?: string; cols: GridColumn<T>[] }[] = [];
    for (const c of columns) {
      const last = runs[runs.length - 1];
      if (c.group && last && last.group === c.group) last.cols.push(c);
      else runs.push({ group: c.group, cols: [c] });
    }
    return runs;
  }, [columns]);

  const selectableRows = selection ? sorted.filter((r) => (isSelectable ? isSelectable(r) : true)) : [];
  const selectedVisible = selection ? selectableRows.filter((r) => selection.selected.has(rowKey(r))).length : 0;
  const allChecked = selectableRows.length > 0 && selectedVisible === selectableRows.length;
  const someChecked = selectedVisible > 0 && !allChecked;
  const headBoxRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (headBoxRef.current) headBoxRef.current.indeterminate = someChecked;
  }, [someChecked]);

  const toggleAll = () => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (allChecked) selectableRows.forEach((r) => next.delete(rowKey(r)));
    else selectableRows.forEach((r) => next.add(rowKey(r)));
    selection.onChange(next);
  };
  const toggleOne = (key: string) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    selection.onChange(next);
  };

  const headCell = (c: GridColumn<T>, rowSpan?: number) => {
    const ci = columns.indexOf(c);
    const isSorted = sort?.key === c.key;
    const label = c.label ?? (typeof c.header === 'string' ? c.header : c.key);
    const cls = [KIND_CLASS[c.kind ?? 'text'], isSorted ? 'is-sorted' : '', stickCls(ci), ci === columns.length - 1 ? 'gt-lastcol' : '', c.className ?? '']
      .filter(Boolean)
      .join(' ');
    return (
      <th
        key={c.key}
        rowSpan={rowSpan}
        className={cls || undefined}
        style={stickStyle(ci, c.width != null ? { width: c.width } : undefined)}
        aria-sort={isSorted ? (sort?.dir === 'asc' ? 'ascending' : 'descending') : undefined}
        scope="col"
      >
        {c.sortValue ? (
          <button type="button" className="gt-sort" onClick={() => toggleSort(c)} aria-label={G.sortBy(label)}>
            {c.header}
            <span className="gt-sort-ic" aria-hidden="true">
              {isSorted ? (
                sort?.dir === 'asc' ? (
                  <ArrowUp size={14} strokeWidth={2} />
                ) : (
                  <ArrowDown size={14} strokeWidth={2} />
                )
              ) : (
                <ArrowUpDown size={14} strokeWidth={1.75} />
              )}
            </span>
          </button>
        ) : (
          c.header
        )}
      </th>
    );
  };

  const checkHead = selection ? (
    <th className={`gt-c gt-chk${chkCls}`} rowSpan={hasGroups ? 2 : undefined} scope="col">
      <input
        ref={headBoxRef}
        type="checkbox"
        aria-label={G.selectAll}
        checked={allChecked}
        disabled={selectableRows.length === 0}
        onChange={toggleAll}
      />
    </th>
  ) : null;

  const insertRow = (content: ReactNode, key: string) => (
    <tr key={key} className="gt-insert">
      {selection && <td className={`gt-chk${chkCls}`} />}
      <td colSpan={columns.length} className="gt-gap">
        {content}
      </td>
    </tr>
  );

  // 합계 줄: total이 없는 앞쪽 칸을 합쳐 글자를 쓴다
  let footRow: ReactNode = null;
  if (hasTotal) {
    let lead = 0;
    while (lead < columns.length && columns[lead].total === undefined) lead += 1;
    const span = Math.max(1, lead);
    const cells: ReactNode[] = [];
    // 합계 글자 칸: 고정 칸 범위 안은 칸마다 따로(머리·몸과 같은 폭으로 고정), 나머지는 고정하지 않고 한 칸으로 합친다
    const stuck = Math.min(stickN, span);
    for (let i = 0; i < stuck; i += 1) {
      cells.push(
        <td key={`__label${i}`} className={stickCls(i) || undefined} style={stickStyle(i)}>
          {i === 0 ? footLabel ?? G.total(sorted.length) : null}
        </td>,
      );
    }
    if (span > stuck) {
      cells.push(
        <td key="__label" colSpan={span - stuck}>
          {stuck === 0 ? footLabel ?? G.total(sorted.length) : null}
        </td>,
      );
    }
    for (let i = span; i < columns.length; i += 1) {
      const c = columns[i];
      const v = typeof c.total === 'function' ? (c.total as (r: T[]) => ReactNode)(sorted) : c.total;
      cells.push(
        <td key={c.key} className={KIND_CLASS[c.kind ?? 'text'] || undefined}>
          {v}
        </td>,
      );
    }
    footRow = (
      <tfoot>
        <tr>
          {selection && <td className={`gt-chk${chkCls}`} />}
          {cells}
        </tr>
      </tfoot>
    );
  }

  const padCount = minRows ? Math.max(0, minRows - sorted.length) : 0;

  return (
    <div
      className={`gt-wrap${stickyFirst ? ' gt-scroll' : ''}${className ? ` ${className}` : ''}`}
      style={stickN && lefts[stickN] ? { scrollPaddingLeft: lefts[stickN] } : undefined}
    >
      <table ref={tableRef} className={`gt${selection ? ' has-chk' : ''}`} aria-label={ariaLabel}>
        <colgroup>
          {selection && <col style={{ width: 40 }} />}
          {columns.map((c) => (
            <col key={c.key} style={c.width != null ? { width: c.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          {hasGroups ? (
            <>
              <tr>
                {checkHead}
                {groupRuns.map((run) =>
                  run.group ? (
                    <th
                      key={`g-${run.group}-${run.cols[0].key}`}
                      colSpan={run.cols.length}
                      className={`gt-grp${isStick(columns.indexOf(run.cols[0])) ? ' gt-stick gt-stick-end' : ''}${run.cols[run.cols.length - 1] === columns[columns.length - 1] ? ' gt-lastcol' : ''}`}
                      style={stickStyle(columns.indexOf(run.cols[0]))}
                      scope="colgroup"
                    >
                      {run.group}
                    </th>
                  ) : (
                    headCell(run.cols[0], 2)
                  ),
                )}
              </tr>
              <tr>{columns.filter((c) => c.group).map((c) => headCell(c))}</tr>
            </>
          ) : (
            <tr>
              {checkHead}
              {columns.map((c) => headCell(c))}
            </tr>
          )}
        </thead>
        <tbody>
          {sorted.length === 0 && empty && padCount === 0 ? (
            <tr className="gt-empty">
              <td colSpan={colCount}>{empty}</td>
            </tr>
          ) : null}
          {sorted.map((row, i) => {
            const key = rowKey(row);
            const checked = selection?.selected.has(key) ?? false;
            const canSelect = selection ? (isSelectable ? isSelectable(row) : true) : false;
            const before = insertBefore?.(row, i);
            const after = insertAfter?.(row, i);
            const extra = rowClassName?.(row);
            return (
              <Fragment key={key}>
                {before ? insertRow(before, `${key}__before`) : null}
                <tr
                  data-row=""
                  className={[checked ? 'is-sel' : '', onRowClick ? 'is-click' : '', extra ?? ''].filter(Boolean).join(' ') || undefined}
                  onClick={
                    onRowClick
                      ? (e: MouseEvent<HTMLTableRowElement>) => {
                          if (isInteractive(e.target)) return;
                          onRowClick(row);
                        }
                      : undefined
                  }
                >
                  {selection && (
                    <td className={`gt-c gt-chk${chkCls}`}>
                      {canSelect && (
                        <input type="checkbox" aria-label={G.selectRow} checked={checked} onChange={() => toggleOne(key)} />
                      )}
                    </td>
                  )}
                  {columns.map((c, ci) => {
                    const cls = [KIND_CLASS[c.kind ?? 'text'], stickCls(ci), c.className ?? ''].filter(Boolean).join(' ');
                    return (
                      <td key={c.key} className={cls || undefined} style={stickStyle(ci)}>
                        {c.render(row, i)}
                      </td>
                    );
                  })}
                </tr>
                {(childRows?.(row) ?? []).map((ch, ci2) => (
                  <tr key={`${key}__child${ci2}`} className="gt-child">
                    {selection && <td className={`gt-chk${chkCls}`} />}
                    {columns.map((c, ci) => {
                      const cls = [KIND_CLASS[c.kind ?? 'text'], stickCls(ci), c.className ?? ''].filter(Boolean).join(' ');
                      return (
                        <td key={c.key} className={cls || undefined} style={stickStyle(ci)}>
                          {c.render(ch, i)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {after ? insertRow(after, `${key}__after`) : null}
              </Fragment>
            );
          })}
          {Array.from({ length: padCount }, (_, i) => (
            <tr key={`__pad${i}`} className="gt-pad" aria-hidden="true">
              {Array.from({ length: colCount }, (_, j) => (
                <td key={j} />
              ))}
            </tr>
          ))}
        </tbody>
        {footRow}
      </table>
    </div>
  );
}

/**
 * 차량 두 칸 도우미: "차종 | 차량번호". 모든 관리자 표가 같은 모양으로 쓴다.
 *   columns = [...vehicleColumns((t) => ({ model: t.model, plateNo: t.plateNo })), ...]
 * key는 'model'·'plate'(같은 표에 두 번 쓰면 keyPrefix로 구분), 정렬은 둘 다 켜져 있다(sortable: false로 끔).
 */
export function vehicleColumns<T>(
  get: (row: T) => { model: string; plateNo: string },
  opts: { keyPrefix?: string; group?: string; sortable?: boolean } = {},
): GridColumn<T>[] {
  const k = opts.keyPrefix ?? '';
  const sortable = opts.sortable ?? true;
  return [
    {
      key: `${k}model`,
      header: G.colModel,
      group: opts.group,
      kind: 'text',
      className: 'gt-model',
      sortValue: sortable ? (r) => get(r).model : undefined,
      render: (r) => get(r).model,
    },
    {
      key: `${k}plate`,
      header: G.colPlate,
      group: opts.group,
      kind: 'text',
      className: 'gt-plate',
      sortValue: sortable ? (r) => get(r).plateNo : undefined,
      render: (r) => get(r).plateNo,
    },
  ];
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** 표 날짜 "12.02(수)". 해가 다르면 "25.12.02(화)" */
export function fmtGridDate(isoOrYmd: string | null | undefined): string {
  const k = kstPartsOf(isoOrYmd);
  if (!k) return '';
  const curYear = kstPartsOf(Date.now())?.y ?? k.y;
  const prefix = k.y !== curYear ? `${String(k.y).slice(-2)}.` : '';
  return `${prefix}${p2(k.m)}.${p2(k.d)}(${k.dow})`;
}

/** 표 일시 "12.02(수) 09:10" */
export function fmtGridDateTime(iso: string | null | undefined): string {
  const k = kstPartsOf(iso);
  if (!k) return '';
  return `${fmtGridDate(iso)} ${k.hhmm}`;
}

/** 표 기간 "12.21(월) 08:00 ~ 09:40", 여러 날이면 "12.20(일) 08:00 ~ 12.22(화) 18:00" */
export function fmtGridPeriod(startIso: string | null | undefined, endIso: string | null | undefined): string {
  const s = kstPartsOf(startIso);
  if (!s) return '';
  const e = kstPartsOf(endIso);
  if (!e) return `${fmtGridDateTime(startIso)} ~`;
  if (s.ymd === e.ymd) return `${fmtGridDateTime(startIso)} ~ ${e.hhmm}`;
  return `${fmtGridDateTime(startIso)} ~ ${fmtGridDateTime(endIso)}`;
}

/** 표 숫자 "40,064". 빈 값은 빈 칸 */
export function fmtGridNum(n: number | null | undefined, digits = 0): string {
  if (n == null || Number.isNaN(n)) return '';
  return n.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
