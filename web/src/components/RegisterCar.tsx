import { useState } from 'react';
import { ApiError, createPersonalVehicle, errorMessage } from '../api/client';
import type { Vehicle } from '../api/types';
import { MSG } from '../messages';
import { Button } from './ui';

/** 내 차(개인차량) 등록: 차량번호 + 차종. 형식·중복 오류는 칸 아래에 바로 보여 준다 */
export function RegisterCar({ employeeId, onDone, onCancel }: { employeeId: string; onDone: (v: Vehicle) => void; onCancel: () => void }) {
  const [plateNo, setPlateNo] = useState('');
  const [model, setModel] = useState('');
  const [plateError, setPlateError] = useState('');
  const [modelError, setModelError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const p = plateNo.replace(/\s+/g, '');
    const pe = !p ? MSG.FLD_01('차량번호를') : '';
    const me = !model.trim() ? MSG.FLD_01('차종을') : '';
    setPlateError(pe);
    setModelError(me);
    setError('');
    if (pe || me || busy) return;
    setBusy(true);
    try {
      onDone(await createPersonalVehicle({ employeeId, plateNo: p, model: model.trim() }));
    } catch (err) {
      const msg = errorMessage(err, 'save');
      if (err instanceof ApiError && (err.code === 'PLATE_INVALID' || err.code === 'PLATE_EXISTS' || err.field === 'plateNo')) setPlateError(msg);
      else if (err instanceof ApiError && err.field === 'model') setModelError(msg);
      else setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="register-car" role="group" aria-labelledby="reg-title">
      <p className="choice-title" id="reg-title">내 차 등록</p>
      <div className="field">
        <label htmlFor="reg-plate">차량번호</label>
        <input
          id="reg-plate"
          className="input"
          value={plateNo}
          onChange={(e) => setPlateNo(e.target.value)}
          placeholder="예: 12가3456"
          autoComplete="off"
          aria-invalid={!!plateError}
          autoFocus
        />
        {plateError && <p className="field-error">{plateError}</p>}
      </div>
      <div className="field">
        <label htmlFor="reg-model">차종</label>
        <input id="reg-model" className="input" value={model} onChange={(e) => setModel(e.target.value)} placeholder="예: 아반떼" aria-invalid={!!modelError} />
        {modelError && <p className="field-error">{modelError}</p>}
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="row register-car-actions">
        <Button variant="primary" onClick={submit} disabled={busy}>
          {busy ? '등록 중' : '등록'}
        </Button>
        <button type="button" className="btn-link" onClick={onCancel} disabled={busy}>
          취소
        </button>
      </div>
    </div>
  );
}
