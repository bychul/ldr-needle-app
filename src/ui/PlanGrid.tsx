import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { COLUMNS, ROWS, parseHole } from '../domain/template';
import type { CaseState, PlanSlot } from '../domain/types';
import { anchorSideLabel } from '../domain/actions';

const PX = 100; // px per cm in SVG user space
const R = 17; // needle circle radius (hit area is a larger 48×50 box)
const BW = 17; // width of each label box (VariSeed style: [plan#][seeds] above the circle)
const BH = 15;
const VB = { x: -380, y: -585, w: 760, h: 600 }; // x: -3.8..3.8 cm, y: -0.15..5.85 cm (flipped): initial view shows rows up to 5.5
const toX = (cm: number) => cm * PX;
const toY = (cm: number) => -cm * PX;
const DRAG_START_PX = 10;
const CURRENT_SCALE = 1.45; // implant phase: the needle being called is drawn larger
const STACK_DX = 22; // added needle at an implanted hole: half-overlapping, down-right of the implanted one
const STACK_DY = 24;
const K_MAX = 3;
const INITIAL_TOP_ROW = 5.5; // rows 6.0–7.0 are drawn only when zoomed out (k < 1)
const TOP_ROW_Y = -7.0 * PX; // template upper bound; zooming out (k < 1) is allowed until row 7.0 is on screen
// Zoom pivot (user request): D1.0 stays fixed on screen; the grid grows sideways and upward only.
const PIVOT = { x: 0, y: -1.0 * PX };
const LABEL_STRIP_W = 52; // left strip for row labels (stays fixed while zooming)
const LABEL_STRIP_TOP = -0.62 * PX; // row labels are hidden below this (column-label band)

export type Anchor = { left: number; top: number }; // px relative to the grid wrapper
export type DropTarget = { slotId: string } | { hole: string };

type Props = {
  state: CaseState;
  slots: PlanSlot[];
  selectedId?: string;
  selectedHole?: string;
  swapFromId?: string;
  onTapSlot: (id: string, at: Anchor) => void;
  onTapHole: (hole: string, at: Anchor) => void;
  onDrop: (fromSlotId: string, target: DropTarget) => void;
  onViewChange?: () => void;
  showAnchors?: boolean; // implant phase: draw anchoring-needle markers (display only; changed from the call-out panel list)
  currentId?: string; // implant phase: the needle waiting for anchoring/implanting — drawn enlarged with a pulsing halo
  readOnly?: boolean; // implant phase: no drag (adding at empty positions stays allowed)
  compare?: { before: PlanSlot[]; changed: Set<string> }; // replay only: changed holes cross-fade between before and after
  children?: ReactNode; // popover, positioned by the parent with the anchor
};

type View = { k: number };
type Drag = { fromId: string; needleId: string; x: number; y: number; target?: DropTarget; valid: boolean };

export function PlanGrid({ state, slots, selectedId, selectedHole, swapFromId, onTapSlot, onTapHole, onDrop, showAnchors, onViewChange, readOnly, currentId, compare, children }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const gRef = useRef<SVGGElement>(null);
  const [view, setViewRaw] = useState<View>({ k: 1 });
  const [drag, setDrag] = useState<Drag | null>(null);
  // Visible area in SVG user units (the element is usually wider/taller than the viewBox, xMidYMid meet).
  // The black background and the axis strips follow this area, so zoomed crosses never extend past them.
  const [vis, setVis] = useState({ x0: VB.x, y0: VB.y, x1: VB.x + VB.w, y1: VB.y + VB.h });
  useLayoutEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const update = () => {
      const W = el.clientWidth, H = el.clientHeight;
      if (!W || !H) return;
      const s = Math.min(W / VB.w, H / VB.h);
      const vw = W / s, vh = H / s;
      const x0 = VB.x - (vw - VB.w) / 2, y0 = VB.y - (vh - VB.h) / 2;
      setVis({ x0, y0, x1: x0 + vw, y1: y0 + vh });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const kMin = Math.min(0.85, (PIVOT.y - (vis.y0 + 28)) / (PIVOT.y - TOP_ROW_Y));
  const clampK = (k: number) => Math.min(K_MAX, Math.max(kMin, k));
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: boolean; multi: boolean; startDist?: number; startK?: number; last?: { x: number; y: number }; start?: { x: number; y: number }; slotId?: string }>({ moved: false, multi: false });

  const setView = (f: (v: View) => View) => { setViewRaw(f); onViewChange?.(); };
  const occupiedHoles = new Set(slots.map((s) => s.hole));

  const anchorFromClient = (cx: number, cy: number): Anchor => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { left: cx - r.left, top: cy - r.top };
  };
  const toLocal = (cx: number, cy: number) => {
    const m = gRef.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const hitAt = (cx: number, cy: number): DropTarget | undefined => {
    const el = document.elementFromPoint(cx, cy);
    const s = el?.closest('[data-slot]')?.getAttribute('data-slot');
    if (s) return { slotId: s };
    const h = el?.closest('[data-hole]')?.getAttribute('data-hole');
    if (h) return { hole: h };
    return undefined;
  };
  // Implant phase (readOnly): only needles added in the OR may be dragged, to a free hole or onto an implanted
  // position (seed top-up). Planning: any loaded needle; drop on a needle = swap, on a free hole = move.
  const draggable = (slotId?: string) => {
    const s = slots.find((x) => x.id === slotId);
    if (!s || !s.assignedPhysicalId || s.implanted) return undefined;
    return readOnly && !s.addedInOr ? undefined : s;
  };
  const validTarget = (fromId: string, t?: DropTarget) => {
    if (!t) return false;
    if ('hole' in t) return true;
    const s = slots.find((x) => x.id === t.slotId);
    const from = slots.find((x) => x.id === fromId);
    if (!s || !from || s.id === fromId) return false;
    if (readOnly) return s.implanted && s.hole !== from.hole && slots.filter((x) => x.hole === s.hole).every((x) => x.implanted);
    return !s.implanted;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (pointers.current.size === 1) {
      const t = hitAt(e.clientX, e.clientY);
      gesture.current = { moved: false, multi: false, last: { x: e.clientX, y: e.clientY }, start: { x: e.clientX, y: e.clientY }, slotId: t && 'slotId' in t ? t.slotId : undefined };
    }
    if (pointers.current.size === 2) {
      setDrag(null);
      const [a, b] = [...pointers.current.values()];
      gesture.current = { ...gesture.current, multi: true, moved: true, slotId: undefined, startDist: Math.hypot(a.x - b.x, a.y - b.y), startK: view.k, last: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size >= 2 && g.startDist) {
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const k = clampK((g.startK ?? 1) * (Math.hypot(a.x - b.x, a.y - b.y) / g.startDist));
      g.last = mid;
      setView(() => ({ k }));
      return;
    }
    if (!g.last || !g.start) return;
    if (!g.moved && Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) < DRAG_START_PX) return; // tap tolerance
    g.moved = true;
    const src = draggable(g.slotId);
    if (src) {
      // Drag a loaded needle: ghost follows the pointer, target under it is highlighted.
      const p = toLocal(e.clientX, e.clientY);
      const target = hitAt(e.clientX, e.clientY);
      setDrag({ fromId: src.id, needleId: src.assignedPhysicalId!, x: p.x, y: p.y, target, valid: validTarget(src.id, target) });
      return;
    }
    g.last = { x: e.clientX, y: e.clientY }; // no panning: the view is pinned at D1.0
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    const wasTap = pointers.current.size === 1 && !g.multi && !g.moved;
    pointers.current.delete(e.pointerId);
    if (drag && e.type === 'pointerup') {
      const target = hitAt(e.clientX, e.clientY);
      if (validTarget(drag.fromId, target)) onDrop(drag.fromId, target!);
    }
    setDrag(null);
    if (wasTap) {
      const t = hitAt(e.clientX, e.clientY);
      const at = anchorFromClient(e.clientX, e.clientY);
      if (t && 'slotId' in t) onTapSlot(t.slotId, at);
      else if (t) onTapHole(t.hole, at);
    }
    if (pointers.current.size === 0) gesture.current = { moved: false, multi: false };
  };

  const onWheel = (e: React.WheelEvent) => {
    const k = clampK(view.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    setView(() => ({ k }));
  };

  const keyTap = (e: React.KeyboardEvent, fn: (at: Anchor) => void) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    const r = (e.currentTarget as Element).getBoundingClientRect();
    fn(anchorFromClient(r.left + r.width / 2, r.top + r.height / 2));
  };

  const transform = `translate(${PIVOT.x} ${PIVOT.y}) scale(${view.k}) translate(${-PIVOT.x} ${-PIVOT.y})`;
  // Axis labels live outside the zoomed group: fixed strips, positions follow the scale.
  const sx = (x: number) => PIVOT.x + (x - PIVOT.x) * view.k;
  const sy = (y: number) => PIVOT.y + (y - PIVOT.y) * view.k;
  // Row labels sit just left of column A; once zooming pushes column A off screen they pin to the visible left edge.
  const rowLabelX = Math.max(vis.x0 + LABEL_STRIP_W / 2, sx(toX(parseHole(`${COLUMNS[0]}1.0`)!.x)) - 38);
  const stripX = rowLabelX - LABEL_STRIP_W / 2;
  // Stack order at a shared hole = arrival order: the needle planned there stays on the hole; needles moved or added
  // there later (seed top-up) follow in the order they were added (display numbers may be renumbered, so not those).
  const arrival = new Map(state.slots.map((x, i) => [x.id, i]));
  const stackRank = (a: PlanSlot, b: PlanSlot) => Number(!!a.originHole) - Number(!!b.originHole) || arrival.get(a.id)! - arrival.get(b.id)!;
  const stackIndex = (s: PlanSlot) => slots.filter((o) => o.hole === s.hole && o.id !== s.id && stackRank(o, s) < 0).length;
  const renderOrder = [...slots].sort((a, b) => Number(stackIndex(a) > 0) - Number(stackIndex(b) > 0) || Number(a.id === currentId) - Number(b.id === currentId));
  const isTarget = (t: DropTarget) => drag?.target && JSON.stringify(drag.target) === JSON.stringify(t);

  return (
    <div className={`grid-wrap ${drag ? 'dragging' : ''}`} ref={wrapRef}>
      <svg
        ref={svgRef}
        className="plan-svg"
        viewBox={`${VB.x} ${VB.y} ${VB.w} ${VB.h}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        role="application"
        aria-label="Plan grid. Tab to a needle or template position and press Enter."
      >
        <rect x={vis.x0} y={vis.y0} width={vis.x1 - vis.x0} height={vis.y1 - vis.y0} className="us-bg" />
        <g transform={transform} ref={gRef}>
          {/* US probe marker (visual only) */}
          <path d={`M ${toX(-0.6)} ${toY(-0.1)} A 60 60 0 0 1 ${toX(0.6)} ${toY(-0.1)}`} className="us-probe" />
          {/* Template grid: red crosses every 0.5 cm; empty positions are tap / drop targets */}
          {COLUMNS.map((c) =>
            ROWS.filter((r) => r <= INITIAL_TOP_ROW || view.k < 1).map((r) => {
              const hole = `${c}${r.toFixed(1)}`;
              const p = parseHole(hole)!;
              const x = toX(p.x);
              const y = toY(p.y);
              const free = !occupiedHoles.has(hole);
              const hot = free && (isTarget({ hole }) || selectedHole === hole);
              return (
                <g key={hole} data-hole={free ? hole : undefined} className={`hole ${hot ? 'hot' : ''}`} tabIndex={free ? 0 : -1} role={free ? 'button' : undefined}
                  aria-label={free ? `Empty template position ${hole}. Add a needle here.` : undefined}
                  onKeyDown={free ? (e) => keyTap(e, (at) => onTapHole(hole, at)) : undefined}>
                  {free && <rect x={x - 24} y={y - 24} width={48} height={48} className="hit" />}
                  {hot && <circle cx={x} cy={y} r={R} className="hole-hot" />}
                  <path d={`M ${x - 7} ${y} H ${x + 7} M ${x} ${y - 7} V ${y + 7}`} className="tcross" />
                </g>
              );
            }),
          )}
          {/* Replay: mark changed holes and draw their previous content (fades opposite to the new content) */}
          {compare && [...compare.changed].map((hole) => {
            const p = parseHole(hole);
            return p ? <circle key={`chg-${hole}`} cx={toX(p.x)} cy={toY(p.y)} r={R + 8} className="rp-changed" /> : null;
          })}
          {compare?.before.filter((s) => compare.changed.has(s.hole)).map((s, i) => {
            const p = parseHole(s.hole);
            if (!p) return null;
            const x = toX(p.x), y = toY(p.y);
            const stacked = compare.before.filter((o) => o.hole === s.hole).indexOf(s);
            const dx = Math.min(stacked, 1) * STACK_DX, dy = Math.min(stacked, 1) * STACK_DY;
            return (
              <g key={`before-${i}`} className={`slot rp-before ${s.implanted ? 'implanted' : s.assignedPhysicalId ? 'allocated' : 'empty'}`} pointerEvents="none" aria-hidden="true">
                <circle cx={x + dx} cy={y + dy} r={R} className="body" />
                {s.implanted && <path d={`M ${x + dx - R * 0.7} ${y + dy + R * 0.7} L ${x + dx + R * 0.7} ${y + dy - R * 0.7}`} className="implant-hatch" />}
                <rect x={x + dx - BW} y={y + dy - R - BH} width={BW} height={BH} className="box-plan" />
                <rect x={x + dx} y={y + dy - R - BH} width={BW} height={BH} className="box-seed" />
                <text x={x + dx - BW / 2} y={y + dy - R - 3} className="plan-no">{s.displayNumber}</text>
                <text x={x + dx + BW / 2} y={y + dy - R - 3} className="seed-no">{s.seedCount}</text>
                <text x={x + dx} y={y + dy + 6} className={s.assignedPhysicalId ? 'needle-id' : 'needle-id none'}>{s.assignedPhysicalId ?? '—'}</text>
              </g>
            );
          })}
          {/* Plan slots */}
          {renderOrder.map((s) => {
            const p = parseHole(s.hole);
            if (!p) return null;
            // Several needles at one hole (seed top-up at an implanted position): the implanted needle stays on the hole,
            // each added needle half-overlaps it down-right and is drawn on top (see renderOrder).
            // With several top-ups only the latest is drawn (half-overlapping); ×N counts the top-ups (user 2026-12-01).
            const stackIdx = stackIndex(s);
            const stackN = slots.filter((o) => o.hole === s.hole).length;
            if (stackIdx > 0 && stackIdx < stackN - 1) return null;
            const x = toX(p.x) + Math.min(stackIdx, 1) * STACK_DX;
            const y = toY(p.y) + Math.min(stackIdx, 1) * STACK_DY;
            const topUps = stackIdx > 0 && stackN > 2 ? stackN - 1 : 0;
            const needle = s.assignedPhysicalId ? state.needles[s.assignedPhysicalId] : undefined;
            const dragTarget = isTarget({ slotId: s.id }) && drag?.valid;
            const cls = ['slot', s.implanted ? 'implanted' : needle ? 'allocated' : 'empty',
              needle && needle.id !== String(s.displayNumber) ? 'changed' : '',
              s.plannedSeedCount !== undefined ? 'seed-changed' : '', s.addedInOr ? 'added' : '',
              selectedId === s.id ? 'selected' : '', swapFromId === s.id ? 'swap-from' : '',
              drag?.fromId === s.id ? 'drag-src' : '', dragTarget ? 'drop-target' : ''].join(' ');
            const anchor = showAnchors && stackIdx === 0 && !s.implanted ? (state.anchors ?? []).find((a) => a.hole === s.hole && a.status !== 'REMOVED') : undefined;
            const label = `${anchor ? `Anchoring needle ${anchor.side} ${anchor.status.toLowerCase()}, ` : ''}Plan ${s.displayNumber}, hole ${s.hole}, ${s.seedCount} seed${s.seedCount > 1 ? 's' : ''}${s.plannedSeedCount !== undefined ? ` (pre-plan ${s.plannedSeedCount})` : ''}, ${needle ? `needle ${needle.id}${s.implanted ? ' implanted' : ''}` : 'unallocated'}${s.addedInOr ? ', added in OR' : ''}`;
            return (
              <g key={s.id} data-slot={s.id} className={`${cls}${s.id === currentId ? ' current' : ''}${compare?.changed.has(s.hole) ? ' rp-after' : ''}`} tabIndex={0} role="button" aria-label={label} aria-pressed={selectedId === s.id}
                transform={s.id === currentId ? `translate(${x} ${y}) scale(${CURRENT_SCALE}) translate(${-x} ${-y})` : undefined}
                onKeyDown={(e) => keyTap(e, (at) => onTapSlot(s.id, at))}>
                {s.id === currentId && <circle cx={x} cy={y} r={R + 9} className="current-halo" />}
                <rect x={x - 24} y={y - R - BH - 2} width={48} height={50} className="hit" />
                {dragTarget && <circle cx={x} cy={y} r={R + 7} className="drop-ring" />}
                <circle cx={x} cy={y} r={R} className="body" />
                {anchor && <circle cx={x} cy={y} r={R + 5} className={`anchor-ring ${anchor.status === 'INSERTED' ? 'in' : 'planned'}`} />}
                {anchor && <text x={x - R - 6} y={y + 6} className={`anchor-tag ${anchor.status === 'INSERTED' ? 'in' : 'planned'}`}>⚓{anchorSideLabel(anchor.side)}</text>}
                {s.implanted && <path d={`M ${x - R * 0.7} ${y + R * 0.7} L ${x + R * 0.7} ${y - R * 0.7}`} className="implant-hatch" />}
                <rect x={x - BW} y={y - R - BH} width={BW} height={BH} className="box-plan" />
                <rect x={x} y={y - R - BH} width={BW} height={BH} className="box-seed" />
                <text x={x - BW / 2} y={y - R - 3} className="plan-no">{s.displayNumber}</text>
                <text x={x + BW / 2} y={y - R - 3} className="seed-no">{s.seedCount}</text>
                <text x={x} y={y + 6} className={needle ? 'needle-id' : 'needle-id none'}>{needle ? needle.id : '—'}</text>
                {topUps > 0 && <g className="stack-badge"><rect x={x + R - 6} y={y + R - 10} width={30} height={18} rx={9} /><text x={x + R + 9} y={y + R + 4}>×{topUps}</text></g>}
              </g>
            );
          })}
          {drag && (
            <g className={`ghost ${drag.valid ? 'ok' : ''}`} pointerEvents="none">
              <circle cx={drag.x} cy={drag.y} r={R + 2} />
              <text x={drag.x} y={drag.y + 6}>{drag.needleId}</text>
            </g>
          )}
        </g>
        {/* Fixed axis strips (do not zoom); label positions follow the zoom about D1.0 */}
        <g className="axis" pointerEvents="none">
          <rect x={stripX} y={vis.y0} width={LABEL_STRIP_W} height={LABEL_STRIP_TOP - vis.y0} className="axis-strip" />
          {COLUMNS.map((c) => {
            const x = sx(toX(parseHole(`${c}1.0`)!.x));
            return x > stripX + LABEL_STRIP_W - 4 && x < vis.x1 - 8 ? <text key={c} x={x} y={toY(0.35)} className="col-label">{c}</text> : null;
          })}
          {ROWS.filter((r) => r <= INITIAL_TOP_ROW || view.k < 1).map((r) => {
            const y = sy(toY(r));
            return y > vis.y0 + 10 && y < LABEL_STRIP_TOP ? <text key={r} x={rowLabelX} y={y + 7} className="row-label">{r.toFixed(1)}</text> : null;
          })}
        </g>
      </svg>
      <div className="zoom-ctl">
        <button onClick={() => setView((v) => ({ k: clampK(v.k * 1.25) }))} aria-label="Zoom in">＋</button>
        <button onClick={() => setView((v) => ({ k: clampK(v.k / 1.25) }))} aria-label="Zoom out">－</button>
        <button onClick={() => setView(() => ({ k: 1 }))} aria-label="Reset view">⟲</button>
      </div>
      <div className="legend">
        <span><b className="lg-plan">▮</b> plan #</span>
        <span><b className="lg-seed">▮</b> seeds</span>
        <span><b className="lg-seedchg">▮</b> seeds changed</span>
        <span><b className="lg-added">▮</b> added in OR</span>
        <span><b className="lg-changed">◯</b> needle # ≠ plan #</span>
        <span><b>／</b> implanted</span>
        {showAnchors && !!state.anchors?.length && <span><b className="lg-anchor">⚓</b> anchoring needle (dashed = planned)</span>}
      </div>
      {children}
    </div>
  );
}
