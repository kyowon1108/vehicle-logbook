// 기록 없는 구간 처리 [입력 요청] [이상 없음] — 차량별 장부, 확인할 것 목록, 운행 상세가 같은 부품·같은 API를 쓴다.
// 입력 요청: 그 구간을 탔을 수 있는 사람(구간 예약자 → 앞 운전자 → 뒤 운전자) 중 고른 사람에게 POST /api/admin/record-requests { gap, employeeId }.
// 이상 없음: POST /api/admin/ledger/{vehicleId}/gaps/ack(구간만 기다리던 뒤 운행은 서버가 확인 완료로 둔다).
import { useState, type FormEvent, type MouseEvent } from 'react';
import { errorMessage } from '../../api/client';
import { ackLedgerGap, createRecordRequests, getTripGap, kstDay } from '../../api/flow';
import { hm, t2ms } from '../../api/rules';
import type { LedgerRowGap } from '../../api/types';
import { fmtGridNum } from '../../components/admin';
import { MSG } from '../../messages';
import { AdminDialog } from './AdminDialog';

const T = MSG.WS_TRIPS;

const md = (iso: string) => {
  const d = kstDay(t2ms(iso));
  return d ? `${d.slice(5, 7)}.${d.slice(8, 10)}` : '';
};
const mdTime = (iso: string) => (iso ? `${md(iso)} ${hm(iso)}` : '');
/** "12.17~12.20"(하루면 "12.17") */
const spanOf = (g: LedgerRowGap) => {
  const a = g.from ? md(g.from) : '';
  const b = g.to ? md(g.to) : '';
  return b && b !== a ? `${a}~${b}` : a;
};
export const gapMonthOf = (g: LedgerRowGap) => (g.to ? kstDay(t2ms(g.to)).slice(0, 7) : kstDay(Date.now()).slice(0, 7));

/** 요청 상태 한 줄: "직원A님에게 요청 12.21 10:30 · 답함" */
export function gapRequestText(g: LedgerRowGap): string {
  const r = g.request;
  if (!r) return '';
  const state = T.reqState[r.state] ?? '';
  return `${T.gapRequested(r.employeeName, mdTime(r.at))}${state && r.state !== 'requested' ? ` · ${state}` : ''}`;
}

export function GapButtons({
  beforeTripId,
  gap,
  model,
  onChanged,
  onToast,
  showStatus = true,
}: {
  beforeTripId: string;
  /** 이미 읽은 구간(차량별 장부). 없으면 누를 때 읽는다 */
  gap?: LedgerRowGap | null;
  /** 차 이름(요청 문구용) */
  model: string;
  onChanged: () => void;
  onToast: (m: string) => void;
  showStatus?: boolean;
}) {
  const [open, setOpen] = useState<'req' | 'skip' | null>(null);
  const [loaded, setLoaded] = useState<LedgerRowGap | null>(gap ?? null);
  const [busy, setBusy] = useState(false);
  const cur = gap ?? loaded;

  const openWith = async (e: MouseEvent, kind: 'req' | 'skip') => {
    e.stopPropagation();
    if (busy) return;
    if (cur?.candidates) return setOpen(kind);
    setBusy(true);
    try {
      const g = await getTripGap(beforeTripId);
      if (!g) {
        onToast(MSG.ERR_02);
        return;
      }
      setLoaded(g);
      setOpen(kind);
    } catch (err) {
      onToast(errorMessage(err, 'load'));
    } finally {
      setBusy(false);
    }
  };

  const status = showStatus && cur ? gapRequestText(cur) : '';
  // 줄 누름(운행 상세 열기)으로 번지지 않게 이 묶음 안의 누름은 여기서 멈춘다(창도 React 안에서는 이 아래에 있다)
  return (
    <span className="gap-acts" onClick={(e) => e.stopPropagation()}>
      {status && <span className="gap-status t-muted-txt">{status}</span>}
      <button type="button" className="btn btn-secondary gt-btn" disabled={busy} onClick={(e) => void openWith(e, 'req')}>
        {T.gapReq}
      </button>
      <button type="button" className="btn btn-secondary gt-btn" disabled={busy} onClick={(e) => void openWith(e, 'skip')}>
        {T.gapSkip}
      </button>
      {open === 'req' && cur && (
        <GapRequestDialog
          gap={cur}
          model={model}
          onClose={() => setOpen(null)}
          onDone={(name) => {
            setOpen(null);
            onToast(T.gapRequestedToast(name));
            onChanged();
          }}
        />
      )}
      {open === 'skip' && cur && (
        <GapSkipDialog
          onClose={() => setOpen(null)}
          onConfirm={async (reason) => {
            await ackLedgerGap(cur.vehicleId ?? '', {
              month: gapMonthOf(cur),
              afterTripId: cur.afterTripId,
              beforeTripId: cur.beforeTripId,
              reason: reason || undefined,
            });
            setOpen(null);
            onToast(T.gapSkipped);
            onChanged();
          }}
        />
      )}
    </span>
  );
}

export function GapRequestDialog({ gap, model, onClose, onDone }: { gap: LedgerRowGap; model: string; onClose: () => void; onDone: (name: string) => void }) {
  const cands = gap.candidates ?? [];
  const [pick, setPick] = useState(gap.defaultEmployeeId || cands[0]?.employeeId || '');
  const [note, setNote] = useState(() => T.gapNote(spanOf(gap), model, fmtGridNum(gap.km)));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !pick) return;
    setBusy(true);
    try {
      await createRecordRequests({
        gap: { vehicleId: gap.vehicleId ?? '', afterTripId: gap.afterTripId, beforeTripId: gap.beforeTripId },
        employeeId: pick,
        note: note.trim(),
      });
      onDone(cands.find((c) => c.employeeId === pick)?.employeeName ?? '');
    } catch (error) {
      setErr(errorMessage(error, 'save'));
      setBusy(false);
    }
  };
  return (
    <AdminDialog title={T.gapReqTitle} width={520} onClose={() => !busy && onClose()}>
      <form className="wsd-form" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        <p className="gap-span tnum">{T.gapSpanLine(fmtGridNum(gap.km), mdTime(gap.from ?? ''), mdTime(gap.to ?? ''))}</p>
        <fieldset className="gap-cands">
          <legend className="wsd-label">{T.gapTarget}</legend>
          {cands.map((c) => (
            <label key={c.employeeId} className="gap-cand">
              <input type="radio" name="gap-target" value={c.employeeId} checked={pick === c.employeeId} onChange={() => setPick(c.employeeId)} />
              <span className="tnum">{T.gapWhy(md(c.at), T.gapRole[c.role] ?? '', `${c.employeeName} ${c.department}`.trim())}</span>
            </label>
          ))}
        </fieldset>
        <label htmlFor="gap-note">
          {T.gapNoteLabel}
          <textarea id="gap-note" className="wsd-in gap-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {err && (
          <p className="wsd-err" role="alert">
            {err}
          </p>
        )}
        <div className="wsd-foot">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            {T.close}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !pick}>
            {T.gapSubmit}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}

export function GapSkipDialog({ onClose, onConfirm }: { onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm(reason.trim());
    } catch (error) {
      setErr(errorMessage(error, 'save'));
      setBusy(false);
    }
  };
  return (
    <AdminDialog title={T.gapSkipTitle} width={480} onClose={() => !busy && onClose()}>
      <form className="wsd-form" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        <label htmlFor="gap-skip-why">
          {T.gapSkipReason}
          <input id="gap-skip-why" className="wsd-in" value={reason} placeholder={T.gapSkipPh} onChange={(e) => setReason(e.target.value)} autoFocus />
        </label>
        {err && (
          <p className="wsd-err" role="alert">
            {err}
          </p>
        )}
        <div className="wsd-foot">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            {T.close}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {T.gapSkip}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}
