// 운전자 찾기 창(목업 a7): 차량번호(하나, 필수)와 일시로 그 시각에 그 차를 운전한 사람을 찾는다.
// 덮는 운행이 없으면 "그 시각의 운행 기록이 없습니다"와 그 차의 바로 앞·뒤 운행을 보여 준다.
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage, listVehicles } from '../../api/client';
import { getWhoDrove, kstDay } from '../../api/flow';
import type { Vehicle, WhoDroveResult, WhoDroveTrip } from '../../api/types';
import { VehiclePicker } from '../../components/admin';
import { DateInput, isValidYmd } from '../../components/DateInput';
import { TIME_RE, TimeInput } from '../../components/TimeInput';
import { Button } from '../../components/ui';
import { fmtRouteDisplay, kstPartsOf } from '../../format';
import { fmtGridDateTime, fmtGridPeriod } from '../../components/admin';
import { MSG } from '../../messages';
import { AdminDialog } from './AdminDialog';

const W = MSG.WS_WHO;

/** "12.09(수) 12:00 ~ 13:30"(관리자 표 날짜와 같은 두 자리) */
function tripPeriod(t: WhoDroveTrip): string {
  return t.endAt ? fmtGridPeriod(t.startAt, t.endAt) : `${fmtGridDateTime(t.startAt)} ~ ${W.inUse}`;
}

function Person({ t }: { t: WhoDroveTrip }) {
  return (
    <>
      <b>{t.employeeName}</b> {t.department}
    </>
  );
}

export function WhoDroveModal({
  onClose,
}: {
  /** 예전 호출과 맞추려고 받기만 한다(차량 목록은 창이 직접 읽는다) */
  vehicles?: Vehicle[];
  defaultDate?: string;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [cars, setCars] = useState<Vehicle[]>([]);
  const [carId, setCarId] = useState('');
  const [day, setDay] = useState(() => kstDay(Date.now()));
  const [time, setTime] = useState(() => kstPartsOf(Date.now())?.hhmm ?? '09:00');
  const [result, setResult] = useState<WhoDroveResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [carErr, setCarErr] = useState<string | null>(null);
  const [atErr, setAtErr] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  useEffect(() => {
    listVehicles()
      // 배차 현황·운행 기록(법인)과 같은 차 목록: 지우지 않은 법인차만(개인차는 회사 차가 아니라 운전자를 찾을 일이 없다)
      .then((vs) => setCars(vs.filter((v) => !v.deletedAt && v.kind === 'corporate')))
      .catch(() => setLoadErr(MSG.ERR_02));
  }, []);

  const open = (tripId: string) => {
    onClose();
    navigate(`/admin/trips/${tripId}`);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const car = cars.find((v) => v.id === carId);
    const okAt = isValidYmd(day) && TIME_RE.test(time);
    setCarErr(car ? null : W.needPlate);
    setAtErr(okAt ? null : W.badAt);
    if (!car || !okAt) return;
    setLoading(true);
    setLoadErr(null);
    try {
      setResult(await getWhoDrove({ plate: car.plateNo, at: `${day}T${time}` }));
    } catch (err) {
      setLoadErr(errorMessage(err, 'load'));
    } finally {
      setLoading(false);
    }
  };

  const covering = result ? result.trips.filter((t) => t.match === 'covering') : [];
  const sides = result ? ([result.before, result.after].filter(Boolean) as WhoDroveTrip[]) : [];

  return (
    <AdminDialog title={W.title} width={640} onClose={onClose}>
      <form className="wsd-form wsd-who" onSubmit={submit} noValidate>
        <div className="wsd-label">
          <span id="wsd-who-car">{W.plate}</span>
          <VehiclePicker
            vehicles={cars.map((v) => ({ id: v.id, model: v.model, plateNo: v.plateNo }))}
            value={carId}
            onChange={(id) => {
              setCarId(id);
              setCarErr(null);
            }}
            allowAll={false}
            ariaLabel={W.plate}
            width={220}
          />
          {carErr && <span className="wsd-err">{carErr}</span>}
        </div>
        <div className="wsd-label">
          <label htmlFor="wsd-who-day">{W.date}</label>
          <DateInput id="wsd-who-day" value={day} ariaLabel={W.date} required invalid={Boolean(atErr) && !isValidYmd(day)} onChange={setDay} />
        </div>
        <div className="wsd-label">
          <label htmlFor="wsd-who-time">{W.time}</label>
          <TimeInput id="wsd-who-time" value={time} invalid={Boolean(atErr) && !TIME_RE.test(time)} onChange={setTime} />
        </div>
        <Button type="submit" variant="primary" disabled={loading}>
          {W.find}
        </Button>
        {atErr && <span className="wsd-err wsd-who-err">{atErr}</span>}
      </form>

      {loadErr && (
        <p className="wsd-err" role="alert" style={{ marginTop: 16 }}>
          {loadErr}
        </p>
      )}

      {result &&
        covering.map((t) => {
          const route = fmtRouteDisplay(t.origin, t.destination, null, { isOpen: !t.endAt });
          return (
            <div key={t.tripId}>
              <table className="wsd-kv">
                <tbody>
                  <tr>
                    <th scope="row">{W.driver}</th>
                    <td>
                      <Person t={t} />
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">{MSG.WS_GRID.colModel}</th>
                    <td>
                      <b>{t.model ?? result.vehicle?.model}</b>
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">{MSG.WS_GRID.colPlate}</th>
                    <td className="num">{t.plateNo ?? result.vehicle?.plateNo}</td>
                  </tr>
                  <tr>
                    <th scope="row">{W.trip}</th>
                    <td className="num">{tripPeriod(t)}</td>
                  </tr>
                  <tr>
                    <th scope="row">{W.route}</th>
                    <td>{route.text}</td>
                  </tr>
                </tbody>
              </table>
              <div className="wsd-foot">
                <Button onClick={() => open(t.tripId)}>{W.detail}</Button>
              </div>
            </div>
          );
        })}

      {result && covering.length === 0 && (
        <>
          <p className="wsd-none" role="status">
            {W.none}
          </p>
          {sides.length > 0 && (
            <table className="wsd-kv wsd-side">
              <tbody>
                {sides.map((t) => (
                  <tr key={t.match}>
                    <th scope="row">{t.match === 'before' ? W.before : W.after}</th>
                    <td>
                      <Person t={t} />
                    </td>
                    <td className="num">{tripPeriod(t)}</td>
                    <td className="act">
                      <button type="button" className="wsd-cellbtn" onClick={() => open(t.tripId)}>
                        {W.detail}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </AdminDialog>
  );
}
