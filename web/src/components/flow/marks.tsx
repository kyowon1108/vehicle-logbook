// 여러 화면이 함께 쓰는 작은 표시: 읽는 중, 값의 출처, 며칠짜리 일시, 목록 행의 정리 전·보완 표시.
import type { ReactNode } from 'react';
import { dayStartMs, hm, kstDay, mdHm, mdOfDay, startSource, endSource, t2ms } from '../../api/rules';
import type { OdoSource, Trip } from '../../api/types';
import { MSG } from '../../messages';
import './flow.css';

/**
 * 가운뎃점으로 잇는 한 줄. 빈 조각은 빼고, 줄이 바뀌어도 점으로 시작하는 줄이 생기지 않는다(v2.css .dotlist).
 * 조각이 하나도 없으면 그리지 않는다. 문장 안에 직접 ' · '를 적지 말고 이 부품을 쓴다.
 */
export function DotList({ items, className }: { items: ReactNode[]; className?: string }) {
  const shown = items.filter((x) => x != null && x !== false && x !== '');
  if (shown.length === 0) return null;
  return (
    <span className={className ? `dotlist ${className}` : 'dotlist'}>
      <span className="dotlist-in">
        {shown.map((x, i) => (
          <span key={i}>{x}</span>
        ))}
      </span>
    </span>
  );
}

/** 목록 행·카드 안의 작은 "읽는 중"(목업 v2-driver 09b, 홈 목록 줄). 칸 자리 표시는 OdoField pending */
export function ReadingInline({ label = MSG.CAP_04 }: { label?: string }) {
  return (
    <span className="reading-inline" role="status">
      <span className="spinner" aria-hidden="true" />
      {label}
    </span>
  );
}

/** 운행의 출발·도착 사진 판독 상태. 목록 행에서 숫자 대신 무엇을 보일지 정할 때 */
export function readingStateOf(t: Pick<Trip, 'startReading' | 'endReading'>): 'pending' | 'failed' | null {
  if (t.startReading === 'pending' || t.endReading === 'pending') return 'pending';
  if (t.startReading === 'failed' || t.endReading === 'failed') return 'failed';
  return null;
}

/** 출처 글자(V2_SRC). 빈 값이면 '' */
export function sourceText(src: OdoSource | '' | null | undefined): string {
  return src ? MSG.V2_SRC[src] ?? '' : '';
}

/**
 * 값 옆 출처 배지(목업 v2-admin 02: badge-neutral "이어받음", "사진", "직접 입력", "다음 운행 출발값", "담당자", "구간 거리").
 * 출처는 색으로 나누지 않는다(모두 neutral, 글자가 뜻).
 */
export function SourceBadge({ source }: { source: OdoSource | '' | null | undefined }) {
  const text = sourceText(source);
  if (!text) return null;
  return <span className="badge badge-neutral">{text}</span>;
}

/** 운행의 출발값·도착값 출처(예전 운행도 domain 메서드와 같은 규칙으로 채움) */
export function tripSources(t: Trip): { start: OdoSource | ''; end: OdoSource | '' } {
  return { start: startSource(t), end: endSource(t) };
}

/** 출발과 도착이 다른 날(KST)인가 */
export function isMultiDay(startedAt: string, endedAt: string | null | undefined): boolean {
  if (!endedAt) return false;
  const s = t2ms(startedAt);
  const e = t2ms(endedAt);
  return Number.isFinite(s) && Number.isFinite(e) && kstDay(s) !== kstDay(e);
}

/** 며칠짜리 운행의 일시 글자(엑셀·aria용). "12/16 08:30 ~ 12/17 08:40", 같은 날이면 "12/16 08:30~11:40" */
export function periodText(startedAt: string, endedAt: string | null | undefined): string {
  if (!endedAt) return mdHm(startedAt);
  return isMultiDay(startedAt, endedAt) ? `${mdHm(startedAt)} ~ ${mdHm(endedAt)}` : `${mdHm(startedAt)}~${hm(endedAt)}`;
}

/**
 * 운행 일시. 조각("12/16 08:30")마다 줄바꿈 금지(.nw).
 * - inline(기본, 운전자 목록 meta): 하루짜리 "12/15 09:10", 며칠짜리 "12/16 08:30 ~ 12/17 08:40"
 * - stacked(관리자 표의 일시 칸): 둘째 줄에 "~ 12/17 19:10". 운행 중이면 returnDate를 주면 "돌아오는 날 12/18"
 * showEnd: 하루짜리도 도착 시각을 붙임("12/15 09:10~11:40")
 */
export function TripPeriod({
  startedAt,
  endedAt,
  returnDate,
  layout = 'inline',
  showEnd = false,
}: {
  startedAt: string;
  endedAt: string | null | undefined;
  returnDate?: string | null;
  layout?: 'inline' | 'stacked';
  showEnd?: boolean;
}) {
  const multi = isMultiDay(startedAt, endedAt);
  const start = <span className="nw">{mdHm(startedAt)}</span>;
  let rest: ReactNode = null;
  if (endedAt && multi) {
    rest =
      layout === 'stacked' ? (
        <span className="cell-line trip-period-line nw">~ {mdHm(endedAt)}</span>
      ) : (
        <>
          {' ~ '}
          <span className="nw">{mdHm(endedAt)}</span>
        </>
      );
  } else if (endedAt && showEnd) {
    rest = <span className="nw">~{hm(endedAt)}</span>;
  } else if (!endedAt && returnDate) {
    const md = mdOfDay(returnDate);
    rest = layout === 'stacked' ? <span className="cell-line trip-period-line nw">돌아오는 날 {md}</span> : <> · <span className="nw">돌아오는 날 {md}</span></>;
  }
  return (
    <span className="trip-period">
      {start}
      {rest}
    </span>
  );
}

/** 운행이 며칠에 걸쳤는지(KST 날짜 기준, 최소 1). 화면 표기용. 판정의 운행 일수(24시간 단위)는 rules.tripDays */
export function calendarDays(startedAt: string, endedAt: string | null | undefined): number {
  if (!endedAt) return 1;
  const s = dayStartMs(kstDay(t2ms(startedAt)));
  const e = dayStartMs(kstDay(t2ms(endedAt)));
  return Math.max(1, Math.round((e - s) / 86_400_000) + 1);
}

/**
 * 목록 행의 정리 상태 표시(목업 v2-admin 01 "정리 전", 운전자 목록의 보완).
 * - 다음 출발값으로 닫혀 보완 전: "보완 전"
 * - 정리 전(도착지·값이 빔): "정리 전"
 * 그 밖에는 아무것도 그리지 않는다. 색은 neutral(글자가 뜻, 판정 배지와 섞이지 않게)
 */
export function OrganizeMark({ trip }: { trip: Pick<Trip, 'organizeStatus' | 'needsSupplement'> }) {
  if (trip.needsSupplement) return <span className="badge badge-neutral">{MSG.V2M_06}</span>;
  if (trip.organizeStatus === 'pending') return <span className="badge badge-neutral">{MSG.V2M_05}</span>;
  return null;
}

/** 홈·정리 목록 줄의 보조 글자: "12/17 도착 · 도착지 없음"(목업 v2-driver 01) */
export function tidyRowText(t: Pick<Trip, 'endedAt' | 'destination' | 'startedAt'>): string {
  const when = t.endedAt ? `${mdHm(t.endedAt).split(' ')[0]} 도착` : `${mdHm(t.startedAt).split(' ')[0]} 출발`;
  return t.destination?.trim() ? `${when} · ${t.destination}` : `${when} · ${MSG.V2M_04}`;
}
