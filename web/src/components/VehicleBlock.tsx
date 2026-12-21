import { useState, type ReactNode } from 'react';
import type { Vehicle, VehicleCategory } from '../api/types';

/**
 * 차종 → 그림 파일 이름(web/public/cars/<이름>.jpg). ERP 차량(G90·GV80·G80·K8·투싼·쏘렌토·스타리아·포터3) 포함.
 * 파일을 불러오지 못하면 그림 없는 빈 칸.
 * 순서가 중요하다: 'GV80'이 'G80'보다, '그랜저'가 다른 이름보다 먼저 걸리도록 긴 이름을 앞에 둔다.
 */
const PHOTO: [string, string][] = [
  ['GV80', 'gv80'],
  ['G90', 'g90'],
  ['G80', 'g80'],
  ['카니발', 'carnival'],
  ['스타리아', 'staria'],
  ['K5', 'k5'],
  ['K8', 'k8'],
  ['아반떼', 'avante'],
  ['그랜저', 'grandeur'],
  ['쏘나타', 'sonata'],
  ['싼타페', 'santafe'],
  ['쏘렌토', 'sorento'],
  ['투싼', 'tucson'],
  ['레이', 'ray'],
  ['포터', 'porter'],
];

/** 차급별 기본 그림(ERP vehicle_type). 화물은 그림 없이 빈 칸 */
const CATEGORY_PHOTO: Partial<Record<VehicleCategory, string>> = {
  승용: 'grandeur',
  SUV: 'santafe',
  승합: 'carnival',
  경차: 'ray',
};

/** 차급을 모를 때(운행 기록 등) 차종 이름으로 짐작 */
export function guessCategory(model: string): VehicleCategory {
  if (/카니발|스타리아/.test(model)) return '승합';
  if (/포터|봉고/.test(model)) return '화물';
  if (/GV80|싼타페|쏘렌토|투싼|팰리세이드/.test(model)) return 'SUV';
  if (model.includes('레이')) return '경차';
  return '승용';
}

/** 그림 경로: 차종 그림, 모르는 차종이면 차급 기본 그림. 둘 다 없으면 빈 목록(빈 칸) */
export function carPhotos(model: string, category?: VehicleCategory): string[] {
  const own = PHOTO.find(([name]) => model.includes(name))?.[1];
  // 차급 기본 그림은 모르는 차종에만(화물은 빈 칸)
  const name = own ?? CATEGORY_PHOTO[category ?? guessCategory(model)];
  return name ? [`/cars/${name}.jpg`] : [];
}

/** @deprecated carPhotos를 쓴다 */
export function carPhoto(model: string): string | null {
  return carPhotos(model)[0] ?? null;
}

/** 차 그림. 후보를 차례로 불러 보고, 다 없으면 그림 없는 빈 칸(화물 등) */
export function CarImage({ model, category, className }: { model: string; category?: VehicleCategory; className: string }) {
  const list = carPhotos(model, category);
  const key = list.join('|');
  const [state, setState] = useState({ key, idx: 0 });
  const idx = state.key === key ? state.idx : 0;
  const src = list[idx];
  if (!src) return <span className={`${className} car-tile`} aria-hidden="true" />;
  return <img className={className} src={src} alt="" onError={() => setState({ key, idx: idx + 1 })} />;
}

/** 목록 행(ListRow) 왼쪽 그림: 차종 그림 작은 것. 그림이 없으면 빈 칸(ui-conventions 8.1) */
export function CarThumb({ model, category }: { model: string; category?: VehicleCategory }) {
  return <CarImage model={model} category={category} className="lrow-car" />;
}

/** 차량 한 대: 사진 + 차종 + 차량번호. 주행거리는 넣지 않는다(ui-conventions 13장) */
export function VehicleBlock({
  vehicle,
  hero = false,
  note,
  action,
}: {
  vehicle: Vehicle;
  hero?: boolean;
  note?: string;
  action?: ReactNode;
}) {
  if (hero) {
    return (
      <div className="stack-sm">
        <CarImage model={vehicle.model} category={vehicle.category} className="car-hero" />
        <div>
          <p className="t-section">{vehicle.model}</p>
          <p className="plate">{vehicle.plateNo}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="vehicle-row">
      <CarImage model={vehicle.model} category={vehicle.category} className="car-thumb" />
      <div className="vehicle-text">
        <span className="choice-title">{vehicle.model}</span>
        <span className="plate">{vehicle.plateNo}</span>
        {note && <span className="vehicle-note">{note}</span>}
      </div>
      {action}
    </div>
  );
}
