// 운전자 핵심 화면(홈·차 선택·출발·도착·미입력 기록)이 함께 쓰는 도우미.
import { Camera, Images } from 'lucide-react';
import { useRef, useState } from 'react';
import { USE_FIXTURES, badRequestText, isApiError, stateCodeMessage } from '../../api/client';
import { lastEmployee, loadDraft } from '../../api/draft';
import type { Employee, ItemError } from '../../api/types';
import { useIsPhone } from '../../components/useMedia';
import { MSG } from '../../messages';
import { DmSheet } from './dm';

/** 지금 운전자(기기에 기억한 사람). 없으면 null(차 고르기에서 고른다) */
export function currentEmployee(): Employee | null {
  return loadDraft().employee ?? lastEmployee();
}

/**
 * 가짜 데이터 모드에서 주소의 ?mock= 갈래를 다음 화면에도 이어 붙인다(갈래는 부를 때마다 주소에서 읽는다).
 * 실제 서버 모드에서는 path 그대로.
 */
export function withMock(path: string): string {
  if (!USE_FIXTURES || typeof window === 'undefined') return path;
  const mock = new URLSearchParams(window.location.search).get('mock');
  if (!mock) return path;
  return `${path}${path.includes('?') ? '&' : '?'}mock=${encodeURIComponent(mock)}`;
}

/** 사진 파일인가(FLD-07). HEIC는 형식이 비어 오는 기기가 있어 이름으로도 본다 */
export function isImageFile(f: File): boolean {
  return f.type.startsWith('image/') || /\.(hei[cf]|jpe?g|png|webp)$/i.test(f.name);
}

/**
 * 사진 고르기 입력 두 개(카메라 바로 / 앨범).
 * - 휴대폰: openCamera는 고르기 시트를 연다([사진 찍기] 카메라 바로 · [앨범에서 고르기] 이미 찍은 사진).
 *   capture 입력만 열면 안드로이드는 카메라만 떠서 앨범 사진(제공된 계기판 사진 등)을 고를 수 없다.
 * - 데스크톱: openCamera가 바로 파일 고르기.
 * 시트와 입력은 inputs에 같이 들어 있으니 화면은 inputs를 한 번 그리면 된다.
 * 앨범 사진도 같은 onPick으로 가고, 올릴 때 원본 EXIF 촬영 시각을 읽어 보낸다(api/flow uploadOriginalOdoPhoto).
 */
export function usePhotoInputs(onPick: (f: File) => void) {
  const isPhone = useIsPhone();
  const [sheet, setSheet] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    setSheet(false);
    if (f) onPick(f);
  };
  const openFrom = (which: 'camera' | 'album') => {
    // 시트를 먼저 닫으면 포커스 되돌리기가 입력 열기를 막는 기기가 있어, 고른 뒤(pick)에 닫는다
    (which === 'camera' ? camera : album).current?.click();
  };
  const inputs = (
    <>
      <input ref={camera} className="sr-only" type="file" accept="image/*" capture="environment" onChange={pick} tabIndex={-1} aria-hidden="true" />
      <input ref={album} className="sr-only" type="file" accept="image/*" onChange={pick} tabIndex={-1} aria-hidden="true" />
      {sheet && (
        <DmSheet title={MSG.DM.photoSheetTitle} onClose={() => setSheet(false)}>
          <div className="dm-stack">
            <button type="button" className="dm-btn dm-btn-sec dm-btn-block" onClick={() => openFrom('camera')}>
              <Camera size={22} strokeWidth={1.75} aria-hidden="true" />
              {MSG.DM.takePhoto}
            </button>
            <button type="button" className="dm-btn dm-btn-sec dm-btn-block" onClick={() => openFrom('album')}>
              <Images size={22} strokeWidth={1.75} aria-hidden="true" />
              {MSG.DM.pickAlbumOne}
            </button>
          </div>
          <div className="dm-center" style={{ marginTop: 8 }}>
            <button type="button" className="dm-btn-text muted" onClick={() => setSheet(false)}>
              {MSG.DM.close}
            </button>
          </div>
        </DmSheet>
      )}
    </>
  );
  return {
    inputs,
    isPhone,
    /** 휴대폰은 고르기 시트, 데스크톱은 파일 고르기 */
    openCamera: () => (isPhone ? setSheet(true) : album.current?.click()),
    openAlbum: () => album.current?.click(),
  };
}

/** 저장 오류 중 사진 칸 오류는 R-51 문구로(“계기판 사진을 입력해 주세요” 대신) */
export function photoFieldError(err: unknown): string | null {
  if (isApiError(err) && (err.field === 'startPhotoId' || err.field === 'endPhotoId' || err.field === 'photo')) return MSG.V2C_12;
  return null;
}

/** 정리 저장의 건별 오류 → 화면 문구(서버 message는 그대로 띄우지 않는다) */
export function itemErrorText(e: ItemError | undefined, ctx: { start: number | null; end: number | null }): string {
  switch (e?.code) {
    case 'ODO_NOT_INCREASING':
      return ctx.start != null && ctx.end != null ? MSG.VAL_01(ctx.end, ctx.start) : MSG.ERR_01;
    case 'STOPS_LIMIT':
      return MSG.V2_30;
    case 'TRIP_CHANGED':
      return MSG.V2_48;
    case 'VALIDATION':
    case 'BAD_REQUEST':
      return badRequestText(e.field, e.message);
    case 'TIME_REVERSED':
      return MSG.VAL_02;
    case 'TIME_IN_FUTURE':
      return MSG.TIME_IN_FUTURE;
    default:
      return stateCodeMessage(e?.code) ?? MSG.ERR_01;
  }
}
