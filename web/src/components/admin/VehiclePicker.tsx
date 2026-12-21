/*
 * 쓰는 법: 관리자 화면의 차량 고르기는 모두 이 부품 하나로 한다(브라우저 기본 select를 쓰지 않는다).
 *   <VehiclePicker vehicles={list} value={vehicleId} onChange={setVehicleId} />
 * vehicles는 { id, model, plateNo } 목록. value가 ''이면 "차량 전체"(allowAll=false면 맨 위 "차량 전체" 줄이 없다).
 * 닫힌 버튼은 차종 | 차량번호 두 칸으로 줄을 맞춰 보이고, 펼치면 맨 위 검색 칸(차종·번호 일부) + 차종 | 차량번호 두 칸 목록.
 * 키보드: 버튼에서 Enter·Space·↓로 열고, 목록에서 ↑↓로 옮기고 Enter로 고르고 Esc로 닫는다(포커스는 버튼으로 돌아온다).
 * 폭은 width(기본 220, '100%'도 된다), 목록은 버튼보다 좁아지지 않는다. 같은 모양으로 EmployeePicker(팀 | 이름)도 있다. 고른 줄은 바탕색과 체크로 표시한다.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { MSG } from '../../messages';
import './VehiclePicker.css';

const P = MSG.WS_PICK;

export interface PickerVehicle {
  id: string;
  model: string;
  plateNo: string;
}

/** 두 칸 고르기 줄: a(왼쪽, 굵게) | b(오른쪽). find는 검색에 쓰는 글자 */
interface PickRow {
  id: string;
  a: string;
  b: string;
  find: string;
}

export function VehiclePicker({
  vehicles,
  value,
  onChange,
  allowAll = true,
  allLabel = P.all,
  ariaLabel = P.pick,
  width = 220,
  disabled,
  invalid,
  id,
}: {
  vehicles: PickerVehicle[];
  value: string;
  onChange: (id: string) => void;
  allowAll?: boolean;
  allLabel?: string;
  ariaLabel?: string;
  width?: number | string;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
}) {
  const rows = useMemo(
    () => vehicles.map((v) => ({ id: v.id, a: v.model, b: v.plateNo, find: `${v.model}${v.plateNo}` })),
    [vehicles],
  );
  return (
    <TwoColPicker
      rows={rows}
      value={value}
      onChange={onChange}
      allowAll={allowAll}
      allLabel={allLabel}
      ariaLabel={ariaLabel}
      placeholder={allowAll ? allLabel : ariaLabel}
      searchLabel={P.search}
      noneLabel={P.none}
      width={width}
      disabled={disabled}
      invalid={invalid}
      id={id}
    />
  );
}

export interface PickerEmployee {
  id: string;
  name: string;
  department: string;
}

/**
 * 직원 고르기: 팀 | 이름 두 칸, 맨 위 검색(이름·팀 일부). 130여 명이라 브라우저 select 대신 쓴다.
 * value가 ''이면 placeholder("예약자 고르기")를 보인다. 키보드는 VehiclePicker와 같다.
 */
export function EmployeePicker({
  employees,
  value,
  onChange,
  ariaLabel = P.pickEmployee,
  width = '100%',
  disabled,
  invalid,
  id,
}: {
  employees: PickerEmployee[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
  width?: number | string;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
}) {
  const rows = useMemo(
    () =>
      [...employees]
        .sort((x, y) => x.department.localeCompare(y.department, 'ko') || x.name.localeCompare(y.name, 'ko'))
        .map((e) => ({ id: e.id, a: e.department, b: e.name, find: `${e.name}${e.department}` })),
    [employees],
  );
  return (
    <TwoColPicker
      rows={rows}
      value={value}
      onChange={onChange}
      allowAll={false}
      allLabel=""
      ariaLabel={ariaLabel}
      placeholder={P.pickEmployee}
      searchLabel={P.searchEmployee}
      noneLabel={P.noneEmployee}
      width={width}
      disabled={disabled}
      invalid={invalid}
      id={id}
      colA={132}
      swap
    />
  );
}

function TwoColPicker({
  rows,
  value,
  onChange,
  allowAll,
  allLabel,
  ariaLabel,
  placeholder,
  searchLabel,
  noneLabel,
  width,
  disabled,
  invalid,
  id,
  colA,
  swap,
}: {
  rows: PickRow[];
  value: string;
  onChange: (id: string) => void;
  allowAll: boolean;
  allLabel: string;
  ariaLabel: string;
  placeholder: string;
  searchLabel: string;
  noneLabel: string;
  width: number | string;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  /** 왼쪽 칸 폭(기본 88) */
  colA?: number;
  /** 굵은 글자를 오른쪽 칸(b)에 */
  swap?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; maxH: number } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const cur = rows.find((v) => v.id === value) ?? null;
  // 왼쪽 칸은 목록에서 가장 긴 이름에 맞춰 넓힌다(모든 줄이 같은 폭이라 번호가 한 줄로 선다).
  const longestA = rows.reduce((n, v) => Math.max(n, [...v.a].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 15 : 9), 0)), 0);
  const gridCols = { gridTemplateColumns: `${Math.max(colA ?? 88, longestA + 4)}px minmax(max-content, 1fr)` };

  // 목록 줄: 맨 위 "차량 전체"(id '') + 검색에 맞는 줄
  const items = useMemo(() => {
    const q = query.trim().replace(/\s+/g, '').toLowerCase();
    const hit = q ? rows.filter((v) => v.find.replace(/\s+/g, '').toLowerCase().includes(q)) : rows;
    const all: PickRow[] = allowAll && !q ? [{ id: '', a: allLabel, b: '', find: '' }] : [];
    return [...all, ...hit];
  }, [rows, query, allowAll, allLabel]);

  // 목록은 화면 기준으로 띄운다(창·표 안에서 잘리지 않게). 아래 자리가 모자라면 위로 연다
  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const want = 420;
    if (below >= Math.min(want, 240) || below >= above) setPos({ top: r.bottom + 4, left: r.left, maxH: Math.max(160, Math.min(want, below)) });
    else setPos({ bottom: window.innerHeight - r.top + 4, left: r.left, maxH: Math.max(160, Math.min(want, above)) });
  };

  const openList = () => {
    if (disabled) return;
    place();
    setQuery('');
    const idx = Math.max(0, (allowAll ? [{ id: '' }, ...rows] : rows).findIndex((v) => v.id === value));
    setActive(idx);
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  };
  const pick = (v: PickRow) => {
    onChange(v.id);
    close();
  };

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close(false);
    };
    const onMove = () => place();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open]);

  useEffect(() => setActive(0), [query]);

  // 고른 줄이 보이게
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.children[active] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const onListKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (items[active]) pick(items[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const optId = (i: number) => `${listId}-o${i}`;

  return (
    <span className="vp" ref={wrapRef} style={{ width }}>
      <button
        ref={btnRef}
        id={id}
        type="button"
        className={`ws-field vp-btn${invalid ? ' is-invalid' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={cur ? `${ariaLabel}: ${cur.a} ${cur.b}` : `${ariaLabel}: ${placeholder}`}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            openList();
          }
        }}
      >
        {cur ? (
          <span className="vp-row" style={gridCols}>
            <span className={swap ? 'vp-p' : 'vp-m'}>{cur.a}</span>
            <span className={swap ? 'vp-m' : 'vp-p'}>{cur.b}</span>
          </span>
        ) : (
          <span className={`vp-all${allowAll ? '' : ' vp-ph'}`}>{placeholder}</span>
        )}
        <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <div
          className="vp-pop"
          style={{ minWidth: Math.max(btnRef.current?.offsetWidth ?? 0, 240), top: pos?.top, bottom: pos?.bottom, left: pos?.left, maxHeight: pos?.maxH }}
        >
          <label className="vp-search">
            <Search size={16} strokeWidth={1.75} aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={items[active] ? optId(active) : undefined}
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onListKey}
            />
          </label>
          <ul className="vp-list" role="listbox" id={listId} ref={listRef} aria-label={ariaLabel}>
            {items.length === 0 && <li className="vp-none">{noneLabel}</li>}
            {items.map((v, i) => {
              const sel = v.id === value;
              return (
                <li
                  key={v.id || '__all'}
                  id={optId(i)}
                  role="option"
                  aria-selected={sel}
                  className={`vp-opt${i === active ? ' is-active' : ''}${sel ? ' is-sel' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(v)}
                >
                  {v.id === '' ? (
                    <span className="vp-all">{v.a}</span>
                  ) : (
                    <span className="vp-row" style={gridCols}>
                      <span className={swap ? 'vp-p' : 'vp-m'}>{v.a}</span>
                      <span className={swap ? 'vp-m' : 'vp-p'}>{v.b}</span>
                    </span>
                  )}
                  {sel && <Check size={16} strokeWidth={2} className="vp-check" aria-hidden="true" />}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </span>
  );
}
