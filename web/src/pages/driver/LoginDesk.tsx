// PC 폭 로그인(목업 a9): 가운데 400px, 작은 브랜드 그림 + 서비스 이름, [직원 | 관리자], 이름 검색칸, 팀 제목 아래 이름 목록.
// 휴대폰과 같은 검색·팀 순서(LoginPage가 묶은 groups를 그대로 받음). 페이지는 화면 높이 그대로, 목록만 안쪽 스크롤.
import { ChevronRight, Search } from 'lucide-react';
import type { Employee } from '../../api/types';
import { MSG } from '../../messages';
import './login-desk.css';

const L = MSG.V2C_LABEL;
const M = MSG.DM;

export function LoginDesk({
  asAdmin,
  groups,
  loading,
  error,
  q,
  onQ,
  onMode,
  onPick,
  onRetry,
}: {
  asAdmin: boolean;
  groups: [string, Employee[]][];
  loading: boolean;
  error: string;
  q: string;
  onQ: (v: string) => void;
  onMode: (admin: boolean) => void;
  onPick: (e: Employee) => void;
  onRetry: () => void;
}) {
  return (
    <div className="lgd">
      <main className="lgd-box">
        <h1 className="lgd-brand">
          <img src="/brand/mark.png" alt="" />
          {L.appTitle}
        </h1>
        <div className="lgd-tabs" role="radiogroup" aria-label={L.loginAs}>
          <button type="button" role="radio" aria-checked={!asAdmin} onClick={() => onMode(false)}>
            {L.loginAsDriver}
          </button>
          <button type="button" role="radio" aria-checked={asAdmin} onClick={() => onMode(true)}>
            {L.loginAsAdmin}
          </button>
        </div>
        <label className="lgd-search">
          <Search size={18} strokeWidth={1.75} aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => onQ(e.target.value)} placeholder={M.namePh} aria-label={M.namePh} autoComplete="off" />
        </label>
        {error ? (
          <p className="lgd-err" role="alert">
            {error}{' '}
            <button type="button" onClick={onRetry}>
              {L.retry}
            </button>
          </p>
        ) : loading ? (
          <p className="lgd-empty" role="status">
            {M.loading}
          </p>
        ) : groups.length === 0 ? (
          <p className="lgd-empty">{M.noMatch}</p>
        ) : (
          <div className="lgd-list">
            {groups.map(([dept, members]) => (
              <section key={dept} aria-label={dept}>
                <h2>{dept}</h2>
                <ul>
                  {members.map((e) => (
                    <li key={e.id}>
                      <button type="button" onClick={() => onPick(e)}>
                        {e.name}
                        <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
