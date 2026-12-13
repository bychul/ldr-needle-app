// "최종 플랜 확정 → 시술" checks (user 2026-12-03): 1) no anchoring needle chosen → go on or go back and set one;
// 2) always show the tray layout (#1-15, #16-30, #31-…) and offer a tray-order rearrangement (#1-15 first) per seed
// count when one helps, each item ticked before it is applied (user 2026-12-13: the tray check must always appear).
import { useMemo, useState } from 'react';
import { proposeTrayOrder, trayLayout, trayOf, type ReorderItem } from '../domain/actions';
import type { CaseState } from '../domain/types';
import { Modal } from './Modal';

type Step = 'anchor' | 'ask' | 'list';

export function ConfirmFlow({ state, onCancel, onConfirm }: {
  state: CaseState;
  onCancel: () => void;
  /** Go to the implant phase, after applying the rearrangement when items are given. */
  onConfirm: (items: ReorderItem[]) => void;
}) {
  const items = useMemo(() => proposeTrayOrder(state), [state]);
  const [step, setStep] = useState<Step>(() => (!(state.anchors ?? []).length ? 'anchor' : 'ask'));
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const layout = useMemo(() => trayLayout(state), [state]);
  const afterAnchor = () => setStep('ask');

  if (step === 'anchor') return (
    <Modal title="앵커링 니들이 지정되지 않았어요" tone="warn" onClose={onCancel} actions={<>
      <button onClick={onCancel}>취소 · 계획에서 지정</button>
      <button className="primary" onClick={afterAnchor}>그대로 진행</button>
    </>}>
      <p>좌·우 앵커링 니들 없이 시술 단계로 넘어갑니다. 지정하려면 취소하고, 계획 화면에서 니들을 누른 뒤 <b>⚓ 앵커링 니들</b>을 체크하세요.</p>
    </Modal>
  );

  const seeds = [...new Set(items.map((x) => x.seeds))].sort((a, b) => a - b);
  const freed = [...new Set(items.map((x) => x.from))].filter((id) => !items.some((x) => x.to === id)).sort((a, b) => Number(a) - Number(b));
  const tray = (id: string) => (trayOf(id) ? <small className="ro-tray">{trayOf(id)}판</small> : null);

  const ids = (l: { seeds: number; ids: string[] }[]) => l.map((g) => (
    <span key={g.seeds} className="tray-g"><b>{g.seeds}s</b> {g.ids.map((id) => `#${id}`).join(' ')}</span>
  ));
  const layoutTable = (
    <table className="tray-table">
      <thead><tr><th>판</th><th>플랜에 사용</th><th>남는 니들</th></tr></thead>
      <tbody>{layout.map((r) => (
        <tr key={r.tray}>
          <td className="tray-n">{r.tray}판<small>#{r.from}-{r.to}</small></td>
          <td>{r.used.length ? ids(r.used) : <span className="muted">없음</span>}</td>
          <td>{r.spare.length ? ids(r.spare) : <span className="muted">없음</span>}</td>
        </tr>
      ))}</tbody>
    </table>
  );

  if (step === 'ask' && !items.length) return (
    <Modal title="니들 판 배열 확인" onClose={onCancel} actions={<>
      <button onClick={onCancel}>취소</button>
      <button className="primary" onClick={() => onConfirm([])}>확인 → 시술</button>
    </>}>
      {layoutTable}
      <p>재배열할 것이 없어요. 같은 시드 수에서 뒤 판 니들을 대신할 앞 판의 남는 니들이 없습니다.</p>
    </Modal>
  );

  if (step === 'ask') return (
    <Modal title="니들을 판 순서대로 재배열할까요?" onClose={onCancel} actions={<>
      <button onClick={onCancel}>취소</button>
      <button onClick={() => onConfirm([])}>아니요, 바로 시술</button>
      <button className="primary" onClick={() => setStep('list')}>제안 보기 ({items.length})</button>
    </>}>
      {layoutTable}
      <p>같은 시드 수끼리 번호가 낮은 판(<b>첫째 판 #1-15</b>)의 니들을 먼저 쓰도록, 뒤 판의 니들만 앞 판에 남는 니들로 바꿉니다(같은 판 안에서는 바꾸지 않음, 바꾸는 개수 최소). 화면번호와 위치는 그대로이고, 이미 이식된 니들은 바꾸지 않습니다.</p>
      <p className="muted">{items.length}개 위치의 니들 번호가 바뀝니다 ({seeds.map((k) => `${k} seed ${items.filter((x) => x.seeds === k).length}개`).join(', ')}).</p>
    </Modal>
  );

  const all = checked.size === items.length;
  const toggle = (id: string) => setChecked((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <Modal title="니들 재배열 제안" onClose={onCancel} actions={<>
      <button onClick={onCancel}>취소</button>
      <button className="primary" disabled={!all} onClick={() => onConfirm(items)}>실행 → 시술 {all ? '' : `(${checked.size}/${items.length} 확인)`}</button>
    </>}>
      <p className="muted">항목마다 확인하고 체크하세요. 모두 체크하면 실행할 수 있고, 실행하면 적용된 뒤 시술 단계로 넘어갑니다.</p>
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
      {freed.length > 0 && <p className="muted">쓰지 않게 되는 니들(재고로 돌아감): {freed.map((id) => `#${id}`).join(', ')}</p>}
    </Modal>
  );
}
