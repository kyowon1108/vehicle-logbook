/*
 * 쓰는 법: 표의 차량 칸은 <VehicleCell model="카니발" plateNo="34나5678" />로 적는다.
 * 차종 폭을 78px로 고정해 번호가 위아래 줄에서 한 줄로 선다. 표 칸 kind는 'vehicle'(왼쪽 정렬).
 */
import './GridTable.css';

export function VehicleCell({ model, plateNo }: { model: string; plateNo: string }) {
  return (
    <span className="vc" title={`${model} ${plateNo}`}>
      <span className="vc-m">{model}</span>
      <span className="vc-p">{plateNo}</span>
    </span>
  );
}
