// 내 기록의 엑셀 받기(FR-154). 기존 내보내기 함수를 쓴다.
// - 개인차량 정산서: ops.downloadMyExpense(form=personal, employeeId) 그대로
// - 법인차량 기록부: client.downloadExport(form=logbook)에는 employeeId 칸이 없어(관리자용, 모든 사람의 운행이 들어감)
//   서버가 이미 받는 employeeId(server/internal/api/export.go)를 붙여 같은 주소를 부른다. 가짜 데이터 모드는 downloadExport와 같은 열의 CSV.
import { USE_FIXTURES, listTrips, qs, send } from '../../api/client';
import { downloadMyExpense } from '../../api/ops';
import { companyReady, kstDay, t2ms } from '../../api/rules';
import type { Employee } from '../../api/types';

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function filenameFrom(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      /* 아래로 */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain ? plain[1] : fallback;
}

/** 내 법인차량 운행기록부(이 달, 회사 양식에 들어가는 운행 = companyReady). 실패하면 ApiError(화면은 ERR-03) */
export async function downloadMyLogbook(who: Employee, from: string, to: string): Promise<string> {
  const stamp = `${from.replace(/-/g, '')}_${to.replace(/-/g, '')}`;
  const base = `운행기록부_${who.name}_${stamp}`;
  if (USE_FIXTURES) {
    const trips = await listTrips({ employeeId: who.id, kind: 'corporate', from, to });
    const rows = trips.filter((t) => companyReady('logbook', t)).sort((a, b) => a.vehicleId.localeCompare(b.vehicleId) || t2ms(a.startedAt) - t2ms(b.startedAt));
    const head = ['차량', '사용일자', '도착일자', '부서', '성명', '출발', '도착', '주행 전 누적(km)', '주행 후 누적(km)', '주행거리(km)', '용도', '판정', '확인'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((t) =>
      [
        `${t.model} ${t.plateNo}`,
        kstDay(t2ms(t.startedAt)),
        t.endedAt ? kstDay(t2ms(t.endedAt)) : '',
        t.department,
        t.employeeName,
        t.origin,
        t.destination,
        t.startOdo,
        t.endOdo,
        t.distanceKm,
        t.usage === 'commute' ? '출퇴근' : '일반업무',
        t.level,
        t.reviewStatus === 'confirmed' ? '확인 완료' : '미확인',
      ]
        .map(esc)
        .join(','),
    );
    const csv = '\ufeff' + [head.map(esc).join(','), ...lines].join('\r\n');
    const name = `${base}.csv`;
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), name);
    return name;
  }
  const res = await send(`/api/trips/export${qs({ form: 'logbook', employeeId: who.id, from, to })}`, {}, 60_000);
  const blob = await res.blob();
  const name = filenameFrom(res.headers.get('Content-Disposition'), `${base}.xlsx`);
  saveBlob(blob, name);
  return name;
}

/** 내 기록 화면의 "정산서 받기"(개인차량) / "기록부 받기"(법인차량) */
export function downloadMine(kind: 'personal' | 'corporate', who: Employee, from: string, to: string): Promise<string> {
  return kind === 'personal' ? downloadMyExpense({ employeeId: who.id, employeeName: who.name, from, to }) : downloadMyLogbook(who, from, to);
}
