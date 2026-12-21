/*
 * 쓰는 법: 표에서 줄을 고르면 화면 맨 아래에 고정 막대를 띄운다.
 * <SelectionBar count={selected.size}>{버튼들}</SelectionBar>. count가 0이면 아무것도 그리지 않는다.
 * 왼쪽 메뉴 폭은 관리자 틀의 --admin-side-w를 따른다. 막대가 마지막 줄을 가리지 않게 같은 높이의 빈 칸을 함께 둔다.
 */
import type { ReactNode } from 'react';
import { MSG } from '../../messages';
import './GridTable.css';

export function SelectionBar({ count, children }: { count: number; children: ReactNode }) {
  if (count <= 0) return null;
  return (
    <>
      <div className="selbar-space" aria-hidden="true" />
      <div className="selbar" role="region" aria-label={MSG.WS_GRID.selected(count)}>
        <b aria-live="polite">{MSG.WS_GRID.selected(count)}</b>
        {children}
      </div>
    </>
  );
}
