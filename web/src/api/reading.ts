// 계기판 사진 판독 흐름(NFR-407, FR-106·107·109, 07-ai.md "시간 기준")을 한 곳에서 다룬다.
// 화면은 보통 components/v2/useOdoReading 훅을 쓰고, 이 파일의 OdoReadingTask는 그 속이다(React 없이도 돈다).
//
//   올림(기다리지 않음, wait=false) → pollMs마다 상태 조회 → 끝나면 값
//   slowMs  : "요청이 많아 조금 더 걸립니다"(CAP-03)
//   manualMs: "직접 입력"을 연다
//   giveUpMs: 화면이 포기한다. 기다리던 요청을 실제로 끊고(AbortController) 취소 API를 부른다 → CAP-15, 숫자 칸을 열어 둔다
//
// 두 길을 나눈다.
//   · 읽는 동안에도 저장: 화면은 phase가 pending이어도 저장 버튼을 켜 두고, 사진 ID를 넣어 저장한 뒤 attach()를 부른다.
//     붙인 사진은 포기 시간이 지나도 취소하지 않는다(서버도 운행에 붙은 사진은 멈추지 않음).
//   · 떠난 뒤에도 판독은 끝까지: 저장하고 화면을 떠나면(leave) 조회만 멈춘다. 판독은 서버가 끝까지 하고
//     결과는 운행에 채워진다(정리하기에 보임). 저장하지 않고 떠나면 그 사진 판독은 멈춘다(cancelOnLeave, 기본 켬).
import { isAborted } from './errors';
import { cancelPhotoReading, getPhotoReading, getReadingConfig, READING_DEFAULTS, uploadOriginalOdoPhoto } from './flow';
import type { Rotation } from './resizePhoto';
import type { OdoAi, PhotoReading, PhotoSide, ReadingConfig } from './types';
import { MSG } from '../messages';

/**
 * idle      아직 사진 없음
 * uploading 올리는 중(사진 ID 전)
 * pending   서버가 읽는 중
 * done      다 읽음(값이 없을 수도 있음: TRIP·RANGE·NONE → aiValue null)
 * failed    판독 실패·서버 시간 초과(extractError)
 * skipped   HEIC처럼 읽지 않음
 * cancelled 다른 곳(다시 찍기 등)에서 멈춤
 * gaveUp    화면이 포기함(giveUpMs). 사진은 남아 있어 사진 ID로 저장할 수 있다
 * error     올리기 자체가 실패(네트워크 등). 사진 ID 없음
 */
export type ReadingPhase = 'idle' | 'uploading' | 'pending' | 'done' | 'failed' | 'skipped' | 'cancelled' | 'gaveUp' | 'error';

export interface ReadingSnapshot {
  phase: ReadingPhase;
  photoId: string | null;
  /** 마지막 서버 응답(읽는 중이면 odoAi null) */
  reading: PhotoReading | null;
  /** 칸에 넣을 AI 값. 누적 주행거리 화면을 읽었을 때만(TRIP·RANGE·NONE이면 null) */
  aiValue: number | null;
  /** 사진을 올리기 시작한 뒤 지난 시간 */
  elapsedMs: number;
  /** slowMs가 지남(CAP-03) */
  slow: boolean;
  /** manualMs가 지남: "직접 입력"을 연다 */
  manualOpen: boolean;
  /** 저장에 이 사진을 넣음(attach). 포기·떠남에도 취소하지 않는다 */
  attached: boolean;
  /** 올리기 실패 원인(phase error) */
  error: unknown;
}

export const IDLE_READING: ReadingSnapshot = {
  phase: 'idle',
  photoId: null,
  reading: null,
  aiValue: null,
  elapsedMs: 0,
  slow: false,
  manualOpen: false,
  attached: false,
  error: null,
};

/** 읽기가 진행 중인가(저장 버튼은 켜 두고 V2-26을 보인다) */
export const isReading = (s: ReadingSnapshot) => s.phase === 'uploading' || s.phase === 'pending';

/** 칸에 넣을 AI 값. odoRead.aiValueOf와 같은 규칙 */
export function usableValue(ai: OdoAi | null | undefined): number | null {
  if (!ai || ai.value == null) return null;
  if (ai.displayRead === 'NONE' || ai.displayRead === 'TRIP' || ai.displayRead === 'RANGE') return null;
  return ai.value;
}

export interface ReadingNotice {
  /** band: 숫자 칸 위 띠(notice-danger), line: 숫자 칸 아래 한 줄(field-warn), info: 진행 중 한 줄 */
  kind: 'band' | 'line' | 'info';
  text: string;
}

/**
 * 지금 상태에서 보일 한 줄(06-screens 1절 "알림은 가장 작은 것부터", 목업 03c·05c·05d).
 * - 읽는 중 5초 지남: CAP-03(info)
 * - 실패·포기·취소: CAP-15(band). 서버가 준 문구가 있으면 그것(시간 초과 등)은 line
 * - 구간 거리 CAP-13 / 주행 가능 거리 CAP-14 / 못 찾음 CAP-12: band
 * - 확신 낮음: CAP-11(line)
 * - HEIC: 형식 안내(line)
 */
export function readingNotice(s: ReadingSnapshot): ReadingNotice | null {
  const r = s.reading;
  switch (s.phase) {
    case 'uploading':
    case 'pending':
      return s.slow ? { kind: 'info', text: MSG.CAP_03 } : null;
    case 'gaveUp':
    case 'cancelled':
    case 'error':
      return { kind: 'band', text: MSG.CAP_15 };
    case 'failed':
      return r?.extractError?.code === 'AI_TIMEOUT' ? { kind: 'line', text: r.extractError.message } : { kind: 'band', text: MSG.CAP_15 };
    case 'skipped':
      return { kind: 'line', text: r?.retakeReason || MSG.CAP_AI_FAIL };
    case 'done': {
      const d = r?.odoAi?.displayRead;
      if (d === 'TRIP') return { kind: 'band', text: MSG.CAP_13 };
      if (d === 'RANGE') return { kind: 'band', text: MSG.CAP_14 };
      if (s.aiValue == null) return { kind: 'band', text: MSG.CAP_12 };
      if (r?.odoAi?.confidence === 'low') return { kind: 'line', text: MSG.CAP_11 };
      return null;
    }
    default:
      return null;
  }
}

/** 시험·다른 출처용으로 바꿀 수 있는 의존(기본은 v2.ts의 API) */
export interface ReadingDeps {
  upload: (file: File, opts: { vehicleId: string; side: PhotoSide; replaces?: string | null; rotation?: Rotation; signal?: AbortSignal }) => Promise<PhotoReading>;
  get: (photoId: string, signal?: AbortSignal) => Promise<PhotoReading>;
  cancel: (photoId: string) => Promise<unknown>;
  config: () => Promise<ReadingConfig>;
  now: () => number;
}

const DEFAULT_DEPS: ReadingDeps = {
  upload: (file, opts) => uploadOriginalOdoPhoto(file, opts),
  get: getPhotoReading,
  cancel: cancelPhotoReading,
  config: getReadingConfig,
  now: () => Date.now(),
};

export interface OdoReadingTaskOptions {
  /** 상태가 바뀔 때마다 */
  onChange?: (s: ReadingSnapshot) => void;
  /**
   * 이번 사진의 판독이 끝났을 때 한 번(늦게 와도, 다시 찍기 전 사진의 결과는 오지 않음).
   * 화면은 사용자가 숫자 칸을 건드리지 않았을 때만 칸을 채운다(07-ai "늦게 온 결과").
   */
  onSettled?: (s: ReadingSnapshot) => void;
  /** 저장하지 않고 떠날 때 판독을 멈출지(기본 true). 붙인 사진은 이 값과 상관없이 멈추지 않는다 */
  cancelOnLeave?: boolean;
  deps?: Partial<ReadingDeps>;
}

/** 칸 하나(출발 계기판, 도착 계기판 …)의 판독. 다시 찍으면 같은 객체로 start를 다시 부른다 */
export class OdoReadingTask {
  private s: ReadingSnapshot = IDLE_READING;
  private readonly deps: ReadingDeps;
  private cfg: ReadingConfig = READING_DEFAULTS;
  private gen = 0; // 사진마다 하나씩 올림. 늦게 온 앞 사진의 응답을 버린다
  private startedAt = 0;
  private ctrl: AbortController | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  private disposed = false;

  constructor(private readonly opts: OdoReadingTaskOptions = {}) {
    this.deps = { ...DEFAULT_DEPS, ...opts.deps };
  }

  get snapshot(): ReadingSnapshot {
    return this.s;
  }

  /**
   * 사진을 올리고 판독을 시작한다(기다리지 않음). 앞 사진이 있으면 replaces로 보내 그 판독을 멈춘다
   * (앞 사진을 이미 저장에 붙였으면 보내지 않음).
   */
  async start(file: File, opts: { vehicleId: string; side: PhotoSide; rotation?: Rotation }): Promise<void> {
    const prev = this.s;
    this.stopWork();
    this.disposed = false;
    const gen = ++this.gen;
    this.cfg = await this.deps.config().catch(() => READING_DEFAULTS);
    if (gen !== this.gen) return;
    this.startedAt = this.deps.now();
    this.set({ ...IDLE_READING, phase: 'uploading' });
    this.armTimers(gen);
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    const replaces = prev.photoId && !prev.attached && (prev.phase === 'pending' || prev.phase === 'uploading') ? prev.photoId : null;
    try {
      const r = await this.deps.upload(file, { vehicleId: opts.vehicleId, side: opts.side, replaces, rotation: opts.rotation, signal: ctrl.signal });
      if (gen !== this.gen) return;
      this.ctrl = null;
      this.apply(gen, r);
    } catch (err) {
      if (gen !== this.gen) return;
      this.ctrl = null;
      if (isAborted(err) && this.s.phase === 'gaveUp') return; // 포기해서 끊은 것
      this.clearTimers();
      this.set({ ...this.s, phase: 'error', error: err });
    }
  }

  /**
   * 이 사진을 넣어 저장 요청을 보낸다. 이제 포기 시간이 지나거나 화면을 떠나도 판독을 멈추지 않는다.
   * 저장 요청 직전에 부르고, 저장이 실패하면 detach()로 되돌린다.
   */
  attach(): void {
    if (!this.s.photoId) return;
    this.set({ ...this.s, attached: true });
  }

  /** 저장 요청이 실패했을 때 attach()를 되돌려 포기 타이머·화면 이탈 취소가 다시 동작하게 한다 */
  detach(): void {
    if (!this.s.attached) return;
    const { photoId } = this.s;
    const reading = isReading(this.s);
    this.set({ ...this.s, attached: false });
    if (this.disposed) {
      if (reading && photoId && this.opts.cancelOnLeave !== false) {
        void this.deps.cancel(photoId).catch(() => undefined);
      }
      return;
    }
    if (reading) {
      if (this.s.phase === 'pending' && this.s.photoId && !this.polling && !this.pollTimer) {
        this.schedulePoll(this.gen);
      }
      this.checkStage(this.gen);
    }
  }

  /** 지금 포기한다(사용자가 "직접 입력"을 눌러 읽기를 그만둘 때도). 붙인 사진이면 조회만 멈춘다 */
  giveUp(): void {
    if (!isReading(this.s)) return;
    const { photoId, attached } = this.s;
    this.stopWork();
    if (attached) {
      this.set({ ...this.s, elapsedMs: this.elapsed() });
      return;
    }
    this.set({ ...this.s, phase: 'gaveUp', elapsedMs: this.elapsed(), slow: true, manualOpen: true });
    if (photoId) void this.deps.cancel(photoId).catch(() => undefined);
  }

  /**
   * 화면이 사라진다(언마운트). 조회와 타이머를 멈춘다. 읽는 중이고 저장에 붙이지 않았으면 판독을 멈춘다
   * (cancelOnLeave). 붙인 사진은 서버가 끝까지 읽는다.
   */
  leave(): void {
    const { photoId, attached } = this.s;
    const reading = isReading(this.s);
    this.stopWork();
    this.gen++;
    this.disposed = true;
    if (reading && !attached && photoId && this.opts.cancelOnLeave !== false) void this.deps.cancel(photoId).catch(() => undefined);
  }

  /** 앱으로 돌아옴(visibilitychange). 바로 한 번 묻고, 이미 지난 단계는 바로 반영한다 */
  wake(): void {
    if (this.disposed || !isReading(this.s)) return;
    const gen = this.gen;
    if (this.s.photoId && !this.polling) {
      if (this.pollTimer) clearTimeout(this.pollTimer);
      this.pollTimer = null;
      void this.poll(gen).then(() => this.checkStage(gen));
    } else {
      this.checkStage(gen);
    }
  }

  /** 칸을 비운다(사진 지움). 읽는 중이고 붙이지 않았으면 판독도 멈춘다 */
  reset(): void {
    const { photoId, attached } = this.s;
    const reading = isReading(this.s);
    this.stopWork();
    this.gen++;
    this.set(IDLE_READING);
    if (reading && !attached && photoId) void this.deps.cancel(photoId).catch(() => undefined);
  }

  // ───────── 속 ─────────

  private elapsed() {
    return this.startedAt ? this.deps.now() - this.startedAt : 0;
  }

  private set(next: ReadingSnapshot) {
    this.s = next;
    this.opts.onChange?.(next);
  }

  private apply(gen: number, r: PhotoReading) {
    if (gen !== this.gen) return;
    // 포기한 뒤에 온 응답(포기 직전에 이미 받아 둔 업로드·조회 응답 포함)은 어떤 상태든 버린다.
    // 사용자는 이미 직접 입력으로 넘어갔고 서버에는 취소를 보냈다
    if (this.s.phase === 'gaveUp') {
      // 업로드 중에 포기해 그때는 사진 ID가 없었으면, 이제 알게 된 ID로 취소를 보낸다
      if (!this.s.photoId && r.photoId && (r.readStatus ?? 'done') === 'pending') void this.deps.cancel(r.photoId).catch(() => undefined);
      return;
    }
    const status = r.readStatus ?? 'done';
    const base = { ...this.s, photoId: r.photoId || this.s.photoId, reading: r, elapsedMs: this.elapsed() };
    if (status === 'pending') {
      this.set({ ...base, phase: 'pending' });
      this.schedulePoll(gen);
      return;
    }
    this.clearTimers();
    const phase: ReadingPhase = status === 'done' ? 'done' : status === 'skipped' ? 'skipped' : status === 'cancelled' ? 'cancelled' : 'failed';
    const settled: ReadingSnapshot = { ...base, phase, aiValue: status === 'done' ? usableValue(r.odoAi) : null };
    this.set(settled);
    this.opts.onSettled?.(settled);
  }

  private schedulePoll(gen: number) {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.poll(gen);
    }, this.cfg.pollMs);
  }

  private async poll(gen: number): Promise<void> {
    const id = this.s.photoId;
    if (!id || gen !== this.gen || this.polling) return;
    this.polling = true;
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    try {
      const r = await this.deps.get(id, ctrl.signal);
      if (gen !== this.gen) return;
      this.apply(gen, r);
    } catch (err) {
      if (gen !== this.gen || isAborted(err)) return;
      // 한 번 실패한 조회는 다음 차례에 다시 묻는다(포기 시간이 끝을 정한다)
      if (isReading(this.s)) this.schedulePoll(gen);
    } finally {
      this.polling = false;
      if (this.ctrl === ctrl) this.ctrl = null;
    }
  }

  /** 타이머 셋. 휴대폰이 잠깐 백그라운드에 가면 늦게 울릴 수 있어 wake()가 다시 본다 */
  /**
   * 다음 단계 시각에 한 번 깨어나고, 깨어날 때마다 그다음 단계를 다시 건다.
   * 타이머는 몇 ms 일찍 울릴 수 있다. 단계마다 타이머를 하나씩만 걸어 두면 그때 "아직 안 됨"으로 지나가
   * 다음 단계까지(10초 단계를 놓치면 30초까지) 화면이 바뀌지 않는다.
   */
  private armTimers(gen: number) {
    this.clearTimers();
    const e = this.elapsed();
    const stages = [this.cfg.slowMs, this.cfg.manualMs, this.cfg.giveUpMs, this.cfg.giveUpMs + this.cfg.serverTimeoutMs];
    const next = stages.find((ms) => ms > e);
    if (next == null) return;
    this.timers.push(setTimeout(() => this.checkStage(gen), Math.max(5, next - e + 5)));
  }

  private checkStage(gen: number) {
    if (gen !== this.gen || !isReading(this.s)) return;
    const e = this.elapsed();
    if (e >= this.cfg.giveUpMs && !this.s.attached) {
      this.giveUp();
      return;
    }
    const slow = e >= this.cfg.slowMs;
    const manualOpen = e >= this.cfg.manualMs;
    if (slow !== this.s.slow || manualOpen !== this.s.manualOpen) this.set({ ...this.s, slow, manualOpen, elapsedMs: e });
    // 붙인 사진은 서버 제한 시간까지만 묻는다(그 뒤엔 서버가 failed로 정함. 결과는 운행에서 본다)
    if (this.s.attached && e >= this.cfg.giveUpMs + this.cfg.serverTimeoutMs) {
      this.stopWork();
      return;
    }
    this.armTimers(gen);
  }

  private clearTimers() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  private stopWork() {
    this.clearTimers();
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    this.ctrl?.abort();
    this.ctrl = null;
    this.polling = false;
  }
}

/**
 * 저장된 사진(운행에 붙은 것)의 판독이 끝날 때까지 묻는다. 정리하기·홈처럼 "떠난 뒤에 온 결과"를 볼 때.
 * 취소하지 않는다. 돌려준 함수를 부르면 묻기를 멈춘다.
 */
export function watchReading(photoId: string, onDone: (r: PhotoReading) => void, deps: Partial<ReadingDeps> = {}): () => void {
  const d = { ...DEFAULT_DEPS, ...deps };
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const ctrl = new AbortController();
  const startedAt = d.now();
  const loop = async () => {
    const cfg = await d.config().catch(() => READING_DEFAULTS);
    const limit = cfg.requestTimeoutMs + cfg.serverTimeoutMs;
    while (!stopped) {
      try {
        const r = await d.get(photoId, ctrl.signal);
        if (stopped) return;
        if (r.readStatus !== 'pending') {
          onDone(r);
          return;
        }
      } catch (err) {
        if (stopped || isAborted(err)) return;
      }
      if (d.now() - startedAt > limit) return;
      await new Promise<void>((res) => {
        timer = setTimeout(res, cfg.pollMs * 2);
      });
    }
  };
  void loop();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    ctrl.abort();
  };
}
