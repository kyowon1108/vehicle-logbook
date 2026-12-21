// 개인차량 등록(/driver/personal/register). 목업 m9c-personal-register: 차종 · 차량번호 → [등록].
// 등록하면 그 차로 출발 화면(/driver/start?car=<id>)으로 간다. 차 고르기의 "개인차량" 묶음에서 들어온다.
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { createPersonalVehicle, errorMessage, isApiError } from '../../api/client';
import type { Employee } from '../../api/types';
import { DriverShell } from '../../components/DriverShell';
import { WmAppBar } from '../../components/WmParts';
import { MSG } from '../../messages';
import { currentEmployee, withMock } from './common';

const W = MSG.WM;

export function PersonalRegisterPage() {
  const who = currentEmployee();
  if (!who) return <Navigate to={withMock('/login')} replace />;
  return <PersonalRegisterScreen who={who} />;
}

function PersonalRegisterScreen({ who }: { who: Employee }) {
  const navigate = useNavigate();
  const [model, setModel] = useState('');
  const [plate, setPlate] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState<{ model?: string; plateNo?: string }>({});
  const [error, setError] = useState('');
  const canSubmit = model.trim() !== '' && plate.trim() !== '' && !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    setFieldError({});
    try {
      const v = await createPersonalVehicle({ employeeId: who.id, model: model.trim(), plateNo: plate });
      navigate(withMock(`/driver/start?car=${encodeURIComponent(v.id)}`), { replace: true });
    } catch (err) {
      const text = errorMessage(err, 'save');
      if (isApiError(err) && (err.field === 'plateNo' || err.field === 'model')) setFieldError({ [err.field]: text });
      else setError(text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DriverShell className="wm-page wm-has-bar">
      <WmAppBar title={W.registerTitle} />
      <form
        style={{ marginTop: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="wm-field">
          <label htmlFor="pr-model">{W.model}</label>
          <input id="pr-model" className="wm-input" value={model} maxLength={30} autoComplete="off" onChange={(e) => setModel(e.target.value)} aria-invalid={!!fieldError.model || undefined} aria-describedby={fieldError.model ? 'pr-model-err' : undefined} />
          {fieldError.model && (
            <p id="pr-model-err" className="wm-err">
              {fieldError.model}
            </p>
          )}
        </div>
        <div className="wm-field">
          <label htmlFor="pr-plate">{W.plate}</label>
          <input id="pr-plate" className="wm-input wm-num" value={plate} maxLength={12} autoComplete="off" onChange={(e) => setPlate(e.target.value)} aria-invalid={!!fieldError.plateNo || undefined} aria-describedby={fieldError.plateNo ? 'pr-plate-err' : undefined} />
          {fieldError.plateNo && (
            <p id="pr-plate-err" className="wm-err">
              {fieldError.plateNo}
            </p>
          )}
        </div>
        {error && (
          <p className="wm-notice danger" role="alert">
            {error}
          </p>
        )}
        <div className="wm-bar">
          <button type="submit" className="wm-btn wm-btn-primary wm-btn-block" disabled={!canSubmit} aria-busy={busy || undefined}>
            {W.register}
          </button>
        </div>
      </form>
    </DriverShell>
  );
}
