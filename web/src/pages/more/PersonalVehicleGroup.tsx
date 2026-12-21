// 차 고르기 화면의 "개인차량" 묶음(목업 m2-select 아래쪽). 차 고르기 본체(driver/SelectPage)가 불러 붙인다.
// 등록한 내 차를 라디오 줄로, 맨 아래 [+ 개인차량 등록](→ /driver/personal/register).
import { CarImg } from '../../components/CarImg';
import { Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { Vehicle } from '../../api/types';
import '../../components/EmployeeShell.css';
import { WmCarName } from '../../components/WmParts';
import { MSG } from '../../messages';
import { withMock } from './common';

const W = MSG.WM;

export interface PersonalVehicleGroupProps {
  /** 이 사람의 개인차량(kind === 'personal', 삭제 안 된 것) */
  vehicles: Vehicle[];
  selectedId?: string | null;
  onSelect: (v: Vehicle) => void;
  /** 없으면 등록 화면으로 간다 */
  onRegister?: () => void;
}

export function PersonalVehicleGroup({ vehicles, selectedId, onSelect, onRegister }: PersonalVehicleGroupProps) {
  const navigate = useNavigate();
  const register = onRegister ?? (() => navigate(withMock('/driver/personal/register')));
  return (
    <section aria-labelledby="pvg-title">
      <p className="wm-group-k" id="pvg-title">
        {W.personalGroup}
      </p>
      <div className="wm-panel" role="radiogroup" aria-labelledby="pvg-title">
        {vehicles.map((v) => {
          const on = v.id === selectedId;
          return (
            <button key={v.id} type="button" role="radio" aria-checked={on} className={`wm-li${on ? ' sel' : ''}`} onClick={() => onSelect(v)}>
              <span className={`wm-radio${on ? ' on' : ''}`} aria-hidden="true" />
              <CarImg model={v.model} category={v.category} />
              <span className="wm-li-main">
                <span className="wm-l1">
                  <WmCarName model={v.model} plate={v.plateNo} />
                </span>
              </span>
            </button>
          );
        })}
        <div className="wm-li">
          <button type="button" className="wm-btn-text" style={{ marginLeft: -8, gap: 6 }} onClick={register}>
            <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
            {W.addPersonal}
          </button>
        </div>
      </div>
    </section>
  );
}
