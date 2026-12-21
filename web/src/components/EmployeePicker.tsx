import { useEffect, useMemo, useRef, useState } from 'react';
import { recentEmployees } from '../api/draft';
import type { Employee } from '../api/types';
import { MSG } from '../messages';

const L = MSG.V2C_LABEL;

/** 부서 경로 한 줄(조직도 회사 › 본부 › 팀). 없으면 부서 이름 */
export function deptPath(e: Employee): string {
  const p = e.departmentPath;
  if (Array.isArray(p)) return p.filter(Boolean).join(' › ') || e.department;
  return p || e.department;
}

/** 부서별로 묶는다. 부서 이름 가나다순, 부서 안은 이름순 */
export function groupByDepartment(list: Employee[]): { department: string; path: string; members: Employee[] }[] {
  const map = new Map<string, { department: string; path: string; members: Employee[] }>();
  for (const e of list) {
    const g = map.get(e.department) ?? { department: e.department, path: deptPath(e), members: [] };
    g.members.push(e);
    map.set(e.department, g);
  }
  return [...map.values()]
    .sort((a, b) => a.path.localeCompare(b.path, 'ko'))
    .map((g) => ({ ...g, members: g.members.sort((a, b) => a.name.localeCompare(b.name, 'ko')) }));
}

/**
 * 사용자 고르기: 검색칸 + 최근 사용(최대 3명) + 부서별 결과(erp-api.md 2장, GET /api/employees).
 * showAll=true(D5 로그인 화면)면 처음부터 전체 직원 목록을 부서별로 다 보여 주고, 검색칸은 목록을 거르기만 한다.
 */
export function EmployeePicker({
  employees,
  onPick,
  id = 'emp-q',
  autoFocus = false,
  showAll = false,
  stickySearch = false,
  hideRecent = false,
}: {
  employees: Employee[] | null;
  onPick: (e: Employee) => void;
  id?: string;
  autoFocus?: boolean;
  /** 처음부터 전체 직원 목록을 다 보여 주는 모드(D5) */
  showAll?: boolean;
  /** 검색칸을 화면 위에 붙박이로 둘지(D5) */
  stickySearch?: boolean;
  /** 최근 들어간 사람 줄을 숨길지(관리자로 들어가기) */
  hideRecent?: boolean;
}) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const recent = useMemo(() => {
    const saved = recentEmployees();
    if (!employees || employees.length === 0) return saved;
    const byId = new Map(employees.map((e) => [e.id, e]));
    return saved.map((e) => byId.get(e.id) ?? e).slice(0, 3);
  }, [employees]);

  const key = query.trim();
  const needle = key.toLowerCase();
  const groups = useMemo(() => {
    if (!showAll && !key) return [];
    const base = employees ?? [];
    const list = !key
      ? base
      : base.filter(
          (e) =>
            e.name.toLowerCase().includes(needle) ||
            e.department.toLowerCase().includes(needle) ||
            deptPath(e).toLowerCase().includes(needle),
        );
    return groupByDepartment(list);
  }, [employees, key, needle, showAll]);

  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const recentBlock = !hideRecent && !key && recent.length > 0 && (
    <div className="emp-recent">
      <span className="emp-recent-label">{showAll ? L.loginRecent : L.recentUsed}</span>
      <div className="emp-chips">
        {recent.map((e) => (
          <button key={e.id} type="button" className="emp-chip" onClick={() => onPick(e)}>
            <span className="emp-chip-name">{e.name}</span>
            <span className="emp-chip-dept">{e.department}</span>
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className={`emp-picker${showAll ? ' emp-picker-all' : ''}${stickySearch ? ' emp-picker-sticky' : ''}`}>
      <div className={stickySearch ? 'emp-search-sticky' : undefined}>
        <div className="field">
          <label htmlFor={id}>{L.searchNameOrTeam}</label>
          <input
            ref={input}
            id={id}
            className="input"
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
            placeholder={L.searchPlaceholder}
            autoComplete="off"
          />
        </div>
      </div>

      {showAll ? (
        <>
          {recentBlock}
          {employees == null ? (
            <p className="field-hint row">
              <span className="spinner" aria-hidden="true" />
              {L.loading}
            </p>
          ) : groups.length === 0 ? (
            <p className="empty">{MSG.EMP_04}</p>
          ) : (
            <div className="emp-groups" aria-live="polite">
              {groups.map((g) => (
                <section key={g.department} className="dept-group" aria-label={g.path}>
                  <h3 className={stickySearch ? 'dept-head-sticky' : undefined}>{g.path}</h3>
                  <ul className="choice-list drv-grid">
                    {g.members.map((e) => (
                      <li key={e.id}>
                        <button type="button" className="choice" onClick={() => onPick(e)}>
                          <span className="choice-title">{e.name}</span>
                          <span className="choice-sub">{e.department}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      ) : !key ? (
        recentBlock || <p className="field-hint">{L.searchHint}</p>
      ) : employees == null ? (
        <p className="field-hint row">
          <span className="spinner" aria-hidden="true" />
          {L.loading}
        </p>
      ) : groups.length === 0 ? (
        <p className="empty">{MSG.EMP_04}</p>
      ) : (
        <div className="emp-groups" aria-live="polite">
          {groups.map((g) => (
            <section key={g.department} className="dept-group" aria-label={g.path}>
              <h3>{g.path}</h3>
              <ul className="choice-list drv-grid">
                {g.members.map((e) => (
                  <li key={e.id}>
                    <button type="button" className="choice" onClick={() => onPick(e)}>
                      <span className="choice-title">{e.name}</span>
                      <span className="choice-sub">{e.department}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
