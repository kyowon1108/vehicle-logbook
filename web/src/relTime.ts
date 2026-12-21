// 남은·지난 시간 문구(ui-conventions 6.1 시간 표현). 24시간 안의 일만 상대 시간으로 말한다.
const MIN = 60_000;

/** "1시간 10분" / "25분" / "2일" */
export function spanText(ms: number): string {
  const m = Math.max(0, Math.round(ms / MIN));
  if (m < 60) return `${Math.max(1, m)}분`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}시간 ${m % 60}분` : `${h}시간`;
  return `${Math.floor(h / 24)}일`;
}

/** 시작 전 일정: "1시간 10분 뒤 출발" · 지났으면 "출발 시각 20분 지남" */
export function untilStart(startIso: string, now = Date.now()): { text: string; late: boolean } | null {
  const d = new Date(startIso).getTime() - now;
  if (d > 24 * 60 * MIN) return null;
  return d >= 0 ? { text: `${spanText(d)} 뒤 출발`, late: false } : { text: `출발 시각 ${spanText(-d)} 지남`, late: true };
}

/** 반납 시각까지: "17시간 남음" · 지났으면 "반납 30분 지남" */
export function untilReturn(endIso: string, now = Date.now()): { text: string; late: boolean } | null {
  const d = new Date(endIso).getTime() - now;
  if (d > 24 * 60 * MIN) return null;
  return d >= 0 ? { text: `반납까지 ${spanText(d)}`, late: false } : { text: `반납 ${spanText(-d)} 지남`, late: true };
}
