// 주유 영수증 단계(mockups/work-site-m m5-end-3a-pick, 3b-receipt, 3c-receipts). 도착 3단계와 운행 중 화면이 같이 쓴다.
// 고르기 시트(사진 찍기 · 앨범에서 고르기(여러 장) · 직접 입력) → 한 장씩 "읽은 값 확인" → 모음(합계 · 수정 · 한 장 더).
import { Camera, Images, Plus, ReceiptText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Fuel } from '../../api/types';
import { km } from '../../format';
import { MSG } from '../../messages';
import type { ReceiptEntry, UseReceiptBatchResult } from '../more/useReceiptReading';
import { DmSeg, DmSheet } from './dm';
import { fuelTotals, litersNumber, litersText } from './dmLogic';

const M = MSG.DM;

/** 영수증 고르기 시트. 고른 파일을 batch에 넣고 onAdded(새로 들어온 첫 순번)를 부른다 */
export function ReceiptPickSheet({ batch, onClose, onAdded }: { batch: UseReceiptBatchResult; onClose: () => void; onAdded: (firstIndex: number) => void }) {
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const add = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const first = batch.entries.length;
    batch.addFiles(files);
    onAdded(first);
  };
  return (
    <DmSheet title={M.addReceiptBtn} onClose={onClose}>
      <input ref={camera} className="sr-only" type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden="true" onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
      <input ref={album} className="sr-only" type="file" accept="image/*" multiple tabIndex={-1} aria-hidden="true" onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
      <div className="dm-stack">
        <button type="button" className="dm-btn dm-btn-sec dm-btn-block" onClick={() => camera.current?.click()}>
          <Camera size={22} strokeWidth={1.75} aria-hidden="true" />
          {M.takePhoto}
        </button>
        <button type="button" className="dm-btn dm-btn-sec dm-btn-block" onClick={() => album.current?.click()}>
          <Images size={22} strokeWidth={1.75} aria-hidden="true" />
          {M.pickAlbum}
        </button>
      </div>
      <div className="dm-center" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="dm-btn-text"
          onClick={() => {
            const first = batch.entries.length;
            batch.addManual({ liters: null, amount: null, card: batch.defaultCard });
            onAdded(first);
          }}
        >
          {M.manual}
        </button>
      </div>
    </DmSheet>
  );
}

const waiting = (e: ReceiptEntry) => e.status === 'waiting' || e.status === 'reading';

/** 영수증 한 장 확인(바 버튼은 화면이 둔다) */
export function ReceiptOne({
  batch,
  entry,
  index,
  total,
  onRemoved,
  showErrors = false,
}: {
  batch: UseReceiptBatchResult;
  entry: ReceiptEntry;
  index: number;
  total: number;
  onRemoved: () => void;
  /** 바 버튼을 눌렀는데 빈 칸이 있으면 칸 아래 오류 */
  showErrors?: boolean;
}) {
  const [liters, setLiters] = useState(entry.liters != null ? String(entry.liters) : '');
  const [amount, setAmount] = useState(entry.amount != null ? String(entry.amount) : '');
  const touched = useRef(false);
  const busy = waiting(entry);
  // 주유량만 있고 금액이 비면 서버가 받지 않는다: 금액 칸 아래에 알린다
  const amountMissing = !busy && litersNumber(liters) != null && amount === '' && (showErrors || touched.current);

  // 읽기가 끝나 값이 들어오면(아직 손대지 않았을 때만) 칸을 채운다
  useEffect(() => {
    if (touched.current) return;
    setLiters(entry.liters != null ? String(entry.liters) : '');
    setAmount(entry.amount != null ? String(entry.amount) : '');
  }, [entry.liters, entry.amount]);

  const push = (l: string, a: string, card: Fuel['card']) => {
    batch.updateEntry(entry.id, { liters: litersNumber(l), amount: a === '' ? null : Number(a.replace(/[^\d]/g, '')), card });
  };

  return (
    <>
      <p className="dm-q-pre dm-num">{M.receiptNo(index + 1, total)}</p>
      <h2 className="dm-q">{entry.file || entry.receiptPhotoId ? M.receiptAsk : M.receiptManualAsk}</h2>
      <div className="dm-rcp-one">
        {(entry.file || entry.previewUrl || entry.receiptUrl) && (
          <div className="dm-rcp-photo" role="img" aria-label={M.receiptPhoto}>
            {entry.previewUrl || entry.receiptUrl ? <img src={entry.previewUrl ?? entry.receiptUrl ?? ''} alt="" /> : <span>{M.receiptPhoto}</span>}
          </div>
        )}
        <div className="dm-rcp-fields">
          <div className="dm-field">
            <label htmlFor={`rl-${entry.id}`}>{M.liters}</label>
            <div className="dm-input-wrap">
              <input
                id={`rl-${entry.id}`}
                inputMode="decimal"
                value={liters}
                placeholder={busy ? M.reading : ''}
                disabled={busy}
                autoComplete="off"
                onChange={(e) => {
                  touched.current = true;
                  const v = e.target.value.replace(/[^\d.]/g, '').slice(0, 6);
                  setLiters(v);
                  push(v, amount, entry.card);
                }}
              />
              <span className="dm-unit">L</span>
            </div>
          </div>
          <div className="dm-field">
            <label htmlFor={`ra-${entry.id}`}>{M.amount}</label>
            <div className="dm-input-wrap">
              <input
                id={`ra-${entry.id}`}
                inputMode="numeric"
                value={amount === '' ? '' : km(Number(amount))}
                placeholder={busy ? M.reading : ''}
                disabled={busy}
                aria-invalid={amountMissing || undefined}
                aria-describedby={amountMissing ? `ra-err-${entry.id}` : undefined}
                autoComplete="off"
                onChange={(e) => {
                  touched.current = true;
                  const v = e.target.value.replace(/[^\d]/g, '').slice(0, 8);
                  setAmount(v);
                  push(liters, v, entry.card);
                }}
              />
              <span className="dm-unit">원</span>
            </div>
            {amountMissing && (
              <p className="dm-field-error" id={`ra-err-${entry.id}`}>
                {M.amountNeeded}
              </p>
            )}
          </div>
        </div>
      </div>
      {entry.detailNote && entry.detailNote.tone !== 'hint' && <p className={`dm-help ${entry.detailNote.tone === 'error' ? 'err' : 'warn'}`}>{entry.detailNote.text}</p>}
      <div className="dm-field" style={{ marginTop: 16 }}>
        <span className="dm-label">{M.card}</span>
        <DmSeg
          label={M.card}
          value={entry.card}
          disabled={busy}
          options={[
            { value: 'corporate', label: M.corpCard },
            { value: 'personal', label: M.personalCard },
          ]}
          onChange={(c) => push(liters, amount, c)}
        />
      </div>
      <div className="dm-center">
        <button
          type="button"
          className="dm-btn-text muted"
          onClick={() => {
            batch.removeEntry(entry.id);
            onRemoved();
          }}
        >
          {M.remove}
        </button>
      </div>
    </>
  );
}

/** 영수증 모음: 제목(n장) + 합계 + 줄마다 [수정] + [한 장 더] */
export function ReceiptList({ batch, onEdit, onMore }: { batch: UseReceiptBatchResult; onEdit: (i: number) => void; onMore: () => void }) {
  const list = batch.entries;
  const t = fuelTotals(list);
  return (
    <>
      <h2 className="dm-q">{M.receiptsTitle(list.length)}</h2>
      <p className="dm-q-sub dm-num">{M.receiptsSum(t.liters, t.amount)}</p>
      {list.length > 0 && (
        <div className="dm-panel" style={{ marginTop: 20 }}>
          {list.map((e, i) => (
            <div key={e.id} className="dm-li">
              <span className="dm-ic-circle">
                <ReceiptText size={20} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <div className="dm-li-main">
                <p className="dm-l1 dm-num">{waiting(e) ? M.reading : M.receiptRow(litersText(e.liters), e.amount != null ? `${km(e.amount)}원` : '-')}</p>
                <p className="dm-l3">{e.card === 'personal' ? M.personalCard : M.corpCard}</p>
              </div>
              <button type="button" className="dm-btn-text" onClick={() => onEdit(i)}>
                {M.edit}
              </button>
            </div>
          ))}
        </div>
      )}
      <button type="button" className="dm-btn dm-btn-sec dm-btn-block" style={{ marginTop: 12 }} onClick={onMore}>
        <Plus size={22} strokeWidth={1.75} aria-hidden="true" />
        {M.oneMore}
      </button>
      {batch.notice && <p className="dm-help warn">{batch.notice}</p>}
    </>
  );
}
