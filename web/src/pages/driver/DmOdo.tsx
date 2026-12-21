// 출발·도착 1단계의 계기판 사진 + 누적 주행거리(mockups/work-site-m m3-start, m5-end-1-photo).
// 사진은 4:3, 오른쪽 위 돌리기, 아래 큰 숫자 + [수정]. 사진 찍기·다시 찍기 버튼은 화면이 아래 고정 영역에 둔다.
import { Camera, RotateCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { km } from '../../format';
import { MSG } from '../../messages';
import { DmSeg, DmTextField } from './dm';
import type { OdoCapture } from './OdoCapture';

const M = MSG.DM;

export function DmOdo({
  cap,
  help,
  helpTone,
  fallbackOdo,
  disabled,
}: {
  cap: OdoCapture;
  /** 숫자 아래 한 줄 */
  help?: ReactNode;
  helpTone?: 'warn' | 'err';
  /** 사진이 없을 때 보여 줄 값(이어받은 앞 운행 도착값) */
  fallbackOdo?: number | null;
  disabled?: boolean;
}) {
  const [turn, setTurn] = useState(0);
  const src = cap.reading.previewUrl;
  const rotated = turn % 2 === 1;
  const note = cap.band?.text || cap.pickError || cap.qualityWarn || '';

  return (
    <>
      {cap.photos.inputs}
      <p className="dm-photo-label">{M.odoLabel}</p>
      {cap.hasPhoto ? (
        <div className="dm-photo" role="img" aria-label={M.photo}>
          {src ? (
            <img src={src} alt="" style={turn ? { transform: `rotate(${turn * 90}deg)${rotated ? ' scale(0.75)' : ''}`, objectFit: rotated ? 'contain' : 'cover' } : undefined} />
          ) : (
            <span>{M.photo}</span>
          )}
          <button type="button" className="dm-icon-btn dm-rot" onClick={() => setTurn((n) => (n + 1) % 4)} aria-label={M.rotate} disabled={disabled}>
            <RotateCw size={24} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <button type="button" className="dm-photo empty" onClick={cap.photos.openCamera} disabled={disabled}>
          <Camera size={28} strokeWidth={1.75} aria-hidden="true" />
          <b>{M.photo}</b>
        </button>
      )}
      {note && <p className={`dm-help ${cap.band || cap.pickError ? 'err' : 'warn'}`}>{note}</p>}

      <div className="dm-reading">
        <div className="dm-row">
          {cap.hasPhoto && cap.inputOpen ? (
            <label className="dm-input-wrap dm-odo-input">
              <input
                ref={cap.inputRef}
                inputMode="numeric"
                value={cap.editDigits === '' ? '' : km(Number(cap.editDigits))}
                onChange={(e) => cap.setEditDigits(e.target.value.replace(/[^\d]/g, '').slice(0, 7))}
                aria-label={M.odoLabel}
                onFocus={(e) => e.currentTarget.select()}
                disabled={disabled}
                autoComplete="off"
              />
              <span className="dm-unit">km</span>
            </label>
          ) : cap.hasPhoto && cap.reading.busy ? (
            <p className="dm-big wait" role="status" aria-live="polite">
              <span className="dm-spin" aria-hidden="true" />
              {M.reading}
            </p>
          ) : cap.hasPhoto && cap.aiValue != null ? (
            <p className="dm-big" aria-live="polite">
              {km(cap.aiValue)}
              <small>km</small>
            </p>
          ) : !cap.hasPhoto && fallbackOdo != null ? (
            <p className="dm-big">
              {km(fallbackOdo)}
              <small>km</small>
            </p>
          ) : null}
          {cap.hasPhoto && !cap.uploadFailed && !cap.inputOpen && (
            <button type="button" className="dm-btn dm-btn-sec dm-btn-sm" onClick={cap.openEdit} disabled={disabled}>
              {M.edit}
            </button>
          )}
        </div>
        {help && <p className={`dm-help${helpTone ? ` ${helpTone}` : ''}`}>{help}</p>}
      </div>
    </>
  );
}

/** 사진 영역 아래 작은 링크: 사진을 못 찍었을 때 숫자·사유를 직접 넣는 예외 흐름으로 */
export function DmNoPhotoLink({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <div className="dm-center">
      <button type="button" className="dm-btn-text" onClick={onClick} disabled={disabled}>
        {M.noPhoto}
      </button>
    </div>
  );
}

/** 사진 없이 입력: 누적 주행거리 + 사유(출발·도착 공용). 사진을 찍으면 부르는 쪽이 사진 화면으로 돌린다 */
export function DmNoPhotoFields({
  digits,
  onDigits,
  reason,
  onReason,
  help,
  helpTone,
  disabled,
  showErrors = false,
}: {
  digits: string;
  onDigits: (v: string) => void;
  reason: string;
  onReason: (v: string) => void;
  help?: ReactNode;
  helpTone?: 'warn' | 'err';
  disabled?: boolean;
  /** 버튼을 눌렀는데 빈 칸이 있으면 칸 아래에 오류(ui-conventions: 버튼을 끄지 않고 눌렀을 때 알림) */
  showErrors?: boolean;
}) {
  return (
    <div className="dm-fields">
      <DmTextField
        label={M.odoLabel}
        value={digits === '' ? '' : km(Number(digits))}
        onChange={(v) => onDigits(v.replace(/[^\d]/g, '').slice(0, 7))}
        unit="km"
        inputMode="numeric"
        autoFocus
        disabled={disabled}
        error={showErrors && digits === '' ? MSG.FLD_01('누적 주행거리를') : undefined}
      />
      {help && <p className={`dm-help${helpTone ? ` ${helpTone}` : ''}`}>{help}</p>}
      <NoPhotoReason reason={reason} onReason={onReason} disabled={disabled} showErrors={showErrors} />
    </div>
  );
}

type ReasonChoice = '' | 'hidden' | 'failed' | 'etc';

/** 사진 없이 입력한 사유: 고르기 칩(계기판이 안 보임 · 사진이 안 찍힘 · 기타). 기타일 때만 한 줄 입력. 저장 값은 고른 글자 그대로 */
function NoPhotoReason({ reason, onReason, disabled, showErrors }: { reason: string; onReason: (v: string) => void; disabled?: boolean; showErrors: boolean }) {
  const fixed: Record<'hidden' | 'failed', string> = { hidden: M.reasonHidden, failed: M.reasonFailed };
  const initial = (): ReasonChoice => {
    const r = reason.trim();
    if (!r) return '';
    if (r === fixed.hidden) return 'hidden';
    if (r === fixed.failed) return 'failed';
    return 'etc';
  };
  const [choice, setChoice] = useState<ReasonChoice>(initial);
  const pick = (c: ReasonChoice) => {
    setChoice(c);
    if (c === 'hidden' || c === 'failed') onReason(fixed[c]);
    else if (c === 'etc' && (reason === fixed.hidden || reason === fixed.failed)) onReason('');
  };
  const missing = showErrors && !reason.trim();
  return (
    <div className="dm-field">
      <span className="dm-label">{M.noPhotoReason}</span>
      <DmSeg
        label={M.noPhotoReason}
        value={choice}
        onChange={pick}
        disabled={disabled}
        options={[
          { value: 'hidden', label: M.reasonHidden },
          { value: 'failed', label: M.reasonFailed },
          { value: 'etc', label: M.reasonEtc },
        ]}
      />
      {choice === 'etc' && (
        <div className="dm-input-wrap dm-reason-etc">
          <input value={reason} aria-label={M.reasonEtc} placeholder={M.reasonEtcPh} autoFocus autoComplete="off" disabled={disabled} aria-invalid={missing || undefined} onChange={(e) => onReason(e.target.value)} />
        </div>
      )}
      {missing && <p className="dm-field-error">{choice === 'etc' ? MSG.FLD_01('사유를') : M.reasonPick}</p>}
    </div>
  );
}
