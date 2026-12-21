// 계기판 칸 하나의 판독 훅. 속은 api/reading.ts의 OdoReadingTask(시간 단계·취소·늦은 결과 규칙).
import { useCallback, useEffect, useRef, useState } from 'react';
import { IDLE_READING, isReading, OdoReadingTask, readingNotice, type ReadingNotice, type ReadingSnapshot } from '../../api/reading';
import type { Rotation } from '../../api/resizePhoto';
import type { PhotoSide } from '../../api/types';

export interface UseOdoReadingOptions {
  /** 사진을 고를 때의 차량(올릴 때 읽는다. 차를 바꿔도 훅을 새로 만들 필요 없음) */
  vehicleId: string;
  side: PhotoSide;
  /**
   * 이번 사진의 판독이 끝났을 때 한 번. 사용자가 숫자 칸을 건드리지 않았을 때만 칸을 채우세요.
   *   onSettled: (s) => { if (!typedRef.current && s.aiValue != null) setOdo(String(s.aiValue)); }
   */
  onSettled?: (s: ReadingSnapshot) => void;
  /** 저장하지 않고 화면을 떠날 때 판독을 멈출지(기본 true) */
  cancelOnLeave?: boolean;
}

export interface OdoReading extends ReadingSnapshot {
  /** 읽는 중(올리는 중 포함). 저장 버튼은 끄지 말고 V2-26을 보인다 */
  busy: boolean;
  /** 지금 보일 한 줄(띠·칸 아래·진행) */
  notice: ReadingNotice | null;
  /** 고른 사진의 미리 보기 주소(브라우저가 못 여는 HEIC는 깨질 수 있음) */
  previewUrl: string | null;
  /** 사진을 고름 → 바로 올리고 판독 시작(기다리지 않음). 다시 찍기도 이것(앞 사진 판독은 멈춤) */
  pick: (file: File, rotation?: Rotation) => void;
  /** 이 사진 ID를 넣어 저장 요청을 보냄. 이제 떠나도·30초가 지나도 판독은 서버가 끝까지 한다 */
  attach: () => void;
  /** 저장 요청이 실패했을 때 attach 상태를 되돌림 */
  detach: () => void;
  /** 지금 포기(예: "직접 입력"을 누름). 붙이지 않은 사진이면 서버 판독도 멈춘다 */
  giveUp: () => void;
  /** 사진을 지움 */
  reset: () => void;
}

/**
 * 계기판 사진 판독(NFR-407). 화면은 이 훅 하나로 올리기·조회·5/10/30초 단계·포기·다시 찍기·떠나기를 처리한다.
 *
 *   const odo = useOdoReading({ vehicleId, side: 'end', onSettled });
 *   <PhotoPicker onPick={(f) => odo.pick(f)} />
 *   <OdoField pending={odo.busy} ... />           // 읽는 중이면 "읽는 중"
 *   odo.manualOpen → "직접 입력" 보이기, odo.notice → 띠나 칸 아래 한 줄
 *   저장: endTrip(id, { endPhotoId: odo.photoId!, endOdo: 칸 값 || undefined }, rid.id) 성공 → odo.attach() → 이동
 */
export function useOdoReading(opts: UseOdoReadingOptions): OdoReading {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const [snap, setSnap] = useState<ReadingSnapshot>(IDLE_READING);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const taskRef = useRef<OdoReadingTask | null>(null);
  if (!taskRef.current) {
    taskRef.current = new OdoReadingTask({
      onChange: (s) => setSnap(s),
      onSettled: (s) => optsRef.current.onSettled?.(s),
      cancelOnLeave: opts.cancelOnLeave,
    });
  }

  // 떠날 때: 조회를 멈추고, 저장에 붙이지 않은 판독은 멈춘다. 앱으로 돌아오면 바로 다시 본다
  useEffect(() => {
    const task = taskRef.current!;
    const onVisible = () => {
      if (document.visibilityState === 'visible') task.wake();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      task.leave();
    };
  }, []);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const pick = useCallback((file: File, rotation: Rotation = 0) => {
    setPreviewUrl(URL.createObjectURL(file));
    const { vehicleId, side } = optsRef.current;
    void taskRef.current!.start(file, { vehicleId, side, rotation });
  }, []);
  const attach = useCallback(() => taskRef.current!.attach(), []);
  const detach = useCallback(() => taskRef.current!.detach(), []);
  const giveUp = useCallback(() => taskRef.current!.giveUp(), []);
  const reset = useCallback(() => {
    taskRef.current!.reset();
    setPreviewUrl(null);
  }, []);

  return { ...snap, busy: isReading(snap), notice: readingNotice(snap), previewUrl, pick, attach, detach, giveUp, reset };
}
