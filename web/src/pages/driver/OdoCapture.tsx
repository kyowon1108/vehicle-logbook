// 계기판 촬영·누적거리 읽기·수정 상태(출발 SCR-D03, 도착 1단계 SCR-D05). 모양은 DmOdo.tsx가 그린다.
import { useRef, useState } from 'react';
import type { PhotoSide } from '../../api/types';
import { odoNumber, useOdoReading } from '../../components/flow';
import { MSG } from '../../messages';
import { checkPhotoQuality, type PhotoQuality } from './photoQuality';
import { isImageFile, usePhotoInputs } from './shared';

const D = MSG.V2D;

function qualityWarnText(q: PhotoQuality): string {
  if (q === 'dark_blur') return D.photoDarkAndBlurry;
  if (q === 'dark') return D.photoTooDark;
  if (q === 'blur') return D.photoBlurry;
  return '';
}

export function useOdoCapture({ vehicleId, side }: { vehicleId: string; side: PhotoSide }) {
  const [pickError, setPickError] = useState('');
  const [quality, setQuality] = useState<PhotoQuality>('ok');
  const [editing, setEditing] = useState(false);
  // 읽는 중에 [수정]을 눌러 스스로 그만둔 것(실패 안내를 띄우지 않는다)
  const [stoppedByEdit, setStoppedByEdit] = useState(false);
  const [editDigits, setEditDigits] = useState('');
  const lastFile = useRef<File | null>(null);
  const qualitySeq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const noPhotoHandlerRef = useRef<(() => void) | null>(null);
  const reading = useOdoReading({ vehicleId, side });

  const pick = (f: File) => {
    if (!isImageFile(f)) {
      setPickError(MSG.FLD_07);
      return;
    }
    setPickError('');
    setQuality('ok');
    setEditing(false);
    setStoppedByEdit(false);
    setEditDigits('');
    lastFile.current = f;
    const seq = ++qualitySeq.current;
    void checkPhotoQuality(f).then((q) => {
      if (qualitySeq.current === seq) setQuality(q);
    });
    reading.pick(f);
  };
  const photos = usePhotoInputs(pick);

  /** 올리기 실패 시 같은 사진으로 다시 올리기 */
  const retry = () => {
    if (!lastFile.current) return;
    setEditing(false);
    setEditDigits('');
    reading.pick(lastFile.current);
  };

  const phase = reading.phase;
  const notice = reading.notice;
  const hasPhoto = phase !== 'idle';
  const uploadFailed = phase === 'error';
  const misread = phase === 'done' && notice?.kind === 'band'; // CAP-12·13·14
  const readFailed = phase === 'failed' || phase === 'gaveUp' || phase === 'cancelled';
  const unreadable =
    hasPhoto &&
    !uploadFailed &&
    !reading.busy &&
    (readFailed || misread || phase === 'skipped' || (phase === 'done' && reading.aiValue == null));

  const openEdit = () => {
    if (reading.busy) {
      reading.giveUp();
      setStoppedByEdit(true);
      setEditDigits('');
    } else {
      setEditDigits(reading.aiValue != null && !misread ? String(reading.aiValue) : '');
    }
    setEditing(true);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const revertToAi = () => {
    if (reading.aiValue == null || misread) return;
    setEditing(false);
    setEditDigits('');
  };

  const inputOpen = editing || unreadable;
  const manualVal = odoNumber(editDigits);
  const validAi = !misread ? reading.aiValue : null;
  const finalOdo: number | undefined = inputOpen ? (manualVal ?? undefined) : (validAi ?? undefined);

  // 읽기 실패·포기·HEIC: 칸 아래에 "직접 입력해 주세요"(서버 문구가 있으면 그것)
  const failText = unreadable && !misread && !stoppedByEdit ? (notice?.text ?? MSG.CAP_15) : '';
  const band: { text: string; retry: boolean } | null =
    uploadFailed
      ? { text: MSG.V2C_13, retry: true }
      : misread && notice
        ? { text: notice.text, retry: false }
        : failText
          ? { text: failText, retry: false }
          : null;

  return {
    reading,
    photos,
    pickError,
    quality,
    qualityWarn: qualityWarnText(quality),
    pick,
    retry,
    openEdit,
    revertToAi,
    inputRef,
    noPhotoHandlerRef,
    editing,
    editDigits,
    setEditDigits,
    inputOpen,
    unreadable,
    canRevert: editing && validAi != null,
    hasPhoto,
    /** 사진을 올리거나 읽는 중. 이때는 [출발]·[다음]을 꺼 두고 "읽는 중"을 보인다 */
    busy: hasPhoto && reading.busy,
    /** 서버가 받은 사진 촬영 시각(EXIF, 없으면 null). 아직 올리는 중이면 undefined */
    takenAt: reading.reading ? (reading.reading.takenAt ?? null) : undefined,
    band,
    misread,
    uploadFailed,
    readFailed,
    lowConfidence: phase === 'done' && !misread && reading.reading?.odoAi?.confidence === 'low',
    aiValue: validAi,
    finalOdo,
    photoId: reading.photoId,
  };
}

export type OdoCapture = ReturnType<typeof useOdoCapture>;
