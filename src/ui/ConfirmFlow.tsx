// "최종 플랜 확정 → 시술" checks (user 2026-12-03, shortened 2026-12-18): 1) no anchoring needle chosen → go on or go
// back and set one; 2) offer a tray-order rearrangement (#1-15 first) per seed count
// (2026-12-18: needle numbers only, no tick boxes — 유지 keeps, 변경 applies all). Short sheets docked under the grid.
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

  if (step === 'anchor') return (
    <Modal dock title="앵커링 니들 없이 진행하시겠습니까?" tone="warn" onClose={onCancel} actions={<>
      <button onClick={onCancel}>취소 · 지정</button>
      <button className="primary" onClick={() => (items.length ? setStep('list') : onConfirm([]))}>진행</button>
    </>}>{null}</Modal>
  );

  // One line per change (user 2026-12-18): only needle numbers — a swap as "#19 ↔ #14", a replacement as "#21 → #5".
  // The positions are on the grid; the seed count is shown so the two needles can be checked to match.
  const rows: { seeds: number; a: string; b: string; swap: boolean }[] = [];
  const done = new Set<string>();
  for (const x of items) {
    if (done.has(x.slotId)) continue;
    done.add(x.slotId);
    const back = items.find((o) => !done.has(o.slotId) && o.from === x.to && o.to === x.from);
    if (back) done.add(back.slotId);
    rows.push({ seeds: x.seeds, a: x.from, b: x.to, swap: !!back });
  }
  const tray = (id: string) => (trayOf(id) ? <small className="ro-tray">{trayOf(id)}판</small> : null);
  return (
    <Modal dock title="니들을 판 순서대로 재배열할까요?" onClose={onCancel} actions={<>
      <button onClick={onCancel}>취소</button>
      <button onClick={() => onConfirm([])}>유지</button>
      <button className="primary" onClick={() => onConfirm(items)}>변경</button>
    </>}>
      <div className="ro-list">
        {rows.map((r) => (
          <div key={r.a + r.b} className="ro-item">
            <span className="ro-seed">{r.seeds} seed</span>
            <b>#{r.a}</b>{tray(r.a)}<span className="ro-op">{r.swap ? '↔' : '→'}</span><b>#{r.b}</b>{tray(r.b)}
          </div>
        ))}
      </div>
    </Modal>
  );
}
