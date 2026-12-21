// 관리자·직원 목업(mockups/work-site*)과 같은 가상 데이터(fixtures/worksite.json 사본 worksiteData.ts)를
// 오늘·지금에 맞춰 읽는다. 서버 server/internal/seed/worksite.go와 같은 규칙이다.
// - 데이터는 오늘 = 2026-12-21(월), 지금 = 10:27로 적혀 있다.
// - 모든 날짜를 (오늘 - 2026-12-21)일만큼, 시각은 지금과 10:27의 차이를 30분 단위로 반올림해(-3시간~+4시간) 민다.
//   그래서 언제 열어도 시간표에 오늘 배차가 보이고 지연·미출발 같은 상황이 그대로다.
// - 사진 해시가 있는 운행은 가짜 계기판 그림(ODO 숫자 SVG)을 만든다. 회사 사진은 쓰지 않는다.
import { worksiteJson } from './worksiteData';
import { toKstIso } from '../format';
import type { Employee, ProjectOption, RecordRequest, Reservation, Trip, Vehicle } from './types';
import type { MaintenanceRecord } from './ops';

const DAY = 86_400_000;
const MIN = 60_000;
const KST = 9 * 3600_000;

export interface Worksite {
  employees: (Employee & { match?: string[] })[];
  projects: ProjectOption[];
  vehicles: (Vehicle & Record<string, unknown>)[];
  trips: Partial<Trip>[];
  reservations: Reservation[];
  maintenance: MaintenanceRecord[];
  recordRequests: RecordRequest[];
}

/** 서버 seed.WorksiteShift와 같다: 날 수와 시각 차이(ms) */
export function worksiteShift(now: number): { days: number; offsetMs: number } {
  const k = new Date(now + KST);
  const today = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate());
  const days = Math.round((today - Date.UTC(2026, 11, 21)) / DAY);
  const mins = k.getUTCHours() * 60 + k.getUTCMinutes() - (10 * 60 + 27);
  const steps = Math.max(-6, Math.min(8, Math.sign(mins) * Math.floor(Math.abs(mins) / 30 + 0.5)));
  return { days, offsetMs: steps * 30 * MIN };
}

const RE_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/;
const RE_D = /^\d{4}-\d{2}-\d{2}$/;

function shift(v: unknown, days: number, offsetMs: number): unknown {
  if (Array.isArray(v)) return v.map((x) => shift(x, days, offsetMs));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = shift(x, days, offsetMs);
    return out;
  }
  if (typeof v === 'string') {
    if (RE_DT.test(v)) return toKstIso(new Date(Date.parse(v) + days * DAY + offsetMs));
    if (RE_D.test(v)) return new Date(Date.parse(`${v}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
  }
  return v;
}

const commas = (n: number) => n.toLocaleString('en-US');

/** 서버 seed.DemoOdoPhoto와 같은 가짜 계기판 그림(480×240, 가운데 54px 숫자). 글자는 ASCII만 */
export function demoOdoPhoto(odo: number, tripId: string, side: 'START' | 'END'): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240">` +
    `<rect width="480" height="240" rx="16" fill="#142033"/><g font-family="sans-serif" text-anchor="middle">` +
    `<text x="240" y="54" font-size="17" fill="#9cc6ea">ODO</text>` +
    `<text x="240" y="142" font-size="54" fill="#fff">${commas(odo)} km</text>` +
    `<text x="240" y="202" font-size="16" fill="#b1c1d1">DEMO / ${tripId} / ${side}</text></g></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

/** worksite 데이터를 now에 맞춰 민 사본 */
export function loadWorksite(now: number): Worksite {
  const { days, offsetMs } = worksiteShift(now);
  const w = shift(JSON.parse(JSON.stringify(worksiteJson)), days, offsetMs) as Worksite;
  for (const t of w.trips) {
    if (t.startPhotoHash && !t.startPhotoUrl && t.startOdo != null) {
      t.startPhotoUrl = demoOdoPhoto(t.odoAi?.start?.value ?? t.startOdo, t.id ?? '', 'START');
    }
    if (t.endPhotoHash && !t.endPhotoUrl && t.endOdo != null) {
      t.endPhotoUrl = demoOdoPhoto(t.endOdo, t.id ?? '', 'END');
    }
  }
  return w;
}
