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
  // Previous step's plan: holes whose content changed cross-fade between before and after.
  let prevIdx = shown - 1;
  while (prevIdx > 0 && !frames[prevIdx].snap) prevIdx--;
  const prevSnap = shown > 0 && prevIdx >= 0 ? frames[prevIdx].snap : undefined;
  const compare = useMemo(() => {
    if (!snap || !prevSnap) return undefined;
    const key = (p: typeof snap) => {
      const m = new Map<string, string>();
      for (const x of p.s) m.set(x[1], [...(m.get(x[1]) ? [m.get(x[1])] : []), `${x[0]}/${x[2]}/${x[3]}/${x[4]}`].join(';'));
      return m;
    };
    const a = key(prevSnap), b = key(snap);
    const changed = new Set([...a.keys(), ...b.keys()].filter((h) => a.get(h) !== b.get(h)));
    return changed.size ? { before: stateAt(state, prevSnap).slots, changed } : undefined;
  }, [snap, prevSnap, state]);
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
        {compare && <div className="muted small">바뀐 위치({compare.changed.size}곳, 점선 원)는 변경 전 ↔ 변경 후가 천천히 번갈아 보입니다.</div>}
        {f.derived && <div className="muted small">재현 기능 이전의 기록이라 Before/After 내용으로 화면을 재구성했습니다.</div>}
      </div>
      <div className="rp-grid">
        {view ? (
          <PlanGrid key={i} state={view} slots={view.slots} compare={compare} readOnly showAnchors onTapSlot={noop} onTapHole={noop} onDrop={noop} />
        ) : <div className="muted">표시할 화면 상태가 없습니다.</div>}
      </div>
      <div className="muted small">재현 보기는 읽기 전용입니다. 현재 케이스는 바뀌지 않습니다. 키보드 ← → 로도 이동합니다. · 버전 {__BUILD_TIME__}</div>
    </div>
  );
}
