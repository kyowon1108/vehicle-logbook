// 직원 화면(홈·출발·도착·내 기록·예약·개인차량)이 같이 쓰는 차 그림(web/public/cars). 그림이 없는 차종은 그림 자리에 차종 글자.
import { useState } from 'react';
import type { VehicleCategory } from '../api/types';
import { carPhotos } from './VehicleBlock';
import './CarImg.css';

/** sm: 목록 줄(56×42), lg: 홈·운행 중 차 머리(120×90) */
export function CarImg({ model, category, size = 'sm' }: { model: string; category?: VehicleCategory; size?: 'sm' | 'lg' }) {
  const src = carPhotos(model, category)[0];
  const [failed, setFailed] = useState<string | null>(null);
  const cls = `car-img${size === 'lg' ? ' lg' : ''}`;
  if (!src || failed === src) {
    return (
      <span className={`${cls} txt`} aria-hidden="true">
        {model}
      </span>
    );
  }
  return <img className={cls} src={src} alt="" onError={() => setFailed(src)} />;
}
