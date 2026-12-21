// 운행 중 화면(SCR-D04)의 주유 바로 저장. React 없이 돌아서 pnpm check가 같은 코드를 점검한다.
// 규칙: 바뀐 내용은 한 번만 자동으로 보낸다. 실패하면 같은 내용을 저절로 다시 보내지 않고 [다시 시도]를 기다린다.
// (전에는 화면이 그릴 때마다 저장 함수가 새로 만들어져 실패 → 다시 그림 → 다시 저장이 끝없이 돌았다.)
// 주유량만 있고 금액이 빈 줄은 서버가 400으로 막으므로 보내지 않고 missingAmount로 알린다.
import type { Fuel } from '../../api/types';

export type FuelSyncResult =
  | { kind: 'sent' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'missingAmount'; index: number }
  | { kind: 'skipped' };

export interface FuelSyncDeps {
  toFuels: () => Fuel[];
  /** 금액이 빈 줄 순번(없으면 -1) */
  missingIndex: () => number;
  send: (fuels: Fuel[]) => Promise<void>;
}

export class FuelSync {
  private seq = 0;
  private tried = 0;
  private saved = 0;
  private running = false;

  constructor(private deps: FuelSyncDeps) {}

  /** 주유 목록이 바뀜 */
  changed() {
    this.seq += 1;
  }

  /** 저장하지 못한 바뀐 내용이 있나 */
  get dirty(): boolean {
    return this.seq > this.saved;
  }

  /** 자동 저장: 바뀐 뒤 아직 보내 보지 않은 내용만. 실패한 내용은 다시 보내지 않는다 */
  auto(): Promise<FuelSyncResult> {
    if (this.running || this.seq <= this.tried) return Promise.resolve({ kind: 'skipped' });
    return this.run();
  }

  /** [다시 시도]: 저장하지 못한 내용이 있으면 한 번 더 */
  retry(): Promise<FuelSyncResult> {
    if (this.running || !this.dirty) return Promise.resolve({ kind: 'skipped' });
    return this.run();
  }

  private async run(): Promise<FuelSyncResult> {
    const seq = this.seq;
    this.tried = seq;
    const missing = this.deps.missingIndex();
    if (missing >= 0) return { kind: 'missingAmount', index: missing };
    this.running = true;
    let result: FuelSyncResult;
    try {
      await this.deps.send(this.deps.toFuels());
      this.saved = Math.max(this.saved, seq);
      result = { kind: 'sent' };
    } catch (error) {
      result = { kind: 'failed', error };
    } finally {
      this.running = false;
    }
    // 보내는 동안 또 바뀌었으면 새 내용으로 한 번 더(바뀐 만큼만 돈다)
    if (this.seq > this.tried) return this.run();
    return result;
  }
}
