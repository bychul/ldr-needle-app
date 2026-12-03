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

export type ReplayFrame = { event: AuditEvent; index: number; snap?: PlanSnap };
export const replayFrames = (s: CaseState): ReplayFrame[] =>
  // The last event always shows the case as it is now (older records have no snapshots of their own).
  s.audit.map((event, index) => ({ event, index, snap: snapFor(event) ?? (index === s.audit.length - 1 ? snapOf(s) : undefined) }));

/** A display-only copy of the case at a frame (slots / anchors / phase replaced). */
export function stateAt(base: CaseState, snap: PlanSnap): CaseState {
  const slots: PlanSlot[] = snap.s.map(([dn, hole, needle, seeds, impl, origin, added], i) => ({
    id: `replay-${i}`, planVersionId: base.activeVersionId, displayNumber: dn, hole, seedCount: seeds, implanted: impl === 1,
    ...(needle ? { assignedPhysicalId: needle } : {}), ...(origin ? { originHole: origin } : {}), ...(added ? { addedInOr: true } : {}),
  }));
  return { ...base, slots, phase: snap.p === 'I' ? 'IMPLANT' : 'PLANNING', anchors: snap.a.map(([side, hole, status]) => ({ side: side as 'L' | 'R', hole, status: (status || 'PLANNED') as 'PLANNED' })), undoStack: [], redoStack: [] };
}
