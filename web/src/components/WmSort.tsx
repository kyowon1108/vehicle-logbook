// 사원용 PC 표(내 기록·예약)의 머리 칸 정렬. 관리자 GridTable과 같은 동작: 머리를 누르면 오름↔내림, 날짜 칸은 처음 누르면 내림, 빈 값은 늘 뒤로.
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { MSG } from '../messages';

export type WmSortDir = 'asc' | 'desc';
export interface WmSortState {
  key: string;
  dir: WmSortDir;
}
export type WmSortValue = string | number | null | undefined;

function compare(a: WmSortValue, b: WmSortValue): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'ko');
}
const blank = (v: WmSortValue) => v == null || v === '' || (typeof v === 'number' && Number.isNaN(v));

export function useWmSort<T>(rows: T[], getters: Record<string, (row: T) => WmSortValue>, initial: WmSortState, dateKeys: readonly string[] = []) {
  const [sort, setSort] = useState<WmSortState>(initial);
  const sorted = useMemo(() => {
    const get = getters[sort.key];
    if (!get) return rows;
    return [...rows].sort((x, y) => {
      const a = get(x);
      const b = get(y);
      if (blank(a) || blank(b)) return blank(a) === blank(b) ? 0 : blank(a) ? 1 : -1;
      const c = compare(a, b);
      return sort.dir === 'asc' ? c : -c;
    });
    // getters는 화면마다 고정
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const toggle = (key: string) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: dateKeys.includes(key) ? 'desc' : 'asc' }));
  return { sorted, sort, toggle };
}

/** 정렬 머리 칸: 글자 + 화살표(정렬 중이면 방향, 아니면 위아래) */
export function WmSortTh({
  k,
  sort,
  onSort,
  children,
  className = '',
  rowSpan,
}: {
  k: string;
  sort: WmSortState;
  onSort: (key: string) => void;
  children: ReactNode;
  className?: string;
  rowSpan?: number;
}) {
  const on = sort.key === k;
  const Icon = !on ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={`${className}${on ? ' sorted' : ''}`.trim() || undefined} rowSpan={rowSpan} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="wm-sort" onClick={() => onSort(k)} aria-label={typeof children === 'string' ? MSG.WS_GRID.sortBy(children) : undefined}>
        {children}
        <Icon size={14} strokeWidth={2} aria-hidden="true" className={on ? undefined : 'wm-sort-off'} />
      </button>
    </th>
  );
}
