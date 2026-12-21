import { useEffect, useId, useRef, useState } from 'react';
import { searchProjects } from '../api/client';
import type { ProjectOption } from '../api/types';

export interface ProjectValue {
  code: string;
  name: string;
}

const MIN_CHARS = 2;
const DEBOUNCE_MS = 300;

const shortDate = (d?: string | null) => (d ? d.slice(2).replace(/-/g, '.') : '');

/** "번호 · 이름 · 기간"(erp-api.md 2장) */
export function projectLabel(p: ProjectOption): string {
  const period = p.startDate || p.endDate ? `${shortDate(p.startDate)}~${shortDate(p.endDate)}` : '';
  return [p.code, p.name, period].filter(Boolean).join(' · ');
}

/**
 * 프로젝트 검색칸(ERP는 목록이 아니라 검색만 준다).
 * 2자부터, 입력이 멈추고 300ms 뒤 GET /api/projects?q= 를 부르고 최대 10건. 완료된 프로젝트는 아래에 흐리게.
 * 고르면 번호와 이름을 함께 넘긴다(운행·예약에 projectCode + projectName 저장).
 */
export function ProjectCombobox({
  id,
  label,
  value,
  onChange,
  optional = true,
  help = true,
}: {
  id: string;
  label: string;
  value: ProjectValue | null;
  onChange: (v: ProjectValue | null) => void;
  optional?: boolean;
  /** false면 "프로젝트 번호나 이름 일부로 찾습니다." 도움말을 그리지 않는다(자리표시자로 충분한 화면, U-24) */
  help?: boolean;
}) {
  const listId = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(-1);
  const seq = useRef(0);

  useEffect(() => {
    const key = text.trim();
    if (value || key.length < MIN_CHARS) {
      setItems([]);
      setLoading(false);
      return;
    }
    const n = ++seq.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      searchProjects(key)
        .then((list) => {
          if (n !== seq.current) return;
          setItems(list);
          setFailed(false);
          setActive(list.length ? 0 : -1);
        })
        .catch(() => n === seq.current && (setItems([]), setFailed(true)))
        .finally(() => n === seq.current && setLoading(false));
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text, value]);

  const pick = (p: ProjectOption) => {
    onChange({ code: p.code, name: p.name });
    setText('');
    setOpen(false);
  };

  if (value) {
    return (
      <div className="field">
        <span className="driver-label" id={`${id}-label`}>
          {label} {optional && <span className="t-muted">(선택)</span>}
        </span>
        <div className="project-chosen" aria-labelledby={`${id}-label`}>
          <span className="project-chosen-text">
            <span className="num">{value.code}</span> · {value.name}
          </span>
          <button type="button" className="btn-link" onClick={() => onChange(null)} aria-label={`${value.name} 프로젝트 지우기`}>
            바꾸기
          </button>
        </div>
      </div>
    );
  }

  const key = text.trim();
  const showList = open && key.length >= MIN_CHARS;
  const hint = key.length > 0 && key.length < MIN_CHARS ? '두 글자 이상 입력해 주세요.' : help ? '번호나 이름으로 찾습니다.' : '';

  return (
    <div className="field combo">
      <label htmlFor={id}>
        {label} {optional && <span className="t-muted">(선택)</span>}
      </label>
      <input
        id={id}
        className="input"
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        placeholder="예: 오창, PJ2611"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (!showList || items.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((i) => (i + 1) % items.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => (i - 1 + items.length) % items.length);
          } else if (e.key === 'Enter' && active >= 0) {
            e.preventDefault();
            pick(items[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {showList ? (
        <ul id={listId} role="listbox" className="combo-list" aria-label="프로젝트 검색 결과">
          {loading && items.length === 0 ? (
            <li className="combo-empty row" role="presentation">
              <span className="spinner" aria-hidden="true" />
              찾는 중
            </li>
          ) : failed ? (
            <li className="combo-empty" role="presentation">프로젝트를 불러오지 못했습니다. 잠시 후 다시 입력해 주세요.</li>
          ) : items.length === 0 ? (
            <li className="combo-empty" role="presentation">맞는 프로젝트가 없습니다.</li>
          ) : (
            items.map((p, i) => (
              <li
                key={p.code}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={`combo-option${p.complete ? ' is-complete' : ''}${i === active ? ' is-active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(p);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className="combo-option-text">{projectLabel(p)}</span>
                {p.complete && <span className="combo-option-tag">완료</span>}
              </li>
            ))
          )}
        </ul>
      ) : (
        hint && <p className="field-hint">{hint}</p>
      )}
    </div>
  );
}
