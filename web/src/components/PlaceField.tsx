import { useState } from 'react';
import { currentPlace, GeoError, type Place } from '../api/geo';
import { MSG } from '../messages';

const GEO_MSG: Record<string, string> = {
  denied: MSG.LOC_02,
  unsupported: MSG.LOC_03,
  unavailable: MSG.LOC_03,
  timeout: MSG.LOC_04,
};

/** 출발지·도착지 입력칸. 오른쪽 "현재 위치"로 채우고, 채운 뒤에도 고칠 수 있다. */
export function PlaceField({
  id,
  label,
  value,
  onChange,
  onPlace,
  error,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  onPlace: (p: Place | null) => void;
  error?: string;
  hint?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [geoError, setGeoError] = useState('');
  const [geoHint, setGeoHint] = useState('');

  const locate = async () => {
    setBusy(true);
    setGeoError('');
    try {
      const p = await currentPlace();
      onChange(p.label);
      onPlace(p);
      setGeoHint(p.accuracyM > 200 ? MSG.LOC_05(p.accuracyM) : MSG.LOC_01);
    } catch (e) {
      setGeoError(GEO_MSG[e instanceof GeoError ? e.code : 'unavailable']);
    } finally {
      setBusy(false);
    }
  };

  const note = error || geoError;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="input-action">
        <input
          id={id}
          className="input"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            onPlace(null);
            setGeoHint('');
          }}
          aria-invalid={!!error}
          aria-describedby={`${id}-note`}
          autoComplete="off"
        />
        <button type="button" className="btn btn-secondary" onClick={locate} disabled={busy}>
          {busy ? '찾는 중' : '현재 위치'}
        </button>
      </div>
      <div id={`${id}-note`} aria-live="polite">
        {note ? <p className="field-error">{note}</p> : geoHint ? <p className="field-hint">{geoHint}</p> : hint ? <p className="field-hint">{hint}</p> : null}
      </div>
    </div>
  );
}
