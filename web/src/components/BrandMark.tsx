import { useState } from 'react';
import { MSG } from '../messages';

const MARK_SRC = '/brand/mark.png';

/**
 * 브랜드 표시(로그인 화면 머리 · 관리자 왼쪽 메뉴 맨 위).
 * - 펼친 왼쪽 메뉴(240px): 마크 28px + '법인차량 운행일지' + 보조 글자 '관리자'
 * - 접힌 왼쪽 메뉴(72px): 그림만 32px (그림을 못 불러오면 짧은 글자만 남김)
 * - 그림을 못 불러오면 자리를 비우지 않고 숨긴다.
 */
export function BrandMark({ role = 'admin', compact = false }: { role?: 'admin' | 'driver'; compact?: boolean }) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <span className={`brand-mark${compact ? ' brand-mark-compact' : ''}${imgFailed ? ' is-no-img' : ''}`}>
      {!imgFailed && (
        <img
          className="brand-mark-img"
          src={MARK_SRC}
          alt=""
          onError={() => setImgFailed(true)}
        />
      )}
      <span className="brand-mark-text">
        <span className="brand-mark-title">{MSG.V2C_LABEL.appTitle}</span>
        {role === 'admin' && <span className="brand-mark-sub">관리자</span>}
      </span>
      {imgFailed && (
        <span className="brand-mark-fallback" aria-hidden="true">
          운행
          <br />
          일지
        </span>
      )}
    </span>
  );
}
