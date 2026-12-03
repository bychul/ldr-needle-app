import { useEffect, useMemo, useState } from 'react';
import type { CaseState } from '../domain/types';
import { replayFrames, stateAt } from '../domain/replay';
import { auditText } from '../auditText';
import { PlanGrid } from './PlanGrid';

const noop = () => {};

/** Audit log replayed one event at a time on a read-only grid. The open case is never changed. */
export function ReplayScreen({ state, onClose }: { state: CaseState; onClose: () => void }) {
  const frames = useMemo(() => replayFrames(state), [state]);
  const [i, setI] = useState(0);
  const go = (n: number) => setI(Math.max(0, Math.min(frames.length - 1, n)));
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'ArrowRight') setI((x) => Math.min(frames.length - 1, x + 1)); if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1)); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [frames.length]);
  // The nearest earlier frame with a snapshot (events recorded before snapshots existed show the last known grid).
  let shown = i;
  while (shown > 0 && !frames[shown].snap) shown--;
  const f = frames[i];
  const snap = frames[shown]?.snap;
  const view = snap ? stateAt(state, snap) : undefined;
  const after = f.event.after as { hole?: string; slot?: number } | null;
  const cur = view?.slots.find((x) => (after?.slot !== undefined && x.displayNumber === after.slot) || (after?.hole && x.hole === after.hole));
  const hasSnaps = frames.some((x, k) => k > 0 && x.snap);
  return (
    <div className="replay">
      <div className="rp-bar">
        <button onClick={onClose}>◀ Audit log</button>
        <span className="rp-pos"><b>{i + 1}</b> / {frames.length}</span>
        <span className="tb-spacer" />
        <button onClick={() => go(0)} aria-label="First">⏮</button>
        <button onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous">◀</button>
        <button className="primary" onClick={() => go(i + 1)} disabled={i === frames.length - 1} aria-label="Next">▶</button>
        <button onClick={() => go(frames.length - 1)} aria-label="Last">⏭</button>
      </div>
      <input className="rp-slider" type="range" min={0} max={frames.length - 1} value={i} onChange={(e) => go(Number(e.target.value))} aria-label="Replay position" />
      <div className="rp-event">
        <span className="muted">{new Date(f.event.at).toLocaleTimeString()}</span> <b>{f.event.action}</b>
        <div>{auditText(f.event.action, f.event.before)} → <b>{auditText(f.event.action, f.event.after)}</b></div>
        {f.event.reason && <div className="muted small">{f.event.reason}</div>}
        {!f.snap && <div className="warn small">이 기록에는 화면 상태가 저장돼 있지 않아 직전 상태를 보여 줍니다.</div>}
        {!hasSnaps && frames.length > 1 && <div className="muted small">이 케이스는 재현 기능 이전에 기록돼 Pre-plan 화면만 재현됩니다. 이후 기록부터 단계별로 재현됩니다.</div>}
      </div>
      <div className="rp-grid">
        {view ? (
          <PlanGrid state={view} slots={view.slots} currentId={cur?.id} selectedId={cur?.id} readOnly showAnchors onTapSlot={noop} onTapHole={noop} onDrop={noop} />
        ) : <div className="muted">표시할 화면 상태가 없습니다.</div>}
      </div>
      <div className="muted small">재현 보기는 읽기 전용입니다. 현재 케이스는 바뀌지 않습니다. 키보드 ← → 로도 이동합니다.</div>
    </div>
  );
}
