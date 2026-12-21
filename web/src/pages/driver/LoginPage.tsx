// D5 사내 로그인(/login, mockups/work-site-m m0-login). 직원·관리자를 나눠 들어간다. 비밀번호 없이 이름을 누르면 들어간다.
import { ChevronRight, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { adminCandidates, rememberAdmin, searchEmployees } from '../../api/client';
import { clearDraft, loadDraft, rememberEmployee } from '../../api/draft';
import type { Employee } from '../../api/types';
import { useMedia } from '../../components/useMedia';
import { MSG } from '../../messages';
import { DmBand, DmLoading, DmSeg } from './dm';
import { LoginDesk } from './LoginDesk';
import { withMock } from './shared';
import './dm.css';

const M = MSG.DM;

export function LoginPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const asAdmin = params.get('as') === 'admin';
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const desk = useMedia('(min-width: 1024px)');

  const load = useCallback(() => {
    setError('');
    setEmployees(null);
    searchEmployees('')
      .then(setEmployees)
      .catch(() => setError(MSG.ERR_02));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const setMode = (mode: 'driver' | 'admin') => {
    const next = new URLSearchParams(params);
    if (mode === 'admin') next.set('as', 'admin');
    else next.delete('as');
    setParams(next, { replace: true });
  };

  const groups = useMemo(() => {
    const base = asAdmin && employees ? adminCandidates(employees) : (employees ?? []);
    const word = q.trim();
    const list = word ? base.filter((e) => e.name.includes(word) || e.department.includes(word)) : base;
    const map = new Map<string, Employee[]>();
    for (const e of list) {
      const k = e.department || '-';
      map.set(k, [...(map.get(k) ?? []), e]);
    }
    return [...map.entries()];
  }, [employees, asAdmin, q]);

  const pick = (emp: Employee) => {
    if (asAdmin) {
      rememberAdmin(emp);
      navigate(withMock('/admin'), { replace: true });
      return;
    }
    const draft = loadDraft();
    if (draft.employee && draft.employee.id !== emp.id) clearDraft();
    rememberEmployee(emp);
    navigate(withMock('/'), { replace: true });
  };

  if (desk) {
    return (
      <LoginDesk
        asAdmin={asAdmin}
        groups={groups}
        loading={!employees && !error}
        error={error}
        q={q}
        onQ={setQ}
        onMode={(admin) => setMode(admin ? 'admin' : 'driver')}
        onPick={pick}
        onRetry={load}
      />
    );
  }

  return (
    <div className="drv-shell">
      <main className="mobile drv dm">
        <h1 className="dm-app-name">{M.appTitle}</h1>
        <DmSeg
          label={M.appTitle}
          value={asAdmin ? 'admin' : 'driver'}
          options={[
            { value: 'driver', label: M.driver },
            { value: 'admin', label: M.admin },
          ]}
          onChange={setMode}
        />
        <label className="dm-input-wrap dm-login-search">
          <Search className="dm-ic" size={22} strokeWidth={1.75} aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={M.namePh} aria-label={M.namePh} autoComplete="off" />
        </label>

        {error ? (
          <DmBand tone="danger" text={error} onRetry={load} />
        ) : !employees ? (
          <DmLoading />
        ) : groups.length === 0 ? (
          <p className="dm-empty">{M.noMatch}</p>
        ) : (
          groups.map(([dept, list]) => (
            <section key={dept} aria-label={dept}>
              <h2 className="dm-team">{dept}</h2>
              <div className="dm-panel">
                {list.map((e) => (
                  <button key={e.id} type="button" className="dm-li" onClick={() => pick(e)}>
                    <span className="dm-team-name dm-li-main">{e.name}</span>
                    <ChevronRight className="dm-chev" size={20} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>
          ))
        )}
      </main>
    </div>
  );
}
