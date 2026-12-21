// 개인차량 출발·도착 화면 조각(목업 m9-personal, m9b-personal-cost). 출발·도착 페이지(driver/StartPage·EndPage)가 불러 붙인다.
// - PersonalStartHead: 차 그림 + 차종 / "번호 · 개인"
// - PersonalRouteLink: "자주 가는 구간 선택"(→ /driver/personal, 구간 기록 보조 길)
// - PersonalCostStep: 유류비 = 주행거리 × km당 단가(자동) + 통행료 · 주차비 입력 + 합계. 저장은 부르는 쪽(endTrip의 tollCost·parkingCost)
import { CarImg } from '../../components/CarImg';
import { Link } from 'react-router-dom';
import type { Vehicle } from '../../api/types';
import '../../components/EmployeeShell.css';
import { MSG } from '../../messages';
import { digits, withMock, won } from './common';

const W = MSG.WM;

export function PersonalStartHead({ vehicle }: { vehicle: Pick<Vehicle, 'model' | 'plateNo' | 'category'> }) {
  return (
    <div className="wm-car-head">
      <CarImg model={vehicle.model} category={vehicle.category} />
      <p>
        <b>{vehicle.model}</b>
        <span className="wm-num">
          {vehicle.plateNo} · {W.personalTag}
        </span>
      </p>
    </div>
  );
}

export function PersonalRouteLink() {
  return (
    <div style={{ marginTop: 16, textAlign: 'center' }}>
      <Link to={withMock('/driver/personal')} className="wm-btn-text">
        {W.routePick}
      </Link>
    </div>
  );
}

/** 유류비(원): 주행거리 × km당 단가, 원 단위 반올림 */
export function personalFuelCost(distanceKm: number | null | undefined, ratePerKm: number | null | undefined): number {
  if (distanceKm == null || ratePerKm == null || distanceKm < 0) return 0;
  return Math.round(distanceKm * ratePerKm);
}

/** 통행료·주차비 칸 글자 → 숫자(빈칸은 0) */
export const wonValue = (text: string) => (text.trim() === '' ? 0 : Number(digits(text)) || 0);

export interface PersonalCostStepProps {
  distanceKm: number | null;
  ratePerKm: number | null;
  /** 칸 글자(숫자만, 쉼표 없이) */
  toll: string;
  parking: string;
  onToll: (v: string) => void;
  onParking: (v: string) => void;
  /** 질문 줄을 그리지 않으려면 false(부르는 쪽이 머리를 그릴 때) */
  showQuestion?: boolean;
  /** 일비(정산서 M열). 넘기면 칸을 그리고 합계에 더한다 */
  daily?: string;
  onDaily?: (v: string) => void;
}

export function PersonalCostStep({ distanceKm, ratePerKm, toll, parking, onToll, onParking, showQuestion = true, daily, onDaily }: PersonalCostStepProps) {
  const fuel = personalFuelCost(distanceKm, ratePerKm);
  const total = fuel + wonValue(toll) + wonValue(parking) + (daily != null ? wonValue(daily) : 0);
  const money = (v: string) => (v === '' ? '' : Number(v).toLocaleString('ko-KR'));
  return (
    <div>
      {showQuestion && <p className="wm-q">{W.costQuestion}</p>}
      <div className="wm-panel">
        <div className="wm-sum">
          <span className="k">{W.fuelCost}</span>
          <span className="v">
            {won(fuel)}
            {distanceKm != null && ratePerKm != null && <span className="wm-calc">{W.calc(distanceKm, ratePerKm)}</span>}
          </span>
        </div>
      </div>
      <div style={{ marginTop: 16 }}>
        <div className="wm-field">
          <label htmlFor="pc-toll">{W.toll}</label>
          <div className="wm-unit-wrap">
            <input id="pc-toll" className="wm-input wm-num" inputMode="numeric" autoComplete="off" value={money(toll)} onChange={(e) => onToll(digits(e.target.value))} />
            <span className="wm-unit" aria-hidden="true">
              {W.wonUnit}
            </span>
          </div>
        </div>
        <div className="wm-field">
          <label htmlFor="pc-parking">{W.parking}</label>
          <div className="wm-unit-wrap">
            <input id="pc-parking" className="wm-input wm-num" inputMode="numeric" autoComplete="off" value={money(parking)} onChange={(e) => onParking(digits(e.target.value))} />
            <span className="wm-unit" aria-hidden="true">
              {W.wonUnit}
            </span>
          </div>
        </div>
        {daily != null && onDaily && (
          <div className="wm-field">
            <label htmlFor="pc-daily">{MSG.DM.daily}</label>
            <div className="wm-unit-wrap">
              <input id="pc-daily" className="wm-input wm-num" inputMode="numeric" autoComplete="off" value={money(daily)} onChange={(e) => onDaily(digits(e.target.value))} />
              <span className="wm-unit" aria-hidden="true">
                {W.wonUnit}
              </span>
            </div>
          </div>
        )}
      </div>
      <div className="wm-panel" style={{ marginTop: 16 }}>
        <div className="wm-sum">
          <span className="k">{W.total}</span>
          <span className="v" aria-live="polite">
            {won(total)}
          </span>
        </div>
      </div>
    </div>
  );
}
