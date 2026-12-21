/**
 * 저장과 주기적인 다시 읽기가 겹치지 않게 한다(정리하기의 5초 다시 읽기, code-review 2-4).
 * 저장 중에는 묻지 않고, 묻는 사이에 저장이 시작됐던 응답은 쓰지 않는다(저장 결과가 목록을 정한다).
 */
export class PollGate {
  private saving = false;
  private seq = 0;

  beginSave(): void {
    this.saving = true;
    this.seq += 1;
  }

  endSave(): void {
    this.saving = false;
  }

  /** 지금 물어도 되면 표 번호, 저장 중이면 null */
  ticket(): number | null {
    return this.saving ? null : this.seq;
  }

  /** 이 표로 받은 응답을 목록에 넣어도 되는가 */
  fresh(ticket: number): boolean {
    return !this.saving && ticket === this.seq;
  }
}
