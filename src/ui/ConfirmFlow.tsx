// "최종 플랜 확정 → 시술" checks (user 2026-12-03, shortened 2026-12-18): 1) no anchoring needle chosen → go on or go
// back and set one; 2) offer a tray-order rearrangement (#1-15 first) per seed count, each item ticked before it is
// applied. Both are short sheets docked at the bottom so the needle grid stays visible.
import { useMemo, useState } from 'react';
import { proposeTrayOrder, trayOf, type ReorderItem } from '../domain/actions';
import type { CaseState } from '../domain/types';
import { Modal } from './Modal';

export function ConfirmFlow({ state, onCancel, onConfirm }: {
  state: CaseState;
  onCancel: () => void;
  /** Go to the implant phase, after applying the rearrangement when items are given. */
  onConfirm: (items: ReorderItem[]) => void;
}) {
  const items = useMemo(() => proposeTrayOrder(state), [state]);
  const [step, setStep] = useState<'anchor' | 'list'>(() => (!(state.anchors ?? []).length ? 'anchor' : 'list'));
  const [checked, setChecked] = useState<Set<string>>(new Set());

  if (step === 'anchor') return (
    <Modal dock title="앵커링 니들 없이 진행하시겠습니까?" tone="warn" onClose={onCancel} actions={<>
      <button onClick={onCancel}>취소 · 지정</button>
      <button className="primary" onClick={() => (items.length ? setStep('list') : onConfirm([]))}>진행</button>
    </>}>{null}</Modal>
  );

  const seeds = [...new Set(items.map((x) => x.seeds))].sort((a, b) => a - b);
  const freed = [...new Set(items.map((x) => x.from))].filter((id) => !items.some((x) => x.to === id)).sort((a, b) => Number(a) - Number(b));
  const tray = (id: string) => (trayOf(id) ? <small className="ro-tray">{trayOf(id)}판</small> : null);
  const all = checked.size === items.length;
  const toggle = (id: string) => setChecked((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <Modal dock title="니들을 판 순서대로 재배열할까요?" onClose={onCancel} actions={<>
      <button onClick={onCancel}>취소</button>
      <button onClick={() => onConfirm([])}>유지</button>
      <button className="primary" disabled={!all} onClick={() => onConfirm(items)}>변경{all ? '' : ` (${checked.size}/${items.length})`}</button>
    </>}>
      {seeds.map((k) => (
        <section key={k} className="ro-group">
          <h3>{k} seed</h3>
          {items.filter((x) => x.seeds === k).map((x) => (
            <label key={x.slotId} className={`ro-row ${checked.has(x.slotId) ? 'on' : ''}`}>
              <input type="checkbox" checked={checked.has(x.slotId)} onChange={() => toggle(x.slotId)} />
              <span className="ro-pos">화면 <b>{x.dn}</b> · {x.hole}</span>
              <span className="ro-chg"><s>#{x.from}</s>{tray(x.from)} → <b>#{x.to}</b>{tray(x.to)}</span>
            </label>
          ))}
        </section>
      ))}
      {freed.length > 0 && <p className="muted small">재고로 돌아감: {freed.map((id) => `#${id}`).join(', ')}</p>}
    </Modal>
  );
}
