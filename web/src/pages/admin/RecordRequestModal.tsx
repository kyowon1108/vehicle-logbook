// 기록 요청 창: "대상 N명 · M건" 한 줄 + 편집 가능한 보낼 문구.
// 문구는 직원 화면에 그대로 보인다: 인사·앱 안내 없이 운행마다 할 일 한 줄, 판정 낱말 대신 숫자(17-final-scope 3.3), 이름 없이.
// 여러 사람에게 보낼 때 문구를 고치지 않았으면 사람마다 자기 운행 줄만 보낸다.
import { useEffect, useMemo, useState } from 'react';
import { errorMessage, tripStatus } from '../../api/client';
import { createRecordRequests } from '../../api/flow';
import { hm, kstDay, t2ms } from '../../api/rules';
import type { Reservation, Trip } from '../../api/types';
import { Button } from '../../components/ui';
import { MSG } from '../../messages';
import { Modal } from './AdminLayout';

const R = MSG.V2A_REQ;
const U = MSG.V2A_UI;
const L = R.line;

export interface RecordRequestGroup {
  employeeId: string;
  employeeName: string;
  department: string;
  tripIds: string[];
  lines: string[];
}

/** "12.17 K5" */
function headOf(t: Trip): string {
  const day = kstDay(t2ms(t.startedAt));
  return `${day.slice(5, 7)}.${day.slice(8, 10)} ${t.model}`.trim();
}

/** 직원에게 보낼 한 줄: 무엇을 할지만, 숫자로 */
export function requestLineOf(t: Trip): string {
  const head = headOf(t);
  const codes = new Set(t.checks.filter((c) => c.level === 'check' || c.level === 'mismatch').map((c) => c.code));
  const dist = t.distanceKm ?? (t.startOdo != null && t.endOdo != null ? t.endOdo - t.startOdo : null);
  if (tripStatus(t) === 'in_use') return L.open(head);
  if (!(t.destination ?? '').trim()) return L.dest(head);
  if (t.startOdoSource !== 'route' && (t.startOdo == null || t.endOdo == null)) return L.odo(head);
  if (codes.has('ODO_REVERSED') && t.startOdo != null && t.endOdo != null) return L.reversed(head, t.startOdo, t.endOdo);
  if (codes.has('ODO_BACKWARD') || codes.has('ODO_ORDER') || codes.has('ODO_GAP')) {
    return t.prevEnd && t.startOdo != null ? L.more(head, t.prevEnd.odo, t.startOdo) : L.startCheck(head);
  }
  if (codes.has('LONG_TRIP') && dist != null) {
    const span = t.endedAt ? t2ms(t.endedAt) - t2ms(t.startedAt) : Number.NaN;
    return span >= 0 && span < 60_000 ? L.zero(head, hm(t.startedAt), dist) : L.long(head, dist);
  }
  if (codes.has('USUAL_FAR') && t.usualDistanceKm != null && dist != null) return L.usual(head, t.usualDistanceKm, dist);
  if (codes.has('TIME_OVERLAP') || codes.has('TIME_REVERSED')) return L.overlap(head);
  if (codes.has('MANUAL_ODO') || codes.has('START_PHOTO_MISSING')) return L.manual(head);
  return L.other(head);
}

export function RecordRequestModal({
  trips,
  onClose,
  onSubmitted,
  onToast,
}: {
  trips: Trip[];
  reservations?: Reservation[];
  onClose: () => void;
  onSubmitted?: (people: number, count: number) => void;
  onToast?: (msg: string) => void;
}) {
  const groups = useMemo<RecordRequestGroup[]>(() => {
    const byEmp = new Map<string, Trip[]>();
    for (const t of trips) {
      if (t.status === 'cancelled') continue;
      const list = byEmp.get(t.employeeId) ?? [];
      list.push(t);
      byEmp.set(t.employeeId, list);
    }
    return [...byEmp].map(([employeeId, list]) => {
      const sorted = [...list].sort((a, b) => t2ms(a.startedAt) - t2ms(b.startedAt));
      return {
        employeeId,
        employeeName: sorted[0].employeeName,
        department: sorted[0].department,
        tripIds: sorted.map((t) => t.id),
        lines: sorted.map(requestLineOf),
      };
    });
  }, [trips]);

  const defaultText = useMemo(() => R.defaultMessage(groups.flatMap((g) => g.lines)), [groups]);
  const [message, setMessage] = useState(defaultText);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setMessage(defaultText);
  }, [defaultText]);

  const allTripIds = useMemo(() => groups.flatMap((g) => g.tripIds), [groups]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      onToast?.(R.copiedToast);
    } catch {
      onToast?.(R.copyFailToast);
    }
  };

  const handleSubmit = async () => {
    if (submitting || allTripIds.length === 0) return;
    setSubmitting(true);
    setErr(null);
    try {
      let people = 0;
      if (groups.length > 1 && message === defaultText) {
        // 문구를 고치지 않았으면 사람마다 자기 운행 줄만
        for (const g of groups) {
          const res = await createRecordRequests({ tripIds: g.tripIds, note: R.defaultMessage(g.lines) });
          people += res.requests.length || 1;
        }
      } else {
        const res = await createRecordRequests({ tripIds: allTripIds, note: message.trim() });
        people = res.requests.length || groups.length;
      }
      const count = allTripIds.length;
      onToast?.(R.savedToast(people, count));
      onSubmitted?.(people, count);
      onClose();
    } catch (e) {
      setErr(errorMessage(e, 'save'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title={R.title} size="wide" showCloseIcon onClose={() => !submitting && onClose()}>
      <div className="modal-body">
        {err && (
          <div className="notice notice-danger" role="alert">
            {err}
          </div>
        )}

        <p className="req-target-line tnum">{R.targetSummary(groups.length, allTripIds.length)}</p>

        <div className="field">
          <label htmlFor="req-note">{R.previewLabel}</label>
          <textarea id="req-note" className="input req-textarea" value={message} onChange={(e) => setMessage(e.target.value)} />
        </div>
      </div>

      <div className="modal-foot">
        <Button variant="secondary" disabled={submitting} onClick={onClose}>
          {U.close}
        </Button>
        <div className="modal-actions">
          <Button variant="secondary" disabled={submitting} onClick={handleCopy}>
            {R.copyBtn}
          </Button>
          <Button variant="primary" disabled={submitting || allTripIds.length === 0} onClick={handleSubmit}>
            {submitting ? U.processing : R.submitBtn}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
