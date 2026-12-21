// 차 고르기(SCR-D02) → 출발 계기판(SCR-D03)으로 넘기는 값. 새로고침해도 남게 sessionStorage에도 둔다.
import type { Usage } from '../../api/types';

export interface StartNav {
  vehicleId: string;
  /** 돌아오는 날 YYYY-MM-DD */
  returnDate: string;
  projectCode: string;
  projectName: string;
  reservationId: string | null;
  usage: Usage;
  /** 화면 맨 위 이유 한 줄(409로 넘어왔을 때 서버 문구). 없으면 출발 계기판이 start-check로 정한다 */
  reason?: string;
}

const KEY = 'break.v2.startNav';

export function saveStartNav(n: StartNav) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(n));
  } catch {
    /* 저장 못 해도 이번 이동에는 router state로 간다 */
  }
}

export function loadStartNav(): StartNav | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as StartNav | null;
  } catch {
    return null;
  }
}

export function clearStartNav() {
  clearPendingOdoPhoto('start');
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* 없음 */
  }
}

export type OdoPickerSide = 'start' | 'end';

interface PickerSlot {
  pendingFile: File | null;
  listener: ((f: File) => void) | null;
  pickerEl: HTMLInputElement | null;
}

const pickerSlots: Record<OdoPickerSide, PickerSlot> = {
  start: { pendingFile: null, listener: null, pickerEl: null },
  end: { pendingFile: null, listener: null, pickerEl: null },
};

export function clearPendingOdoPhoto(side: OdoPickerSide) {
  const slot = pickerSlots[side];
  slot.pendingFile = null;
  if (slot.pickerEl) {
    slot.pickerEl.remove();
    slot.pickerEl = null;
  }
}

/** 클릭 제스처 안에서 바로 카메라/파일 선택기를 연다(출발·도착 공용) */
export function openOdoPhotoPicker(side: OdoPickerSide, isPhone: boolean) {
  if (typeof document === 'undefined') return;
  const slot = pickerSlots[side];
  clearPendingOdoPhoto(side);
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  if (isPhone) input.setAttribute('capture', 'environment');
  input.className = 'sr-only';
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  const cleanup = () => {
    input.remove();
    if (slot.pickerEl === input) slot.pickerEl = null;
  };
  input.onchange = () => {
    const f = input.files?.[0];
    cleanup();
    if (!f) return;
    if (slot.listener) slot.listener(f);
    else slot.pendingFile = f;
  };
  input.addEventListener('cancel', cleanup);
  document.body.appendChild(input);
  slot.pickerEl = input;
  input.click();
}

/** 계기판 화면이 열릴 때 앞서 고른(또는 곧 고를) 사진을 받아 바로 올린다 */
export function bindPendingOdoPhoto(side: OdoPickerSide, onPick: (f: File) => void): () => void {
  const slot = pickerSlots[side];
  slot.listener = onPick;
  if (slot.pendingFile) {
    const f = slot.pendingFile;
    slot.pendingFile = null;
    onPick(f);
  }
  return () => {
    if (slot.listener === onPick) slot.listener = null;
  };
}

export function openStartPhotoPicker(isPhone: boolean) {
  openOdoPhotoPicker('start', isPhone);
}

export function bindPendingStartPhoto(onPick: (f: File) => void): () => void {
  return bindPendingOdoPhoto('start', onPick);
}

export function openEndPhotoPicker(isPhone: boolean) {
  openOdoPhotoPicker('end', isPhone);
}

export function bindPendingEndPhoto(onPick: (f: File) => void): () => void {
  return bindPendingOdoPhoto('end', onPick);
}
