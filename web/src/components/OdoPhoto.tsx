import { useState, type CSSProperties } from 'react';
import './OdoPhoto.css';

/**
 * 계기판 사진(17-final-scope §2.3: 사진 위에는 아무것도 그리지 않는다).
 * 부모(.photo 등)의 크기 안에 사진 비율 그대로 맞춰 넣고, rotate는 보기만 돌리는 각도다.
 */
export function OdoPhoto({
  src,
  alt,
  rotate = 0,
  onError,
}: {
  src: string;
  alt: string;
  rotate?: number;
  onError?: () => void;
}) {
  const [ratio, setRatio] = useState(4 / 3);
  const turned = ((rotate % 360) + 360) % 180 === 90;
  const style = { '--odo-ar': ratio, transform: rotate ? `rotate(${rotate}deg)` : undefined } as CSSProperties;
  return (
    <div className="odo-photo">
      <div className={`odo-photo-frame${turned ? ' is-turned' : ''}`} style={style}>
        <img
          src={src}
          alt={alt}
          onLoad={(e) => {
            const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
            if (w > 0 && h > 0) setRatio(w / h);
          }}
          onError={onError}
        />
      </div>
    </div>
  );
}
