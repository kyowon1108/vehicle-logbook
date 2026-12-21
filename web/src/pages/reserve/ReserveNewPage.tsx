// 새 예약 · 예약 변경(/reserve/new, 변경은 ?edit=<예약 ID>). 목업 m8b-reserve-new(휴대폰), w3-reserve-new(사원용 PC 창).
// 휴대폰은 화면 하나, 1024px 이상은 예약 표 위에 창. 주소 ?car= &date= 로 차·날짜를 미리 고를 수 있다.
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { DriverShell } from '../../components/DriverShell';
import { useIsWide } from '../../components/WmParts';
import { ReserveFormMobile } from './ReserveForm';
import { ReserveListScreen } from './ReserveListPage';
import { currentEmployee, withMock } from './reserveHelpers';

export function ReserveNewPage() {
  const employee = currentEmployee();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const wide = useIsWide();
  if (!employee) return <Navigate to={withMock('/login')} replace />;
  const editId = params.get('edit');
  const car = params.get('car');
  const date = params.get('date');
  if (wide) return <ReserveListScreen employee={employee} modal={{ editId, car, date }} />;
  return (
    <DriverShell className="wm-page wm-has-bar wm-fit wm-compact">
      <ReserveFormMobile
        key={editId ?? 'new'}
        employee={employee}
        editId={editId}
        initialCar={car}
        initialDate={date}
        onClose={() => navigate(withMock('/reserve'))}
        onDone={(toast) => navigate(withMock('/reserve'), { state: { toast } })}
      />
    </DriverShell>
  );
}
