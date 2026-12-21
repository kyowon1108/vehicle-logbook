import { useRef } from 'react';
import { Button } from './ui';
import { useIsPhone } from './useMedia';

/**
 * 사진 고르기. 고른 파일은 모두 같은 흐름(미리 보기 → 회전 → 확인)으로 간다.
 * - 휴대폰: 일부 안드로이드는 capture 없는 file 입력에 앨범만 보여 준다. 그래서 버튼 둘:
 *   주요 "사진 찍기"(capture="environment", 카메라 바로) + 보조 "앨범에서 고르기"(capture 없음).
 * - 데스크톱: "사진 선택" 하나.
 * retake면 조용한 글자 버튼 하나(휴대폰은 "다시 찍기", 데스크톱은 "다른 사진").
 * compact면 휴대폰에서도 두 버튼을 보조 크기로 가로에 둔다(영수증처럼 폼 안에 들어갈 때).
 */
export function PhotoPicker({
  onPick,
  disabled,
  retake,
  label = '사진 선택',
  variant = 'primary',
  block = true,
  compact = false,
}: {
  onPick: (file: File) => void;
  disabled?: boolean;
  retake?: boolean;
  /** 데스크톱 버튼 글자 */
  label?: string;
  variant?: 'primary' | 'secondary';
  block?: boolean;
  compact?: boolean;
}) {
  const isPhone = useIsPhone();
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) onPick(f);
  };
  const inputs = (
    <>
      <input ref={camera} className="sr-only" type="file" accept="image/*" capture="environment" onChange={pick} tabIndex={-1} aria-hidden="true" />
      <input ref={album} className="sr-only" type="file" accept="image/*" onChange={pick} tabIndex={-1} aria-hidden="true" />
    </>
  );

  if (retake) {
    return (
      <>
        {inputs}
        <button type="button" className="btn-link" disabled={disabled} onClick={() => (isPhone ? camera : album).current?.click()}>
          {isPhone ? '다시 찍기' : '다른 사진'}
        </button>
        {isPhone && (
          <button type="button" className="btn-link" disabled={disabled} onClick={() => album.current?.click()}>
            앨범에서 고르기
          </button>
        )}
      </>
    );
  }

  if (isPhone) {
    return (
      <>
        {inputs}
        <div className={compact ? 'photo-pick-row' : 'photo-pick-stack'}>
          <Button variant={compact ? 'secondary' : variant} block={!compact} disabled={disabled} onClick={() => camera.current?.click()}>
            사진 찍기
          </Button>
          <Button variant="secondary" block={!compact} disabled={disabled} onClick={() => album.current?.click()}>
            앨범에서 고르기
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      {inputs}
      <Button variant={variant} block={block} disabled={disabled} onClick={() => album.current?.click()}>
        {label}
      </Button>
    </>
  );
}
