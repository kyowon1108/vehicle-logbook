// 설정 창(목업 a8): 출발 사진 [항상|조건부|최소] + 선택지 설명, 하루 장거리 기준, 정리 기한, 개인차량 유류 단가.
// 값을 바꿨을 때만 [저장]이 켜진다.
import { useEffect, useMemo, useState } from 'react';
import { ApiError, getAdminSettings, updateAdminSettings } from '../../api/client';
import { settingsWithDefaults } from '../../api/flow';
import type { AdminSettings, StartPhotoPolicy } from '../../api/types';
import { Button } from '../../components/ui';
import { km } from '../../format';
import { MSG } from '../../messages';
import { AdminDialog } from './AdminDialog';
import { formatCommaInput, parseNumberInput } from './parts';

const S = MSG.WS_SET;
const POLICIES: StartPhotoPolicy[] = ['always', 'conditional', 'minimal'];

type NumField = 'longTripDailyKm' | 'organizeDays' | 'fuelRatePerKm';

const R = MSG.V2A_SET;
const FIELDS: { key: NumField; label: string; obj: string; min: number; max: number | null }[] = [
  { key: 'longTripDailyKm', label: S.longKm, obj: R.dailyField, min: 100, max: 2000 },
  { key: 'organizeDays', label: S.organize, obj: R.organizeField, min: 1, max: 30 },
  { key: 'fuelRatePerKm', label: S.fuel, obj: R.fuelField, min: 1, max: null },
];

type Saved = { startPhotoPolicy: StartPhotoPolicy; conditionalHours: number } & Record<NumField, number>;

function pick(s: AdminSettings): Saved {
  const f = settingsWithDefaults(s);
  return {
    startPhotoPolicy: f.startPhotoPolicy,
    conditionalHours: f.conditionalHours,
    longTripDailyKm: f.longTripDailyKm,
    organizeDays: f.organizeDays,
    fuelRatePerKm: f.fuelRatePerKm,
  };
}

function check(f: (typeof FIELDS)[number], raw: string): string | null {
  const v = parseNumberInput(raw);
  if (v == null) return MSG.FLD_01(f.obj);
  if (Number.isNaN(v)) return MSG.FLD_02;
  if (v < f.min || (f.max != null && v > f.max)) return f.max != null ? MSG.V2_52(f.label, f.min, f.max) : MSG.FLD_02;
  return null;
}

export function SettingsModal({ onClose, onSaved }: { onClose: () => void; onSaved?: (message: string) => void }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [policy, setPolicy] = useState<StartPhotoPolicy>('always');
  const [inputs, setInputs] = useState<Record<NumField, string>>({ longTripDailyKm: '', organizeDays: '', fuelRatePerKm: '' });
  const [errors, setErrors] = useState<Partial<Record<NumField, string | null>>>({});
  const [loadErr, setLoadErr] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const fill = (s: Saved) => {
    setSaved(s);
    setPolicy(s.startPhotoPolicy);
    setInputs({ longTripDailyKm: km(s.longTripDailyKm), organizeDays: km(s.organizeDays), fuelRatePerKm: km(s.fuelRatePerKm) });
    setErrors({});
  };

  useEffect(() => {
    getAdminSettings()
      .then((s) => fill(pick(s)))
      .catch(() => setLoadErr(true));
  }, []);

  const changes = useMemo<Partial<AdminSettings>>(() => {
    if (!saved) return {};
    const out: Partial<AdminSettings> = {};
    if (policy !== saved.startPhotoPolicy) out.startPhotoPolicy = policy;
    for (const f of FIELDS) {
      const v = parseNumberInput(inputs[f.key]);
      if (v != null && !Number.isNaN(v) && v !== saved[f.key]) out[f.key] = v;
    }
    return out;
  }, [saved, policy, inputs]);

  const invalid = FIELDS.some((f) => check(f, inputs[f.key]));
  const canSave = saved != null && !saving && !invalid && Object.keys(changes).length > 0;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setSaveErr(null);
    try {
      const next = pick(await updateAdminSettings(changes));
      fill(next);
      onSaved?.(MSG.V2_51);
      onClose();
    } catch (err) {
      const field = err instanceof ApiError ? (err.field as NumField | undefined) : undefined;
      if (field && FIELDS.some((f) => f.key === field)) setErrors((e) => ({ ...e, [field]: (err as ApiError).message }));
      else setSaveErr(MSG.ERR_01);
    } finally {
      setSaving(false);
    }
  };

  const rule = policy === 'conditional' ? S.photoRule.conditional(saved?.conditionalHours ?? 12) : S.photoRule[policy];

  return (
    <AdminDialog title={S.title} width={600} onClose={onClose}>
      {loadErr ? (
        <p className="wsd-err" role="alert" style={{ marginTop: 20 }}>
          {MSG.ERR_02}
        </p>
      ) : (
        <div className="wsd-form" aria-busy={saved ? undefined : 'true'}>
          <div>
            <p className="wsd-legend" id="wsd-photo">
              {S.photo}
            </p>
            <div className="wsd-seg" role="radiogroup" aria-labelledby="wsd-photo">
              {POLICIES.map((p) => (
                <button key={p} type="button" role="radio" aria-checked={policy === p} disabled={!saved} onClick={() => setPolicy(p)}>
                  {MSG.V2_POLICY[p]}
                </button>
              ))}
            </div>
            <p className="wsd-help">{rule}</p>
          </div>
          {FIELDS.map((f) => {
            const err = errors[f.key];
            const id = `wsd-${f.key}`;
            return (
              <label key={f.key} htmlFor={id}>
                {f.label}
                <span className="wsd-num">
                  <input
                    id={id}
                    className="wsd-in"
                    inputMode="numeric"
                    disabled={!saved}
                    value={inputs[f.key]}
                    aria-invalid={err ? 'true' : undefined}
                    onChange={(e) => {
                      const v = formatCommaInput(e.target.value);
                      setInputs((s) => ({ ...s, [f.key]: v }));
                      if (err) setErrors((x) => ({ ...x, [f.key]: check(f, v) }));
                    }}
                    onBlur={(e) => {
                      const v = e.currentTarget.value;
                      setErrors((x) => ({ ...x, [f.key]: check(f, v) }));
                    }}
                  />
                </span>
                {err && <span className="wsd-err">{err}</span>}
              </label>
            );
          })}
        </div>
      )}
      {saveErr && (
        <p className="wsd-err" role="alert" style={{ marginTop: 16 }}>
          {saveErr}
        </p>
      )}
      <div className="wsd-foot">
        <Button onClick={onClose}>{S.close}</Button>
        <Button variant="primary" disabled={!canSave} onClick={save}>
          {saving ? S.saving : S.save}
        </Button>
      </div>
    </AdminDialog>
  );
}
