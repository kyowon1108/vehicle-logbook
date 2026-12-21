// 프로젝트 고르기 칸(mockups/work-site-m m5-end-2-where): 닫힌 모양은 선택 상자, 누르면 시트에서 최근에 쓴 것·전체 목록을 보고 번호·이름으로 거른다.
import { ChevronDown, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { listProjects, listTrips, searchProjects } from '../../api/client';
import type { ProjectOption, Trip } from '../../api/types';
import type { ProjectValue } from '../../components/ProjectCombobox';
import { MSG } from '../../messages';
import { DmSheet } from './dm';
import { currentEmployee } from './shared';

const M = MSG.DM;

export function DmProjectField({ value, onChange, disabled }: { value: ProjectValue | null; onChange: (v: ProjectValue | null) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const labelId = useId();
  const text = value ? value.name || value.code : '';
  return (
    <div className="dm-field">
      <span className="dm-label" id={labelId}>
        {M.project}
      </span>
      <button type="button" className="dm-input-wrap dm-select" aria-labelledby={labelId} onClick={() => setOpen(true)} disabled={disabled}>
        <span className={text ? 'dm-select-v' : 'dm-select-v ph'}>{text || M.projectPick}</span>
        <ChevronDown className="dm-ic" size={22} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <ProjectSheet
          onClose={() => setOpen(false)}
          onPick={(p) => {
            onChange(p);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

/** 시트: 열자마자 최근에 쓴 프로젝트(내 운행 기록에서)와 전체 목록을 보여 주고, 글자를 치면 번호·이름으로 거른다(2자부터는 ERP 검색도 더한다) */
function ProjectSheet({ onClose, onPick }: { onClose: () => void; onPick: (p: ProjectValue) => void }) {
  const [q, setQ] = useState('');
  const [recent, setRecent] = useState<ProjectValue[]>([]);
  const [all, setAll] = useState<ProjectOption[]>([]);
  const [found, setFound] = useState<ProjectOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    let alive = true;
    const me = currentEmployee();
    Promise.all([
      listProjects().catch(() => [] as ProjectOption[]),
      me ? listTrips({ employeeId: me.id }).catch(() => [] as Trip[]) : Promise.resolve([] as Trip[]),
    ]).then(([list, trips]) => {
      if (!alive) return;
      setAll([...list].sort((a, b) => Number(!!a.complete) - Number(!!b.complete)));
      setRecent(recentProjects(trips));
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const key = q.trim();
  useEffect(() => {
    const n = ++seq.current;
    if (key.length < 2) {
      setFound([]);
      return;
    }
    const t = window.setTimeout(() => {
      searchProjects(key)
        .then((list) => n === seq.current && setFound(list))
        .catch(() => n === seq.current && setFound([]));
    }, 250);
    return () => window.clearTimeout(t);
  }, [key]);

  const hit = (p: { code: string; name: string }) => {
    const k = key.toLowerCase();
    return p.code.toLowerCase().includes(k) || p.name.toLowerCase().includes(k);
  };
  const recentShown = key ? recent.filter(hit) : recent;
  const seen = new Set(recentShown.map((p) => p.code));
  const rest: ProjectValue[] = [];
  for (const p of [...(key ? all.filter(hit) : all), ...found]) {
    if (seen.has(p.code)) continue;
    seen.add(p.code);
    rest.push({ code: p.code, name: p.name });
  }
  const row = (p: ProjectValue) => (
    <button key={p.code} type="button" className="dm-li" onClick={() => onPick(p)}>
      <div className="dm-li-main">
        <p className="dm-l1">{p.name || p.code}</p>
        <p className="dm-l3 dm-num">{p.code}</p>
      </div>
    </button>
  );

  return (
    <DmSheet title={M.projectPick} onClose={onClose}>
      <label className="dm-input-wrap" style={{ marginTop: 16 }}>
        <Search className="dm-ic" size={20} strokeWidth={1.75} aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label={M.project} placeholder={M.projectSearchPh} autoComplete="off" />
      </label>
      <div className="dm-sheet-list dm-proj-list">
        {recentShown.length > 0 && (
          <>
            <p className="dm-group-k">{M.projectRecent}</p>
            <div className="dm-panel">{recentShown.map(row)}</div>
          </>
        )}
        {rest.length > 0 && (
          <>
            <p className="dm-group-k">{M.projectAll}</p>
            <div className="dm-panel">{rest.map(row)}</div>
          </>
        )}
        {loaded && recentShown.length === 0 && rest.length === 0 && <p className="dm-empty">{key ? M.projectNone : M.projectEmpty}</p>}
      </div>
    </DmSheet>
  );
}

/** 내 운행 기록(최근 순)에서 쓴 프로젝트를 겹치지 않게 최대 5개 */
function recentProjects(trips: Trip[]): ProjectValue[] {
  const out: ProjectValue[] = [];
  const seen = new Set<string>();
  const sorted = [...trips].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  for (const t of sorted) {
    const code = t.projectCode?.trim();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push({ code, name: t.projectName?.trim() || '' });
    if (out.length >= 5) break;
  }
  return out;
}
