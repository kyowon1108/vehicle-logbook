// 주유 영수증 다중 첨부 및 연속 판독 큐.
// - 한 번에 최대 5장 선택(초과 시 RCP-07 안내 후 앞 5장만 추가)
// - 같은 파일(이름·크기·수정 시각 일치) 중복 제외
// - 동시 판독 최대 2장, 나머지는 '대기' → 끝나는 대로 차례로 판독
// - 판독 실패·주유 영수증 아님·취소 전표는 '직접 입력'(manual) 상태로 표시
// - 시트를 닫아도 상위 화면이 살아 있는 동안 백그라운드 판독 유지
import { useEffect, useRef, useState } from 'react';
import { USE_FIXTURES, readExifTakenAt, uploadReceipt } from '../../api/client';
import { sha256Hex } from '../../api/exif';
import * as fxv2 from '../../api/flowFixtures';
import { resizePhoto, thumbDataUrl } from '../../api/resizePhoto';
import type { Fuel, ReceiptUpload, VehicleKind } from '../../api/types';
import { km } from '../../format';
import { MSG } from '../../messages';

const L = MSG.V2C_LABEL;

export const MAX_RECEIPT_PICK = 5;
export const MAX_RECEIPT_CONCURRENCY = 2;

export type ReceiptRowStatus = 'waiting' | 'reading' | 'done' | 'manual';
export type ReceiptFailKind = 'unreadable' | 'notFuel' | 'cancelOnly' | null;
export type ReceiptNote = { tone: 'hint' | 'warn' | 'error'; text: string } | null;

export interface ReceiptEntry {
  id: string;
  fileKey: string | null;
  file: File | null;
  previewUrl: string | null;
  receiptUrl: string | null;
  receiptPhotoId: string | null;
  status: ReceiptRowStatus;
  failKind: ReceiptFailKind;
  detailNote: ReceiptNote;
  liters: number | null;
  amount: number | null;
  card: Fuel['card'];
  aiLiters: number | null;
  aiAmount: number | null;
}

export interface ReceiptBatchSnapshot {
  entries: ReceiptEntry[];
  notice: string;
  busy: boolean;
  readingCount: number;
}

export interface ReceiptBatchDeps {
  upload?: (file: File, opts: { vehicleId: string; signal: AbortSignal }) => Promise<ReceiptUpload>;
  createPreview?: (file: File) => string | null;
  revokePreview?: (url: string) => void;
}

export interface ReceiptBatchOptions {
  vehicleId: string;
  vehicleKind?: VehicleKind;
  initialFuels?: readonly Fuel[];
  deps?: ReceiptBatchDeps;
  onChange?: (snapshot: ReceiptBatchSnapshot) => void;
  onFuelsChange?: (fuels: Fuel[]) => void;
}

export function makeReceiptFileKey(f: Pick<File, 'name' | 'size' | 'lastModified'>): string {
  return `${f.name}\u0000${f.size}\u0000${f.lastModified}`;
}

export function isReceiptImageFile(f: Pick<File, 'type' | 'name'>): boolean {
  return f.type.startsWith('image/') || /\.(hei[cf]|jpe?g|png|webp)$/i.test(f.name);
}

/** AI가 읽은 값이 있고 최종 값과 다를 때만 true (13-display-rules 4.9 "수정" 표기) */
export function isFuelEdited(e: Pick<ReceiptEntry, 'liters' | 'amount' | 'aiLiters' | 'aiAmount'>): boolean {
  if (e.aiLiters == null && e.aiAmount == null) return false;
  return e.liters !== e.aiLiters || e.amount !== e.aiAmount;
}

const fmtLiters = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** 주유 줄 가운데 값 표기: "42.5L · 72,250원" */
export function fuelRowValueText(e: Pick<ReceiptEntry, 'liters' | 'amount'>): string {
  const parts: string[] = [];
  if (e.liters != null) parts.push(`${fmtLiters(e.liters)}L`);
  if (e.amount != null) parts.push(`${km(e.amount)}원`);
  return parts.join(' · ');
}

/** 한 줄 목록의 '주유' 오른쪽 요약 */
export function fuelSummaryInfo(entries: readonly ReceiptEntry[]): { text: string; muted: boolean; warn: boolean } {
  const total = entries.length;
  if (total === 0) return { text: L.none, muted: true, warn: false };
  const readingCount = entries.filter((e) => e.status === 'waiting' || e.status === 'reading').length;
  if (readingCount > 0) {
    return { text: L.fuelSummaryReading(total, readingCount), muted: false, warn: false };
  }
  const manualCount = entries.filter((e) => e.status === 'manual').length;
  const doneWithAmount = entries.filter((e) => e.status === 'done' && e.amount != null);
  const totalAmount = doneWithAmount.reduce((sum, e) => sum + (e.amount ?? 0), 0);
  if (doneWithAmount.length > 0) {
    if (manualCount > 0) {
      return { text: L.fuelSummaryAmountManual(total, totalAmount, manualCount), muted: false, warn: true };
    }
    return { text: L.fuelSummaryAmount(total, totalAmount), muted: false, warn: false };
  }
  if (manualCount > 0) {
    return { text: L.fuelSummaryManual(total), muted: false, warn: true };
  }
  return { text: L.fuelSummaryCount(total), muted: false, warn: false };
}

/**
 * 주유량은 있는데 금액이 빈 줄의 순번(없으면 -1). 서버는 이런 줄을 400("주유량이 있으면 금액이 필요합니다")으로 막으므로
 * 화면은 저장하기 전에 이 줄을 열어 금액 칸 오류로 알린다(운행 중 화면이 같은 저장을 끝없이 다시 보내던 원인).
 */
export function fuelMissingAmountIndex(entries: readonly Pick<ReceiptEntry, 'status' | 'liters' | 'amount'>[]): number {
  return entries.findIndex((e) => e.status !== 'waiting' && e.status !== 'reading' && e.liters != null && e.amount == null);
}

/** 한 줄 목록의 '들른 곳' 오른쪽 요약: "대전 지사 외 1곳" 또는 "없음" */
export function stopsSummaryInfo(stops: readonly string[]): { text: string; muted: boolean } {
  if (stops.length === 0) return { text: L.none, muted: true };
  if (stops.length === 1) return { text: stops[0], muted: false };
  return { text: MSG.V2S_11(stops[0], stops.length - 1), muted: false };
}

async function defaultUploadReceipt(file: File, opts: { vehicleId: string; signal: AbortSignal }): Promise<ReceiptUpload> {
  if (USE_FIXTURES) {
    const hasDom = typeof document !== 'undefined';
    const [takenAt, url, hash] = await Promise.all([
      readExifTakenAt(file).catch(() => null),
      hasDom ? thumbDataUrl(file).catch(() => null) : Promise.resolve(null),
      sha256Hex(file).catch(() => undefined),
    ]);
    return fxv2.uploadReceipt(file, {
      vehicleId: opts.vehicleId,
      takenAt,
      url,
      hash,
      signal: opts.signal,
    });
  }
  const takenAt = await readExifTakenAt(file);
  const resized = await resizePhoto(file, 0);
  return uploadReceipt(resized, { vehicleId: opts.vehicleId, takenAt, signal: opts.signal });
}

function defaultCreatePreview(file: File): string | null {
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') return null;
  try {
    return URL.createObjectURL(file);
  } catch {
    return null;
  }
}

function defaultRevokePreview(url: string) {
  if (typeof document === 'undefined' || typeof URL?.revokeObjectURL !== 'function') return;
  if (url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }
}

let entrySeq = 0;
const nextEntryId = () => `rcp-${++entrySeq}`;

export class ReceiptBatchController {
  private entries: ReceiptEntry[] = [];
  private notice = '';
  private vehicleId: string;
  private defaultCard: Fuel['card'];
  private deps: Required<ReceiptBatchDeps>;
  private controllers = new Map<string, AbortController>();
  private idleWaiters: (() => void)[] = [];
  private disposed = false;
  onChange?: (snapshot: ReceiptBatchSnapshot) => void;
  onFuelsChange?: (fuels: Fuel[]) => void;

  constructor(opts: ReceiptBatchOptions) {
    this.vehicleId = opts.vehicleId;
    this.defaultCard = opts.vehicleKind === 'personal' ? 'personal' : 'corporate';
    this.deps = {
      upload: opts.deps?.upload ?? defaultUploadReceipt,
      createPreview: opts.deps?.createPreview ?? defaultCreatePreview,
      revokePreview: opts.deps?.revokePreview ?? defaultRevokePreview,
    };
    this.onChange = opts.onChange;
    this.onFuelsChange = opts.onFuelsChange;

    for (const f of opts.initialFuels ?? []) {
      const hasValues = f.liters != null || f.amount != null;
      this.entries.push({
        id: nextEntryId(),
        fileKey: null,
        file: null,
        previewUrl: null,
        receiptUrl: f.receiptUrl ?? null,
        receiptPhotoId: f.receiptPhotoId ?? null,
        status: hasValues ? 'done' : 'manual',
        failKind: hasValues ? null : 'unreadable',
        detailNote: hasValues ? null : { tone: 'error', text: MSG.RCP_03 },
        liters: f.liters ?? null,
        amount: f.amount ?? null,
        card: f.card ?? this.defaultCard,
        aiLiters: f.aiLiters ?? null,
        aiAmount: f.aiAmount ?? null,
      });
    }
  }

  setContext(vehicleId: string, vehicleKind?: VehicleKind) {
    this.vehicleId = vehicleId;
    this.defaultCard = vehicleKind === 'personal' ? 'personal' : 'corporate';
  }

  get defaultCardKind(): Fuel['card'] {
    return this.defaultCard;
  }

  get snapshot(): ReceiptBatchSnapshot {
    const readingCount = this.entries.filter((e) => e.status === 'waiting' || e.status === 'reading').length;
    return {
      entries: this.entries.map((e) => ({ ...e })),
      notice: this.notice,
      busy: readingCount > 0,
      readingCount,
    };
  }

  clearNotice() {
    if (!this.notice) return;
    this.notice = '';
    this.emit(false);
  }

  /** 영수증 파일 여러 장 추가(최대 5장, 중복 파일 건너뜀, 최대 2장 동시 판독) */
  addFiles(files: FileList | readonly File[]) {
    if (this.disposed) return;
    const raw = Array.from(files);
    if (raw.length === 0) return;

    let nextNotice = '';
    let valid = raw.filter(isReceiptImageFile);
    if (valid.length < raw.length) {
      nextNotice = MSG.FLD_07;
    }
    if (valid.length > MAX_RECEIPT_PICK) {
      nextNotice = MSG.RCP_07;
      valid = valid.slice(0, MAX_RECEIPT_PICK);
    }
    this.notice = nextNotice;
    if (valid.length === 0) {
      this.emit(false);
      return;
    }

    const seen = new Set<string>();
    for (const e of this.entries) {
      if (e.fileKey) seen.add(e.fileKey);
    }

    let added = 0;
    for (const file of valid) {
      const key = makeReceiptFileKey(file);
      if (seen.has(key)) continue;
      seen.add(key);
      this.entries.push({
        id: nextEntryId(),
        fileKey: key,
        file,
        previewUrl: this.deps.createPreview(file),
        receiptUrl: null,
        receiptPhotoId: null,
        status: 'waiting',
        failKind: null,
        detailNote: null,
        liters: null,
        amount: null,
        card: this.defaultCard,
        aiLiters: null,
        aiAmount: null,
      });
      added += 1;
    }

    if (added === 0) {
      this.emit(false);
      return;
    }
    this.pump(true);
  }

  /** 줄 오른쪽 카드 구분 한 번 눌러 토글 */
  toggleCard(id: string) {
    const found = this.entries.find((e) => e.id === id);
    if (!found) return;
    found.card = found.card === 'corporate' ? 'personal' : 'corporate';
    this.emit(true);
  }

  /** 한 건 고치기 저장 */
  updateEntry(id: string, patch: { liters: number | null; amount: number | null; card: Fuel['card'] }) {
    const found = this.entries.find((e) => e.id === id);
    if (!found) return;
    found.liters = patch.liters;
    found.amount = patch.amount;
    found.card = patch.card;
    found.status = 'done';
    found.failKind = null;
    found.detailNote = null;
    this.emit(true);
  }

  /** 영수증 없이 직접 추가 */
  addManual(input: { liters: number | null; amount: number | null; card: Fuel['card'] }) {
    this.entries.push({
      id: nextEntryId(),
      fileKey: null,
      file: null,
      previewUrl: null,
      receiptUrl: null,
      receiptPhotoId: null,
      status: 'done',
      failKind: null,
      detailNote: null,
      liters: input.liters,
      amount: input.amount,
      card: input.card,
      aiLiters: null,
      aiAmount: null,
    });
    this.emit(true);
  }

  /** 줄 삭제(읽는 중이면 요청 즉시 중단 후 다음 대기 줄 시작) */
  removeEntry(id: string) {
    const idx = this.entries.findIndex((e) => e.id === id);
    if (idx === -1) return;
    const [removed] = this.entries.splice(idx, 1);
    const ctrl = this.controllers.get(id);
    if (ctrl) {
      this.controllers.delete(id);
      ctrl.abort();
    }
    if (removed.previewUrl) this.deps.revokePreview(removed.previewUrl);
    this.pump(true);
  }

  /** 서버 저장용 Fuel 배열 변환 */
  toFuels(): Fuel[] {
    const out: Fuel[] = [];
    for (const e of this.entries) {
      if (e.status === 'done' && (e.amount != null || e.liters != null)) {
        out.push({
          liters: e.liters,
          amount: e.amount,
          card: e.card,
          receiptUrl: e.receiptUrl,
          receiptPhotoId: e.receiptPhotoId,
          aiLiters: e.aiLiters,
          aiAmount: e.aiAmount,
        });
      } else if (e.status === 'manual' && e.failKind === 'unreadable' && e.receiptPhotoId) {
        // 일부만 읽힌 영수증(예: 금액만): 화면 칸에 보이는 값 그대로 보낸다(전엔 빈 값으로 보내 65,000원이 사라졌다)
        out.push({
          liters: e.liters,
          amount: e.amount,
          card: e.card,
          receiptUrl: e.receiptUrl,
          receiptPhotoId: e.receiptPhotoId,
          aiLiters: e.aiLiters,
          aiAmount: e.aiAmount,
        });
      }
    }
    return out;
  }

  waitForIdle(): Promise<void> {
    if (!this.snapshot.busy) return Promise.resolve();
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  dispose() {
    this.disposed = true;
    for (const ctrl of this.controllers.values()) ctrl.abort();
    this.controllers.clear();
    for (const e of this.entries) {
      if (e.previewUrl) this.deps.revokePreview(e.previewUrl);
    }
    this.flushIdleWaiters();
  }

  private flushIdleWaiters() {
    if (this.idleWaiters.length === 0) return;
    const waiters = this.idleWaiters.splice(0, this.idleWaiters.length);
    for (const fn of waiters) fn();
  }

  private emit(fuelsMutated: boolean) {
    if (this.disposed) return;
    const snap = this.snapshot;
    this.onChange?.(snap);
    if (fuelsMutated) {
      this.onFuelsChange?.(this.toFuels());
    }
    if (!snap.busy) {
      this.flushIdleWaiters();
    }
  }

  private pump(fuelsMutated: boolean) {
    if (this.disposed) return;
    let active = this.entries.filter((e) => e.status === 'reading').length;
    while (active < MAX_RECEIPT_CONCURRENCY) {
      const next = this.entries.find((e) => e.status === 'waiting');
      if (!next) break;
      next.status = 'reading';
      active += 1;
      void this.runOne(next.id);
    }
    this.emit(fuelsMutated);
  }

  private async runOne(id: string) {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry || !entry.file) {
      this.pump(false);
      return;
    }
    const ctrl = new AbortController();
    this.controllers.set(id, ctrl);
    try {
      const up = await this.deps.upload(entry.file, { vehicleId: this.vehicleId, signal: ctrl.signal });
      this.controllers.delete(id);
      if (this.disposed || ctrl.signal.aborted) return;
      const cur = this.entries.find((e) => e.id === id);
      if (!cur) {
        this.pump(false);
        return;
      }
      if (up.photoId) cur.receiptPhotoId = up.photoId;
      if (up.url) cur.receiptUrl = up.url;

      const r = up.receipt;
      if (r && !up.receiptError && r.isFuelReceipt && !r.cancelOnly) {
        cur.aiLiters = r.fuelLiters ?? null;
        cur.aiAmount = r.fuelAmount ?? null;
      }

      // 읽는 동안 사용자가 이미 직접 입력해 저장한 줄이면 값은 유지하고 사진 ID만 붙인다
      if (cur.status === 'done') {
        this.pump(true);
        return;
      }

      if (!r || up.receiptError) {
        cur.status = 'manual';
        cur.failKind = 'unreadable';
        cur.detailNote = { tone: 'error', text: MSG.RCP_03 };
      } else if (r.cancelOnly) {
        cur.status = 'manual';
        cur.failKind = 'cancelOnly';
        cur.detailNote = { tone: 'warn', text: MSG.RCP_06 };
      } else if (!r.isFuelReceipt) {
        cur.status = 'manual';
        cur.failKind = 'notFuel';
        cur.detailNote = { tone: 'warn', text: MSG.RCP_05 };
      } else {
        const unreadable = r.flags.liters === 'unreadable' || r.flags.amount === 'unreadable' || r.fuelAmount == null;
        const excluded = r.excluded.find((x) => x.amount != null);
        cur.liters = r.fuelLiters ?? null;
        cur.amount = r.fuelAmount ?? null;
        if (unreadable) {
          cur.status = 'manual';
          cur.failKind = 'unreadable';
          cur.detailNote = { tone: 'error', text: MSG.RCP_03 };
        } else {
          cur.status = 'done';
          cur.failKind = null;
          if (r.flags.liters === 'check' || r.flags.amount === 'check') {
            cur.detailNote = { tone: 'warn', text: MSG.RCP_04 };
          } else if (excluded && r.finalPaid != null) {
            cur.detailNote = {
              tone: 'hint',
              text: MSG.RCP_02(excluded.name, (excluded.amount as number).toLocaleString('ko-KR'), r.finalPaid.toLocaleString('ko-KR')),
            };
          } else {
            cur.detailNote = { tone: 'hint', text: MSG.RCP_01 };
          }
        }
      }
      this.pump(true);
    } catch {
      this.controllers.delete(id);
      if (this.disposed || ctrl.signal.aborted) return;
      const cur = this.entries.find((e) => e.id === id);
      if (cur && cur.status === 'reading') {
        cur.status = 'manual';
        cur.failKind = 'unreadable';
        cur.detailNote = { tone: 'error', text: MSG.RCP_03 };
      }
      this.pump(true);
    }
  }
}

export interface UseReceiptBatchResult extends ReceiptBatchSnapshot {
  defaultCard: Fuel['card'];
  addFiles: (files: FileList | readonly File[]) => void;
  toggleCard: (id: string) => void;
  updateEntry: (id: string, patch: { liters: number | null; amount: number | null; card: Fuel['card'] }) => void;
  addManual: (input: { liters: number | null; amount: number | null; card: Fuel['card'] }) => void;
  removeEntry: (id: string) => void;
  clearNotice: () => void;
  toFuels: () => Fuel[];
  waitForIdle: () => Promise<void>;
}

/** 화면 수명 동안 유지되는 영수증 다중 판독 훅(시트를 닫아도 판독 지속) */
export function useReceiptBatch({
  vehicleId,
  vehicleKind,
  initialFuels,
  onFuelsChange,
}: {
  vehicleId: string;
  vehicleKind?: VehicleKind;
  initialFuels: readonly Fuel[];
  onFuelsChange?: (fuels: Fuel[]) => void;
}): UseReceiptBatchResult {
  const onFuelsChangeRef = useRef(onFuelsChange);
  onFuelsChangeRef.current = onFuelsChange;

  const ctrlRef = useRef<ReceiptBatchController | null>(null);
  if (!ctrlRef.current) {
    ctrlRef.current = new ReceiptBatchController({
      vehicleId,
      vehicleKind,
      initialFuels,
      onFuelsChange: (fs) => onFuelsChangeRef.current?.(fs),
    });
  }
  const ctrl = ctrlRef.current;
  ctrl.setContext(vehicleId, vehicleKind);

  const [snap, setSnap] = useState<ReceiptBatchSnapshot>(() => ctrl.snapshot);

  useEffect(() => {
    // React StrictMode 재마운트 시 disposed로 닫힌 컨트롤러를 새로 살린다
    let active = ctrlRef.current!;
    active.onChange = (s) => setSnap(s);
    active.onFuelsChange = (fs) => onFuelsChangeRef.current?.(fs);
    setSnap(active.snapshot);
    return () => {
      active.dispose();
      ctrlRef.current = new ReceiptBatchController({
        vehicleId,
        vehicleKind,
        initialFuels: active.toFuels(),
        onFuelsChange: (fs) => onFuelsChangeRef.current?.(fs),
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    ...snap,
    defaultCard: ctrl.defaultCardKind,
    addFiles: (files) => ctrlRef.current?.addFiles(files),
    toggleCard: (id) => ctrlRef.current?.toggleCard(id),
    updateEntry: (id, patch) => ctrlRef.current?.updateEntry(id, patch),
    addManual: (input) => ctrlRef.current?.addManual(input),
    removeEntry: (id) => ctrlRef.current?.removeEntry(id),
    clearNotice: () => ctrlRef.current?.clearNotice(),
    toFuels: () => ctrlRef.current?.toFuels() ?? [],
    waitForIdle: () => ctrlRef.current?.waitForIdle() ?? Promise.resolve(),
  };
}
