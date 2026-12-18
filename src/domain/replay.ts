// Step-by-step replay of the audit log. Each audit event carries a compact snapshot of the active plan right after
// the event (`snap`), so the grid can be shown as it was at that moment. Read-only: the case itself never changes.
import type { AuditEvent, CaseState, PlanSlot } from './types';

/** [displayNumber, hole, needle | null, seeds, implanted 0/1, originHole?, addedInOr 0/1] */
type SnapSlot = [number, string, string | null, number, 0 | 1, string?, (0 | 1)?];
export type PlanSnap = { p: 'P' | 'I'; a: [string, string, string][]; s: SnapSlot[] };

export function snapOf(s: CaseState): PlanSnap {
  return {
    p: s.phase === 'IMPLANT' ? 'I' : 'P',
    a: (s.anchors ?? []).map((x) => [x.side, x.hole, x.status]),
    s: s.slots.filter((x) => x.planVersionId === s.activeVersionId).map((x) => {
      const r: SnapSlot = [x.displayNumber, x.hole, x.assignedPhysicalId ?? null, x.seedCount, x.implanted ? 1 : 0];
      if (x.originHole || x.addedInOr) r.push(x.originHole ?? '', x.addedInOr ? 1 : 0);
      return r;
    }),
  };
}

/** Snapshot for an event: its own, or (older cases) the pre-plan rebuilt from CASE_CREATED. */
function snapFor(e: AuditEvent): PlanSnap | undefined {
  if (e.snap) return e.snap;
  if (e.action.startsWith('CASE_CREATED')) {
    const after = e.after as { prePlan?: { n: number; hole: string; seeds: number }[]; preallocated?: boolean } | null;
    const pre = after?.prePlan;
    // Pre-plan rule: each pre-plan needle carries the pre-plan display number (needle # = display #).
    if (pre) return { p: 'P', a: [], s: pre.map((x) => [x.n, x.hole, after?.preallocated === false ? null : String(x.n), x.seeds, 0]) };
  }
  return undefined;
}

export type ReplayFrame = { event: AuditEvent; index: number; snap?: PlanSnap; derived?: boolean };

type O = Record<string, unknown>;
const obj = (x: unknown): O => (x && typeof x === 'object' ? (x as O) : {});
const num = (x: unknown) => (typeof x === 'number' ? x : undefined);
const str = (x: unknown) => (typeof x === 'string' ? x : undefined);
const copy = (p: PlanSnap): PlanSnap => ({ p: p.p, a: p.a.map((x) => [...x] as PlanSnap['a'][number]), s: p.s.map((x) => [...x] as SnapSlot) });

/** Apply "hole: 'old→new'" display-number changes recorded with add/remove (keyed by hole, after the change). */
function renumber(p: PlanSnap, r: unknown, skipHole?: string) {
  for (const [hole, ch] of Object.entries(obj(r))) {
    if (hole === skipHole) continue;
    const m = /^(\d+)→(\d+)$/.exec(String(ch));
    if (!m) continue;
    const slot = p.s.find((x) => x[1] === hole && x[0] === Number(m[1]));
    if (slot) slot[0] = Number(m[2]);
  }
}

/**
 * Older records (no snapshot): rebuild the plan after an event from the plan before it and the event's Before/After.
 * Returns undefined for events whose effect cannot be read from the record.
 */
function derive(prev: PlanSnap, e: AuditEvent, before: Map<string, PlanSnap>, after: Map<string, PlanSnap>): PlanSnap | undefined {
  const b = obj(e.before), a = obj(e.after);
  const p = copy(prev);
  const byDn = (dn?: number, hole?: string) => p.s.find((x) => x[0] === dn && (!hole || x[1] === hole)) ?? p.s.find((x) => x[0] === dn);
  const act = e.action;
  if (act === 'UNDO') return before.get(String(b.undoneEventId)) ?? undefined;
  if (act === 'REDO') return after.get(String(b.redoneEventId)) ?? undefined;
  if (act === 'SWAP' || act === 'MOVE' || act === 'REORDER_NEEDLES') {
    for (const [dn, v] of Object.entries(a)) {
      const slot = byDn(Number(dn));
      const o = obj(v);
      if (!slot) return undefined;
      slot[2] = o.needle == null ? null : String(o.needle);
      if (num(o.seeds) !== undefined) slot[3] = num(o.seeds)!;
    }
    return p;
  }
  if (act === 'IMPLANT') { const slot = byDn(num(a.slot), str(a.hole)); if (!slot) return undefined; slot[4] = 1; return p; }
  if (act === 'ASSIGN' || act === 'REPLACE' || act === 'REMOVE') {
    const slot = byDn(num(a.slot), str(a.hole));
    if (!slot) return undefined;
    slot[2] = a.needle == null ? null : String(a.needle);
    if (num(a.seedCount) !== undefined) slot[3] = num(a.seedCount)!;
    return p;
  }
  if (act === 'REMOVE_POSITION') {
    const i = p.s.findIndex((x) => x[0] === num(b.slot) && x[1] === str(b.hole));
    if (i < 0) return undefined;
    p.s.splice(i, 1);
    p.a = p.a.filter((x) => p.s.some((y) => y[1] === x[1]));
    renumber(p, a.renumbered);
    return p;
  }
  if (act.startsWith('ADD_') || act === 'MOVE_TO_NEW_POSITION') {
    const hole = str(a.hole), dn = num(a.slot);
    if (!hole || dn === undefined) return undefined;
    const from = obj(b.fromSlot);
    let origin: string | undefined;
    if (act === 'MOVE_TO_NEW_POSITION') {
      const i = p.s.findIndex((x) => x[0] === num(from.slot) && x[1] === str(from.hole));
      if (i >= 0) { origin = p.s[i][5] || p.s[i][1]; p.s.splice(i, 1); }
    }
    renumber(p, a.renumbered, hole);
    p.s.push([dn, hole, a.needle == null ? null : String(a.needle), num(a.seedCount) ?? 1, 0, origin ?? '', act.startsWith('ADD_') ? 1 : 0]);
    return p;
  }
  if (act === 'MOVE_POSITION' || act === 'MOVE_TO_IMPLANTED_POSITION') {
    const slot = byDn(num(b.slot), str(b.hole));
    const to = str(a.hole);
    if (!slot || !to) return undefined;
    if (p.p === 'P') for (const x of p.a) if (x[1] === slot[1]) x[1] = to; // anchor follows in planning
    if (act === 'MOVE_POSITION' && a.renumbered) { // 2026-12-18: a move to an empty hole renumbers by position
      slot[1] = to;
      slot[5] = '';
      renumber(p, a.renumbered);
      return p;
    }
    if (!slot[5]) slot[5] = slot[1];
    slot[1] = to;
    return p;
  }
  if (act === 'ANCHOR_SET' || act === 'ANCHOR_CLEAR') {
    const side = str(a.side);
    if (!side) return undefined;
    p.a = p.a.filter((x) => x[0] !== side);
    if (str(a.hole)) p.a.push([side, str(a.hole)!, 'PLANNED']);
    return p;
  }
  if (act === 'ANCHOR_INSERTED') { for (const x of p.a) if (x[0] === str(b.side)) x[2] = 'INSERTED'; return p; }
  if (act === 'FINAL_PLAN_CONFIRMED' || act === 'RETURN_TO_PLANNING') {
    p.p = act === 'FINAL_PLAN_CONFIRMED' ? 'I' : 'P';
    if (Array.isArray(a.anchors)) p.a = (a.anchors as O[]).map((x) => [String(x.side), String(x.hole), String(x.status ?? 'PLANNED')]);
    return p;
  }
  if (act === 'NEEDLE_STATUS' || act.startsWith('PLAN_REVIEWED') || act === 'PLAN_LOCKED') return p; // no grid change
  return undefined;
}

/** One frame per audit event. Events recorded before snapshots existed are rebuilt from their Before/After. */
export function replayFrames(s: CaseState): ReplayFrame[] {
  const before = new Map<string, PlanSnap>(), after = new Map<string, PlanSnap>();
  let cur: PlanSnap | undefined;
  return s.audit.map((event, index) => {
    let snap = snapFor(event);
    let derived = false;
    if (!snap && cur) { snap = derive(cur, event, before, after); derived = !!snap; }
    // The last event always matches the case as it is now.
    if (!snap && index === s.audit.length - 1) snap = snapOf(s);
    if (cur) before.set(event.id, cur);
    if (snap) { after.set(event.id, snap); cur = snap; }
    return { event, index, snap, derived };
  });
}

/** A display-only copy of the case at a frame (slots / anchors / phase replaced). */
export function stateAt(base: CaseState, snap: PlanSnap): CaseState {
  const slots: PlanSlot[] = snap.s.map(([dn, hole, needle, seeds, impl, origin, added], i) => ({
    id: `replay-${i}`, planVersionId: base.activeVersionId, displayNumber: dn, hole, seedCount: seeds, implanted: impl === 1,
    ...(needle ? { assignedPhysicalId: needle } : {}), ...(origin ? { originHole: origin } : {}), ...(added ? { addedInOr: true } : {}),
  }));
  return { ...base, slots, phase: snap.p === 'I' ? 'IMPLANT' : 'PLANNING', anchors: snap.a.map(([side, hole, status]) => ({ side: side as 'L' | 'R', hole, status: (status || 'PLANNED') as 'PLANNED' })), undoStack: [], redoStack: [] };
}
