// 엑셀 받기(/admin/export, 목업 a4·a4b): 위 한 줄 [양식 ▾] [기간] [시트 ▾] ‹ n / m ›, 오른쪽 위 [전체 받기(zip)]·[내려받기].
// [내려받기] = 지금 보는 시트 한 장, [전체 받기(zip)] = 고른 양식의 모든 시트를 시트마다 파일 하나로.
// 양식은 회사 양식 둘(법인차량 운행기록부·개인차량 경비 정산서)만 고른다. 검토용 목록(review)은 서버 API만 남기고 화면에서 뺐다.
// 아래는 받을 파일의 고른 시트를 엑셀에서 연 것처럼(열 머리·행 번호·원본 서식, server/internal/excel/grid.go).
// 화면이 남으면 빈 행·열로 채우고, 넘치면 시트 안에서 스크롤한다.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { onTripsChanged } from '../../api/client';
import {
  downloadExport,
  downloadExportZip,
  kstDay,
  previewExport,
  type ExportForm,
  type ExportGrid,
  type ExportGridLine,
  type ExportGridStyle,
  type ExportPreview,
  type ExportSheet,
} from '../../api/flow';
import { GridTable, PeriodPicker, VehiclePicker, monthRangeOf, type GridColumn } from '../../components/admin';
import { Button } from '../../components/ui';
import { MSG } from '../../messages';
import { AdminLayout } from './AdminLayout';
import { useToast } from './parts';
import './export-sheet.css';

const E = MSG.WS_EXPORT;
/** 화면에서 고르는 양식(회사 양식 둘) */
type CompanyForm = Exclude<ExportForm, 'review'>;
const FORMS: CompanyForm[] = ['logbook', 'personal'];

function SheetLabel({ form, sheet }: { form: ExportForm; sheet: ExportSheet | undefined }) {
  if (!sheet) return <span />;
  if (form === 'personal') return <span>{sheet.note || sheet.name}</span>;
  return <span>{sheet.name}</span>;
}

const ROW_HEAD_PX = 40;
const COL_HEAD_PX = 22;
const FILL_COL_PX = 64;
const FILL_ROW_PX = 20;

/** 엑셀 열 이름: 1 → A, 27 → AA */
function colName(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

const lineCss = (l: ExportGridLine | undefined): string | undefined => (l ? `${l.w}px ${l.s} ${l.c ?? '#000000'}` : undefined);

/**
 * 받을 엑셀 파일을 엑셀에서 연 것처럼 그린다: 위 열 머리(A, B…), 왼쪽 행 번호(파일 기준), 원본의 열 너비·행 높이·합친 칸·
 * 글꼴·정렬·배경·테두리(server/internal/excel/grid.go가 쓴 파일에서 읽은 값). 테두리가 없는 칸에만 연한 격자선.
 * 화면이 남으면 오른쪽 열과 아래 행을 빈 칸으로 채운다.
 */
function SheetView({ grid }: { grid: ExportGrid }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { spans, covered } = useMemo(() => {
    const spans = new Map<string, { r: number; c: number }>();
    const covered = new Set<string>();
    for (const m of grid.merges) {
      spans.set(`${m.row}:${m.col}`, { r: m.rows, c: m.cols });
      for (let r = m.row; r < m.row + m.rows; r++)
        for (let c = m.col; c < m.col + m.cols; c++) if (r !== m.row || c !== m.col) covered.add(`${r}:${c}`);
    }
    return { spans, covered };
  }, [grid]);

  const usedW = ROW_HEAD_PX + grid.colPx.reduce((a, b) => a + b, 0);
  const extraCols = Math.max(0, Math.ceil((room.w - usedW) / FILL_COL_PX));
  const usedH = COL_HEAD_PX + grid.rowPx.reduce((a, b) => a + b, 0);
  const extraRows = Math.max(0, Math.ceil((room.h - usedH) / FILL_ROW_PX) + 1);
  const colCount = grid.cols + extraCols;
  const rowCount = grid.rows.length + extraRows;
  const styleAt = (r: number, c: number): ExportGridStyle =>
    r <= grid.rows.length && c <= grid.cols ? (grid.styles[grid.style[r - 1]?.[c - 1] ?? 0] ?? {}) : {};

  return (
    <div className="xs" ref={box}>
      <table className="xl" style={{ width: usedW + extraCols * FILL_COL_PX }}>
        <colgroup>
          <col style={{ width: ROW_HEAD_PX }} />
          {Array.from({ length: colCount }, (_, j) => (
            <col key={j} style={{ width: j < grid.cols ? grid.colPx[j] : FILL_COL_PX }} />
          ))}
        </colgroup>
        <thead>
          <tr style={{ height: COL_HEAD_PX }}>
            <th className="xl-corner" aria-hidden="true" />
            {Array.from({ length: colCount }, (_, j) => (
              <th key={j} scope="col" className="xl-colh">
                {colName(j + 1)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rowCount }, (_, i) => {
            const r = i + 1;
            return (
              <tr key={r} style={{ height: i < grid.rows.length ? grid.rowPx[i] : FILL_ROW_PX }}>
                <th scope="row" className="xl-rowh">
                  {r}
                </th>
                {Array.from({ length: colCount }, (_, j) => {
                  const c = j + 1;
                  const key = `${r}:${c}`;
                  if (covered.has(key)) return null;
                  const span = spans.get(key);
                  const st = styleAt(r, c);
                  const endC = c + (span?.c ?? 1);
                  const endR = r + (span?.r ?? 1);
                  // 이웃 칸과 맞닿은 선은 한 번만: 오른쪽·아래 선은 이 칸 또는 이웃 칸의 선
                  const right = st.r ?? styleAt(r, endC).l;
                  const bottom = st.bt ?? styleAt(endR, c).t;
                  const v = grid.rows[i]?.[j] ?? '';
                  const css: CSSProperties = {
                    borderRight: lineCss(right),
                    borderBottom: lineCss(bottom),
                    borderTop: r === 1 ? lineCss(st.t) : undefined,
                    borderLeft: c === 1 ? lineCss(st.l) : undefined,
                    fontWeight: st.b ? 700 : undefined,
                    fontStyle: st.i ? 'italic' : undefined,
                    fontSize: st.sz ? `${(st.sz * 4) / 3}px` : undefined,
                    color: st.fc,
                    background: st.bg,
                    textAlign: st.h ?? (st.n ? 'right' : 'left'),
                    verticalAlign: st.v === 'top' ? 'top' : st.v === 'center' ? 'middle' : 'bottom',
                    whiteSpace: st.wrap ? 'pre-wrap' : 'pre',
                  };
                  // 엑셀처럼 줄바꿈 없는 왼쪽 정렬 글자는 오른쪽 빈 칸으로 넘쳐 보인다
                  const align = css.textAlign;
                  const spill =
                    v !== '' && !st.wrap && align === 'left' && !covered.has(`${r}:${endC}`) && (grid.rows[i]?.[endC - 1] ?? '') === '';
                  if (spill) css.overflow = 'visible';
                  return (
                    <td key={c} colSpan={span?.c} rowSpan={span?.r} style={css}>
                      {spill ? <span className="xl-spill">{v}</span> : v}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ExportPage() {
  const [params] = useSearchParams();
  const today = useMemo(() => kstDay(Date.now()), []);
  const initial = useMemo(() => {
    const m = params.get('month');
    return monthRangeOf(m && /^\d{4}-\d{2}$/.test(m) ? m : today.slice(0, 7));
  }, [params, today]);

  const [form, setForm] = useState<CompanyForm>('logbook');
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [sheet, setSheet] = useState('');
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [pickOpen, setPickOpen] = useState(false);
  const [making, setMaking] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [toast, showToast] = useToast();
  const seq = useRef(0);
  const pickRef = useRef<HTMLSpanElement>(null);

  useEffect(() => onTripsChanged(() => setTick((n) => n + 1)), []);

  useEffect(() => {
    const n = ++seq.current;
    setFailed(false);
    previewExport({ form, from, to, sheet: sheet || undefined })
      .then((p) => {
        if (n !== seq.current) return;
        setPreview(p);
        if (p.sheets.length > 0 && !p.sheets.some((s) => s.name === sheet)) setSheet(p.sheets[0].name);
      })
      .catch(() => n === seq.current && setFailed(true));
  }, [form, from, to, sheet, tick]);

  useEffect(() => {
    if (!pickOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!pickRef.current?.contains(e.target as Node)) setPickOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPickOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pickOpen]);

  const sheets = preview?.form === form ? preview.sheets : [];
  const idx = Math.max(
    0,
    sheets.findIndex((s) => s.name === sheet),
  );
  const current = sheets[idx];
  const grid = preview && preview.form === form ? (preview.grid ?? null) : null;

  const download = useCallback(async () => {
    if (making) return;
    setMaking(true);
    try {
      // 지금 보는 시트 한 장만
      await downloadExport({ form, from, to, sheet: current?.name }, preview?.fileName);
      showToast(E.downloaded);
    } catch {
      showToast(E.downloadFailed);
    } finally {
      setMaking(false);
    }
  }, [form, from, to, current?.name, making, preview?.fileName, showToast]);

  // 전체 받기: 고른 양식의 모든 시트를 시트마다 파일 하나로 묶은 zip
  const downloadAll = useCallback(async () => {
    if (zipping) return;
    setZipping(true);
    try {
      await downloadExportZip({ form, from, to });
      showToast(E.downloadedAll);
    } catch {
      showToast(E.downloadFailed);
    } finally {
      setZipping(false);
    }
  }, [form, from, to, zipping, showToast]);

  const pickCols = useMemo<GridColumn<ExportSheet>[]>(
    () => [
      {
        key: 'name',
        header: form === 'personal' ? E.colPerson : E.colSheet,
        render: (sh) => <SheetLabel form={form} sheet={sh} />,
      },
    ],
    [form],
  );

  return (
    <AdminLayout toast={toast}>
      <div className="xp">
        <div className="ws-head">
          <h1>{E.title}</h1>
          <div className="ws-act">
            <Button disabled={zipping || sheets.length === 0} onClick={downloadAll}>
              {zipping ? E.making : E.downloadAll}
            </Button>
            <Button variant="primary" disabled={making || !preview || !current} onClick={download}>
              {making ? E.making : E.download}
            </Button>
          </div>
        </div>

        <div className="ws-bar">
          <span className="xp-label">{E.form}</span>
          <span className="ws-select">
            <select
              className="ws-field"
              aria-label={E.form}
              value={form}
              onChange={(e) => {
                setForm(e.target.value as CompanyForm);
                setSheet('');
                setPickOpen(false);
              }}
            >
              {FORMS.map((f) => (
                <option key={f} value={f}>
                  {E.forms[f]}
                </option>
              ))}
            </select>
            <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <span className="xp-label xp-gap">{E.period}</span>
          <PeriodPicker
            from={from}
            to={to}
            onChange={(f, t) => {
              setFrom(f);
              setTo(t);
            }}
          />
          <span className="xp-label xp-gap">{E.sheet}</span>
          {form === 'logbook' ? (
            <VehiclePicker
              vehicles={sheets.map((sh) => ({ id: sh.name, model: sh.note ?? '', plateNo: sh.name }))}
              value={current?.name ?? ''}
              onChange={(name) => name && setSheet(name)}
              allowAll={false}
              ariaLabel={E.sheet}
              width={240}
              disabled={sheets.length === 0}
            />
          ) : (
            <span className="xp-pick" ref={pickRef}>
              <button
                type="button"
                className="ws-field xp-pick-btn"
                aria-haspopup="dialog"
                aria-expanded={pickOpen}
                disabled={sheets.length === 0}
                onClick={() => setPickOpen((o) => !o)}
              >
                <SheetLabel form={form} sheet={current} />
                <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
              {pickOpen && (
                <div className="xp-dd" role="dialog" aria-label={E.sheet}>
                  <GridTable
                    rows={sheets}
                    columns={pickCols}
                    rowKey={(s) => s.name}
                    rowClassName={(s) => (s.name === sheet ? 'is-sel' : undefined)}
                    onRowClick={(s) => {
                      setSheet(s.name);
                      setPickOpen(false);
                    }}
                  />
                </div>
              )}
            </span>
          )}
          <span className="pp-mon xp-pager">
            <button type="button" aria-label={E.prevSheet} disabled={idx <= 0} onClick={() => setSheet(sheets[idx - 1].name)}>
              <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <span>{E.pageOf(sheets.length ? idx + 1 : 0, sheets.length)}</span>
            <button
              type="button"
              aria-label={E.nextSheet}
              disabled={idx >= sheets.length - 1}
              onClick={() => setSheet(sheets[idx + 1].name)}
            >
              <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </span>
        </div>

        {failed ? (
          <p className="xp-fail" role="alert">
            {E.failed}{' '}
            <button type="button" onClick={() => setTick((n) => n + 1)}>
              {E.retry}
            </button>
          </p>
        ) : grid ? (
          <SheetView key={`${form}:${grid.sheet}`} grid={grid} />
        ) : (
          <div className="xs" aria-busy="true" />
        )}
      </div>
    </AdminLayout>
  );
}
