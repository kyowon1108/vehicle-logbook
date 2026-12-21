/*
 * 쓰는 법: 상태는 어느 표에서나 "색 네모 + 글자" 한 모양으로 적는다. <StatusMark tone="late" label="지연" />.
 * tone은 배차 시간표 막대 색과 같다(late 지연 · nogo 미출발 · run 운행 중 · plan 예정 · ret 반납 · fix 운행 불가 · off 취소).
 * ret·off는 끝난 상태라 글자를 흐리게 쓴다(muted로 바꿀 수 있음). 색 값은 tokens.css의 --st-* 변수.
 */
import './GridTable.css';

export type StatusTone = 'late' | 'nogo' | 'run' | 'plan' | 'ret' | 'fix' | 'off';

export function StatusMark({ tone, label, muted }: { tone: StatusTone; label: string; muted?: boolean }) {
  const dim = muted ?? (tone === 'ret' || tone === 'off');
  return (
    <span className={`stm stm-${tone}${dim ? ' is-muted' : ''}`}>
      <i aria-hidden="true" />
      {label}
    </span>
  );
}
