// Pure state transitions. Every function returns a new state (never mutates input)
// or a DomainError. All safety invariants of Spec §4 are enforced here, not in the UI.
import { snapOf } from './replay';
import { ctx } from './ids';
import { orderForDisplay, PLANE_STEP_MM } from './demo';
import { parseHole } from './template';
import type {
  AnchorNeedle, AuditEvent, CaseState, DomainError, ErrorCode, NeedleStatus, PhysicalNeedle, PlanSlot, PlanVersion, Result, Snapshot,
} from './types';

const fail = (code: ErrorCode, message: string): Result<never> => ({ ok: false, error: { code, message } });

export const activeVersion = (s: CaseState): PlanVersion => s.planVersions.find((v) => v.id === s.activeVersionId)!;
export const activeSlots = (s: CaseState): PlanSlot[] => s.slots.filter((x) => x.planVersionId === s.activeVersionId);

function clone(s: CaseState): CaseState {
  return structuredClone(s);
}

function snapshot(s: CaseState): Snapshot {
  return structuredClone({ needles: s.needles, slots: s.slots, planVersions: s.planVersions, activeVersionId: s.activeVersionId, anchors: s.anchors ?? [] });
}

function audit(s: CaseState, action: string, before: unknown, after: unknown, reason?: string): AuditEvent {
  const ev: AuditEvent = { id: ctx.uuid(), at: ctx.now(), actor: s.operator || 'unknown', action, planVersionId: s.activeVersionId, before, after, reason, snap: snapOf(s) };
  s.audit.push(ev);
  return ev;
}

/** Record an undoable action: push pre-change snapshot then the audit event. */
function commitUndoable(prev: CaseState, next: CaseState, action: string, before: unknown, after: unknown, reason?: string): CaseState {
  const ev = audit(next, action, before, after, reason);
  next.undoStack.push({ eventId: ev.id, action, snapshot: snapshot(prev) });
  if (next.undoStack.length > 50) next.undoStack.shift();
  next.redoStack = []; // a new edit invalidates redo
  return next;
}

function findActiveSlot(s: CaseState, slotId: string): PlanSlot | DomainError {
  const slot = s.slots.find((x) => x.id === slotId);
  if (!slot) return { code: 'NOT_FOUND', message: `Slot ${slotId} not found` };
  if (slot.planVersionId !== s.activeVersionId) return { code: 'SLOT_NOT_ACTIVE', message: 'Slot belongs to a previous plan version (read-only)' };
  return slot;
}

const isErr = (x: unknown): x is DomainError => typeof x === 'object' && x !== null && 'code' in x && 'message' in x && !('id' in x);

function editable(s: CaseState): DomainError | null {
  const v = activeVersion(s);
  if (v.status === 'LOCKED') return { code: 'PLAN_LOCKED', message: `${v.label} is LOCKED — create a new plan version to change allocation` };
  if (s.phase === 'IMPLANT') return { code: 'IMPLANT_PHASE', message: 'Implant phase: the final plan is fixed. Return to planning to change positions or needles.' };
  return null;
}

export type SeedSummary = { seedCount: number; positions: number; available: string[] };
/** Plan + stock summary per seed count (what the physician needs during planning). */
export function planSummary(s: CaseState): { bySeed: SeedSummary[]; positions: number; seeds: number; implanted: number } {
  const act = activeSlots(s);
  const counts = new Set<number>([1, 2, 3, ...Object.values(s.needles).map((n) => n.seedCount), ...act.map((x) => x.seedCount)]);
  const bySeed = [...counts].sort((a, b) => a - b).map((k) => ({
    seedCount: k,
    positions: act.filter((x) => x.seedCount === k).length,
    available: Object.values(s.needles).filter((n) => n.seedCount === k && n.status === 'AVAILABLE').map((n) => n.id).sort((a, b) => Number(a) - Number(b)),
  }));
  return { bySeed, positions: act.length, seeds: act.reduce((a, x) => a + x.seedCount, 0), implanted: act.filter((x) => x.implanted).length };
}

/** Implant call-out order: display numbers ascending (the order the planner calls them). */
export function implantQueue(s: CaseState): PlanSlot[] {
  return activeSlots(s).sort((a, b) => a.displayNumber - b.displayNumber);
}

/**
 * Switch OR phase. PLANNING → IMPLANT records the final plan (positions, needles, seed counts) in the audit trail;
 * editing is then blocked until the operator returns to PLANNING (also audited).
 */
export function setPhase(s: CaseState, phase: 'PLANNING' | 'IMPLANT'): Result {
  if ((s.phase ?? 'PLANNING') === phase) return fail('INVALID_INPUT', `Already in ${phase} phase`);
  const next = clone(s);
  next.phase = phase;
  const finalPlan = phase === 'IMPLANT'
    ? implantQueue(s).map((x) => ({ n: x.displayNumber, hole: x.hole, needle: x.assignedPhysicalId ?? null, seeds: x.seedCount }))
    : undefined;
  if (phase === 'IMPLANT' && finalPlan!.some((x) => !x.needle)) return fail('SLOT_EMPTY', 'Every position needs a needle before the plan can be finalised');
  if (phase === 'IMPLANT') {
    // Anchoring needles are chosen by the operator in the planning phase (user 2026-12-01); keep those whose holes remain.
    const holes = new Set(activeSlots(s).map((x) => x.hole));
    const wrong = misplacedAnchors(s);
    if (wrong.length) return fail('INVALID_INPUT', `앵커 위치와 Rt/Lt가 맞지 않습니다: ${wrong.map((a) => `⚓${anchorSideLabel(a.side)} ${a.hole}`).join(', ')}. 그 니들의 앵커 체크를 해제하고 다시 지정하세요.`);
    const kept = (s.anchors ?? []).filter((a) => holes.has(a.hole));
    // An anchor already inserted is in the patient: never dropped or blocked, only its Rt/Lt label is corrected.
    next.anchors = kept.map((a) => {
      const side = anchorSideFor(a.hole);
      return side && side !== a.side && !kept.some((o) => o.side === side) ? { ...a, side } : a;
    });
  }
  audit(next, phase === 'IMPLANT' ? 'FINAL_PLAN_CONFIRMED' : 'RETURN_TO_PLANNING', { phase: s.phase ?? 'PLANNING' }, { phase, finalPlan, anchors: next.anchors, summary: planSummary(s).bySeed.map((b) => ({ seeds: b.seedCount, positions: b.positions, left: b.available.length })) });
  next.undoStack = [];
  next.redoStack = [];
  return { ok: true, state: next };
}

const sameArray = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-6);

/**
 * Adaptive OR change: the operator deliberately loads a needle with a different seed count into a slot
 * (the adaptive plan in VariSeed changed). The slot's seed count then follows the needle and the change is
 * flagged (plannedSeedCount) and audited. Source model must still match.
 */
export type AdaptOpts = { allowSeedChange?: boolean };

/** Invariant 3: seed count AND loading geometry must match (unless an adaptive seed change is explicitly allowed); missing data is a hard stop. */
export function checkCompatibility(needle: PhysicalNeedle, slot: PlanSlot, opts: AdaptOpts = {}): DomainError | null {
  if (opts.allowSeedChange) {
    if (!slot.sourceModel || !needle.sourceModel) return { code: 'MISSING_LOADING_DATA', message: `Source model missing for needle #${needle.id} or slot ${slot.displayNumber}.` };
    if (needle.sourceModel !== slot.sourceModel) return { code: 'LOADING_MISMATCH', message: `Needle #${needle.id} source model ${needle.sourceModel} ≠ plan ${slot.sourceModel}.` };
    return null;
  }
  if (needle.seedCount !== slot.seedCount) {
    return {
      code: 'SEED_COUNT_MISMATCH',
      message: `Needle #${needle.id} has ${needle.seedCount} seed(s) but plan slot ${slot.displayNumber} (${slot.hole}) requires ${slot.seedCount}. Assignment refused — select a ${slot.seedCount}-seed needle or correct inventory data.`,
    };
  }
  if (slot.spacingMm === undefined || slot.sourceModel === undefined) {
    return { code: 'MISSING_LOADING_DATA', message: `Plan slot ${slot.displayNumber} (${slot.hole}) lacks spacing/source-model data. Cannot presume equivalence.` };
  }
  if (!Array.isArray(needle.spacingMm) || !needle.sourceModel) {
    return { code: 'MISSING_LOADING_DATA', message: `Needle #${needle.id} lacks spacing/source-model data.` };
  }
  if (!sameArray(needle.spacingMm, slot.spacingMm)) {
    return { code: 'LOADING_MISMATCH', message: `Needle #${needle.id} spacing [${needle.spacingMm}] mm ≠ slot spacing [${slot.spacingMm}] mm.` };
  }
  if (needle.sourceModel !== slot.sourceModel) {
    return { code: 'LOADING_MISMATCH', message: `Needle #${needle.id} source model ${needle.sourceModel} ≠ plan ${slot.sourceModel}.` };
  }
  return null;
}

/** Make the slot's loading follow the needle (adaptive change). Returns the seed-count change, if any. */
function fitSlotToNeedle(slot: PlanSlot, needle: PhysicalNeedle): { from: number; to: number } | null {
  if (slot.seedCount === needle.seedCount && slot.spacingMm && sameArray(slot.spacingMm, needle.spacingMm)) return null;
  const from = slot.seedCount;
  if (slot.plannedSeedCount === undefined) slot.plannedSeedCount = slot.seedCount;
  slot.seedCount = needle.seedCount;
  slot.spacingMm = [...needle.spacingMm];
  const first = slot.offsetsMm?.[0] ?? 0;
  slot.offsetsMm = [first, ...needle.spacingMm.map((_, k) => first + needle.spacingMm.slice(0, k + 1).reduce((a, b) => a + b, 0))];
  slot.planeIndices = slot.offsetsMm.map((o) => Math.round(o / PLANE_STEP_MM));
  if (slot.plannedSeedCount === slot.seedCount) delete slot.plannedSeedCount;
  return from === needle.seedCount ? null : { from, to: needle.seedCount };
}

/** Needles that may be offered for a slot (AVAILABLE + compatible). */
export function candidatesFor(s: CaseState, slotId: string): PhysicalNeedle[] {
  const slot = s.slots.find((x) => x.id === slotId);
  if (!slot) return [];
  return Object.values(s.needles)
    .filter((n) => n.status === 'AVAILABLE' && !checkCompatibility(n, slot))
    .sort((a, b) => Number(a.id) - Number(b.id));
}

function assignedElsewhere(s: CaseState, needleId: string, exceptSlotIds: string[] = []): PlanSlot | undefined {
  return activeSlots(s).find((x) => x.assignedPhysicalId === needleId && !exceptSlotIds.includes(x.id));
}

function validateAssign(s: CaseState, slot: PlanSlot, needleId: string, exceptSlotIds: string[] = [], opts: AdaptOpts = {}): DomainError | null {
  const needle = s.needles[needleId];
  if (!needle) return { code: 'NOT_FOUND', message: `Needle #${needleId} is not in inventory` };
  if (needle.status === 'IMPLANTED') return { code: 'NEEDLE_IMPLANTED', message: `Needle #${needleId} is IMPLANTED and can never be reassigned` };
  // Physical-property mismatch is reported first: it is the more fundamental error (Spec §2 #18 example).
  const compat = checkCompatibility(needle, slot, opts);
  if (compat) return compat;
  const other = assignedElsewhere(s, needleId, exceptSlotIds);
  if (other) return { code: 'NEEDLE_ALREADY_ASSIGNED', message: `Needle #${needleId} is already assigned to plan slot ${other.displayNumber} (${other.hole})` };
  if (needle.status !== 'AVAILABLE' && !(needle.status === 'RESERVED' && exceptSlotIds.length)) {
    return { code: 'NEEDLE_NOT_AVAILABLE', message: `Needle #${needleId} is ${needle.status}, not AVAILABLE` };
  }
  return null;
}

export function assignNeedle(s: CaseState, slotId: string, needleId: string, reason?: string, opts: AdaptOpts = {}): Result {
  const lock = editable(s);
  if (lock) return { ok: false, error: lock };
  const slot = findActiveSlot(s, slotId);
  if (isErr(slot)) return { ok: false, error: slot };
  if (slot.implanted) return fail('SLOT_IMPLANTED', `Slot ${slot.displayNumber} is already implanted`);
  if (slot.assignedPhysicalId) return fail('SLOT_OCCUPIED', `Slot ${slot.displayNumber} already holds #${slot.assignedPhysicalId}. Use Replace.`);
  const err = validateAssign(s, slot, needleId, [], opts);
  if (err) return { ok: false, error: err };
  const next = clone(s);
  const ns = next.slots.find((x) => x.id === slotId)!;
  ns.assignedPhysicalId = needleId;
  const seedChange = fitSlotToNeedle(ns, next.needles[needleId]);
  next.needles[needleId].status = 'RESERVED';
  return { ok: true, state: commitUndoable(s, next, 'ASSIGN', { slot: slot.displayNumber, hole: slot.hole, needle: null, seedCount: slot.seedCount }, { slot: slot.displayNumber, hole: slot.hole, needle: needleId, seedCount: ns.seedCount, seedChange }, reason) };
}

/** What happens to a removed (never implanted) needle. Only RETURN puts it back in stock. */
export type RemoveDisposition = 'RETURN_TO_AVAILABLE' | 'QUARANTINED' | 'DAMAGED' | 'DISCARDED';
const dispositionStatus: Record<RemoveDisposition, NeedleStatus> = {
  RETURN_TO_AVAILABLE: 'AVAILABLE', QUARANTINED: 'QUARANTINED', DAMAGED: 'DAMAGED', DISCARDED: 'DISCARDED',
};

export function removeAllocation(s: CaseState, slotId: string, disposition: RemoveDisposition = 'RETURN_TO_AVAILABLE', reason?: string): Result {
  const lock = editable(s);
  if (lock) return { ok: false, error: lock };
  const slot = findActiveSlot(s, slotId);
  if (isErr(slot)) return { ok: false, error: slot };
  if (!slot.assignedPhysicalId) return fail('SLOT_EMPTY', `Slot ${slot.displayNumber} has no allocation`);
  const needle = s.needles[slot.assignedPhysicalId];
  if (slot.implanted || needle?.status === 'IMPLANTED') {
    return fail('NEEDLE_IMPLANTED', `Needle #${slot.assignedPhysicalId} is IMPLANTED — it cannot be removed or returned to Available`);
  }
  const next = clone(s);
  const ns = next.slots.find((x) => x.id === slotId)!;
  const id = ns.assignedPhysicalId!;
  delete ns.assignedPhysicalId;
  if (next.needles[id] && next.needles[id].status === 'RESERVED') next.needles[id].status = dispositionStatus[disposition];
  return {
    ok: true,
    state: commitUndoable(s, next, 'REMOVE', { slot: slot.displayNumber, needle: id, needleStatus: needle?.status }, { slot: slot.displayNumber, needle: null, needleStatus: next.needles[id]?.status }, reason),
  };
}

export function replaceNeedle(s: CaseState, slotId: string, newNeedleId: string, oldDisposition: RemoveDisposition = 'RETURN_TO_AVAILABLE', reason?: string, opts: AdaptOpts = {}): Result {
  const lock = editable(s);
  if (lock) return { ok: false, error: lock };
  const slot = findActiveSlot(s, slotId);
  if (isErr(slot)) return { ok: false, error: slot };
  if (!slot.assignedPhysicalId) return fail('SLOT_EMPTY', `Slot ${slot.displayNumber} has no allocation — use Assign`);
  if (slot.implanted) return fail('NEEDLE_IMPLANTED', `Slot ${slot.displayNumber} is implanted — cannot replace`);
  if (newNeedleId === slot.assignedPhysicalId) return fail('INVALID_INPUT', 'New needle equals current needle');
  // Validate the new needle BEFORE mutating anything (atomic).
  const err = validateAssign(s, slot, newNeedleId, [], opts);
  if (err) return { ok: false, error: err };
  const oldId = slot.assignedPhysicalId;
  const next = clone(s);
  const ns = next.slots.find((x) => x.id === slotId)!;
  ns.assignedPhysicalId = newNeedleId;
  const seedChange = fitSlotToNeedle(ns, next.needles[newNeedleId]);
  if (next.needles[oldId].status === 'RESERVED') next.needles[oldId].status = dispositionStatus[oldDisposition];
  next.needles[newNeedleId].status = 'RESERVED';
  return {
    ok: true,
    state: commitUndoable(s, next, 'REPLACE', { slot: slot.displayNumber, needle: oldId, seedCount: slot.seedCount }, { slot: slot.displayNumber, needle: newNeedleId, seedCount: ns.seedCount, seedChange, oldNeedleStatus: next.needles[oldId].status }, reason),
  };
}

/**
 * Swap the needles of two slots, or move a needle into an empty slot. Atomic.
 * With allowSeedChange, needles of different seed counts may be exchanged; each slot's seed count then follows its new needle.
 */
export function swapAllocations(s: CaseState, slotAId: string, slotBId: string, reason?: string, opts: AdaptOpts = {}): Result {
  const lock = editable(s);
  if (lock) return { ok: false, error: lock };
  if (slotAId === slotBId) return fail('INVALID_INPUT', 'Select two different slots to swap');
  const a = findActiveSlot(s, slotAId);
  if (isErr(a)) return { ok: false, error: a };
  const b = findActiveSlot(s, slotBId);
  if (isErr(b)) return { ok: false, error: b };
  if (a.implanted || b.implanted) return fail('SLOT_IMPLANTED', 'Swap is never allowed for implanted needles');
  if (!a.assignedPhysicalId && !b.assignedPhysicalId) return fail('SLOT_EMPTY', 'Both slots are empty — nothing to swap');
  if ((!a.assignedPhysicalId || !b.assignedPhysicalId) && !opts.allowSeedChange) return fail('SLOT_EMPTY', 'Both slots must hold an allocated (unimplanted) needle');
  const na = a.assignedPhysicalId ? s.needles[a.assignedPhysicalId] : undefined;
  const nb = b.assignedPhysicalId ? s.needles[b.assignedPhysicalId] : undefined;
  if (na) { const e = checkCompatibility(na, b, opts); if (e) return fail(e.code, `Swap rejected: ${e.message}`); }
  if (nb) { const e = checkCompatibility(nb, a, opts); if (e) return fail(e.code, `Swap rejected: ${e.message}`); }
  const next = clone(s);
  const sa = next.slots.find((x) => x.id === slotAId)!;
  const sb = next.slots.find((x) => x.id === slotBId)!;
  if (nb) sa.assignedPhysicalId = nb.id; else delete sa.assignedPhysicalId;
  if (na) sb.assignedPhysicalId = na.id; else delete sb.assignedPhysicalId;
  const chA = nb ? fitSlotToNeedle(sa, next.needles[nb.id]) : null;
  const chB = na ? fitSlotToNeedle(sb, next.needles[na.id]) : null;
  const action = na && nb ? 'SWAP' : 'MOVE';
  return {
    ok: true,
    state: commitUndoable(s, next, action,
      { [a.displayNumber]: { needle: na?.id ?? null, seeds: a.seedCount }, [b.displayNumber]: { needle: nb?.id ?? null, seeds: b.seedCount } },
      { [a.displayNumber]: { needle: nb?.id ?? null, seeds: sa.seedCount, seedChange: chA }, [b.displayNumber]: { needle: na?.id ?? null, seeds: sb.seedCount, seedChange: chB } }, reason),
  };
}

/** Needles come in trays of 15 (#1-15, #16-30, …). */
export const TRAY_SIZE = 15;
export const trayOf = (id: string) => (Number.isFinite(Number(id)) ? Math.floor((Number(id) - 1) / TRAY_SIZE) + 1 : undefined);
export type ReorderItem = { slotId: string; dn: number; hole: string; seeds: number; from: string; to: string };

/**
 * Tray-order proposal (user 2026-12-03): within each seed count (and loading) the plan uses the lowest-numbered
 * needles, so the scrub nurse empties tray 1 before tray 2. Uses the needles already assigned plus spare AVAILABLE
 * needles of the same kind, with the fewest changes; implanted slots are left alone. Display numbers never change.
 */
export function proposeTrayOrder(s: CaseState): ReorderItem[] {
  const slots = activeSlots(s).filter((x) => !x.implanted && x.assignedPhysicalId).sort((a, b) => a.displayNumber - b.displayNumber);
  const kind = (n: PhysicalNeedle) => `${n.seedCount}|${n.spacingMm.join(',')}|${n.sourceModel}`;
  const groups = new Map<string, PlanSlot[]>();
  for (const x of slots) {
    const n = s.needles[x.assignedPhysicalId!];
    if (!n || !Number.isFinite(Number(n.id))) continue;
    const k = kind(n);
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  const out: ReorderItem[] = [];
  for (const [k, g] of groups) {
    const pool = new Set(g.map((x) => x.assignedPhysicalId!));
    for (const n of Object.values(s.needles)) if (n.status === 'AVAILABLE' && kind(n) === k && Number.isFinite(Number(n.id))) pool.add(n.id);
    // Target (user 2026-12-03, 12-18): the plan uses the lowest-numbered needles, and in display order the trays come
    // in order — a later-tray needle is never called before an earlier-tray one of the same kind (e.g. #19 at 화면 7
    // while #14 waits for 화면 17). Fewest changes: a position keeps its needle when its tray is the one wanted there
    // (same tray is never reshuffled, #15 → #9 is no gain); only the out-of-place positions change, taking the needles
    // they need tray by tray (their own first, then the lowest spare) in display order.
    const trayOfId = (id: string) => trayOf(id) ?? 0;
    const want = [...pool].sort((a, b) => Number(a) - Number(b)).slice(0, g.length).map(trayOfId);
    const off = g.filter((x, i) => trayOfId(x.assignedPhysicalId!) !== want[i]);
    if (!off.length) continue;
    const quota = new Map<number, number>();
    g.forEach((x, i) => { if (trayOfId(x.assignedPhysicalId!) !== want[i]) quota.set(want[i], (quota.get(want[i]) ?? 0) + 1); });
    const own = off.map((x) => x.assignedPhysicalId!);
    const spare = [...pool].filter((id) => !g.some((x) => x.assignedPhysicalId === id));
    const take: string[] = [];
    for (const [t, q] of quota) {
      const cand = [...own.filter((id) => trayOfId(id) === t).sort((a, b) => Number(a) - Number(b)),
        ...spare.filter((id) => trayOfId(id) === t).sort((a, b) => Number(a) - Number(b))];
      take.push(...cand.slice(0, q));
    }
    if (take.length !== off.length) continue;
    take.sort((a, b) => Number(a) - Number(b));
    off.forEach((x, i) => {
      const to = take[i];
      if (to === x.assignedPhysicalId || checkCompatibility(s.needles[to], x)) return;
      out.push({ slotId: x.id, dn: x.displayNumber, hole: x.hole, seeds: x.seedCount, from: x.assignedPhysicalId!, to });
    });
  }
  return out.sort((a, b) => a.seeds - b.seeds || a.dn - b.dn);
}

/** Apply a tray-order proposal as one undoable change (needles freed by it go back to AVAILABLE). */
export function applyNeedleOrder(s: CaseState, items: ReorderItem[], reason = 'Tray order (#1-15 first)'): Result {
  const lock = editable(s);
  if (lock) return { ok: false, error: lock };
  if (!items.length) return fail('INVALID_INPUT', 'Nothing to rearrange');
  const next = clone(s);
  const freed = new Set<string>(), taken = new Set<string>();
  for (const it of items) {
    const slot = next.slots.find((x) => x.id === it.slotId && x.planVersionId === s.activeVersionId);
    const n = next.needles[it.to];
    if (!slot || slot.implanted || slot.assignedPhysicalId !== it.from || !n || n.status === 'IMPLANTED' || checkCompatibility(n, slot)) return fail('INVALID_INPUT', `Slot ${it.dn}: the plan changed — make the proposal again`);
    slot.assignedPhysicalId = it.to;
    freed.add(it.from); taken.add(it.to);
  }
  const ids = activeSlots(next).map((x) => x.assignedPhysicalId).filter(Boolean);
  if (new Set(ids).size !== ids.length) return fail('NEEDLE_ALREADY_ASSIGNED', 'Rearrangement would give one needle to two positions');
  for (const id of taken) if (next.needles[id].status !== 'IMPLANTED') next.needles[id].status = 'RESERVED';
  for (const id of freed) if (!taken.has(id)) next.needles[id].status = 'AVAILABLE';
  const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
  for (const it of items) { before[it.dn] = { needle: it.from, seeds: it.seeds }; after[it.dn] = { needle: it.to, seeds: it.seeds }; }
  return { ok: true, state: commitUndoable(s, next, 'REORDER_NEEDLES', before, after, reason) };
}

/**
 * Renumber the active plan's display numbers upper-left → lower-right (VariSeed order) after a position is
 * added or removed. Physical needle numbers never change. Returns the changes for the audit trail.
 */
function renumberActive(s: CaseState): Record<string, string> {
  const changes: Record<string, string> = {};
  // A moved needle keeps its place in the order of its first position (VariSeed). Ties (needles at one hole)
  // keep their current relative order.
  const act = s.slots.filter((x) => x.planVersionId === s.activeVersionId).sort((a, b) => a.displayNumber - b.displayNumber);
  const keyed = act.map((slot) => ({ slot, hole: slot.originHole ?? slot.hole }));
  orderForDisplay(keyed).map((k) => k.slot).forEach((slot, i) => {
    if (slot.displayNumber !== i + 1) changes[slot.hole] = `${slot.displayNumber}→${i + 1}`;
    slot.displayNumber = i + 1;
  });
  return changes;
}

/**
 * Delete a position from the active plan (adaptive change in the OR). Its unimplanted needle goes back to stock
 * (or the chosen disposition). Remaining positions are renumbered; the old numbering stays in the audit trail.
 */
export function removePosition(s: CaseState, slotId: string, disposition: RemoveDisposition = 'RETURN_TO_AVAILABLE', reason?: string): Result {
  const lock = editable(s);
  if (lock) return { ok: false, error: lock };
  const slot = findActiveSlot(s, slotId);
  if (isErr(slot)) return { ok: false, error: slot };
  if (slot.implanted) return fail('SLOT_IMPLANTED', `Position ${slot.displayNumber} (${slot.hole}) is implanted — it cannot be removed`);
  const next = clone(s);
  const id = slot.assignedPhysicalId;
  if (id && next.needles[id]?.status === 'RESERVED') next.needles[id].status = dispositionStatus[disposition];
  next.slots = next.slots.filter((x) => x.id !== slotId);
  if (!activeSlots(next).some((x) => x.hole === slot.hole)) next.anchors = (next.anchors ?? []).filter((a) => a.hole !== slot.hole);
  const renumbered = renumberActive(next);
  return {
    ok: true,
    state: commitUndoable(s, next, 'REMOVE_POSITION',
      { slot: slot.displayNumber, hole: slot.hole, needle: id ?? null, seedCount: slot.seedCount },
      { removed: slot.hole, needle: id ?? null, needleStatus: id ? next.needles[id].status : undefined, renumbered }, reason),
  };
}

/**
 * Add a needle at a template position that has no slot in the active plan (adaptive addition in the OR).
 * All positions are then renumbered upper-left → lower-right (VariSeed order); physical needle numbers never change.
 * With fromSlotId, the needle is moved from that (unimplanted) position, which is removed.
 */
export function addSlotWithNeedle(s: CaseState, hole: string, needleId: string, opts: { fromSlotId?: string; retractionMm?: number; reason?: string } = {}): Result {
  // In the implant phase only a fresh addition is allowed (extra needle inserted after/among implants).
  // Like planning, all display numbers are then renumbered upper-left → lower-right (VariSeed, user 2026-12-01).
  const implantPhase = s.phase === 'IMPLANT';
  const lock = implantPhase && !opts.fromSlotId ? (activeVersion(s).status === 'LOCKED' ? editable(s) : null) : editable(s);
  if (lock) return { ok: false, error: lock };
  if (!parseHole(hole)) return fail('INVALID_INPUT', `${hole} is not a template position`);
  const act = activeSlots(s);
  // A hole may take an extra needle only when every needle already there is implanted (re-insertion in the OR).
  const atHole = act.filter((x) => x.hole === hole);
  if (atHole.some((x) => !x.implanted)) return fail('SLOT_OCCUPIED', `${hole} already has a plan slot`);
  if (atHole.length && opts.fromSlotId) return fail('SLOT_OCCUPIED', `${hole} is occupied by an implanted needle — use Add extra needle`);
  const needle = s.needles[needleId];
  if (!needle) return fail('NOT_FOUND', `Needle #${needleId} is not in inventory`);
  if (needle.status === 'IMPLANTED') return fail('NEEDLE_IMPLANTED', `Needle #${needleId} is IMPLANTED`);
  let from: PlanSlot | undefined;
  if (opts.fromSlotId) {
    const f = findActiveSlot(s, opts.fromSlotId);
    if (isErr(f)) return { ok: false, error: f };
    if (f.implanted) return fail('SLOT_IMPLANTED', 'Implanted needles cannot be moved');
    if (f.assignedPhysicalId !== needleId) return fail('INVALID_INPUT', `Slot ${f.displayNumber} does not hold #${needleId}`);
    from = f;
  } else {
    const other = assignedElsewhere(s, needleId);
    if (other) return fail('NEEDLE_ALREADY_ASSIGNED', `Needle #${needleId} is already assigned to plan slot ${other.displayNumber} (${other.hole})`);
    if (needle.status !== 'AVAILABLE') return fail('NEEDLE_NOT_AVAILABLE', `Needle #${needleId} is ${needle.status}, not AVAILABLE`);
  }
  const next = clone(s);
  const r = opts.retractionMm ?? 0;
  const offsetsMm = [r, ...needle.spacingMm.map((_, k) => r + needle.spacingMm.slice(0, k + 1).reduce((a, b) => a + b, 0))];
  const slot: PlanSlot = {
    id: ctx.uuid(), planVersionId: s.activeVersionId, displayNumber: Math.max(0, ...act.map((x) => x.displayNumber)) + 1,
    hole, seedCount: needle.seedCount, spacingMm: [...needle.spacingMm], sourceModel: s.sourceModel,
    offsetsMm, planeIndices: offsetsMm.map((o) => Math.round(o / PLANE_STEP_MM)), assignedPhysicalId: needleId, implanted: false, addedInOr: true,
  };
  next.slots.push(slot);
  if (from) next.slots = next.slots.filter((x) => x.id !== from!.id); // moved: the old position is removed
  next.needles[needleId].status = 'RESERVED';
  const renumbered = renumberActive(next);
  return {
    ok: true,
    state: commitUndoable(s, next, from ? 'MOVE_TO_NEW_POSITION' : atHole.length ? 'ADD_AT_IMPLANTED_POSITION' : implantPhase ? 'ADD_POSITION_DURING_IMPLANT' : 'ADD_POSITION',
      { hole, slot: null, fromSlot: from ? { slot: from.displayNumber, hole: from.hole } : undefined },
      { hole, slot: slot.displayNumber, needle: needleId, seedCount: needle.seedCount, removed: from?.hole, renumbered }, opts.reason ?? 'Adaptive addition in OR — must match VariSeed adaptive plan'),
  };
}

/**
 * One-tap implant record (user request 2026-11-29): no ID re-entry or second verifier.
 * Logged with the operator as actor. Undoable (logged) so a mistaken tap can be corrected.
 */
export function markImplantedQuick(s: CaseState, slotId: string): Result {
  const v = activeVersion(s);
  if (v.status === 'LOCKED') return fail('PLAN_LOCKED', `${v.label} is LOCKED`);
  const slot = findActiveSlot(s, slotId);
  if (isErr(slot)) return { ok: false, error: slot };
  if (slot.implanted) return fail('SLOT_IMPLANTED', `Position ${slot.displayNumber} already implanted`);
  if (!slot.assignedPhysicalId) return fail('SLOT_EMPTY', 'No needle loaded at this position');
  const needle = s.needles[slot.assignedPhysicalId];
  const next = clone(s);
  next.slots.find((x) => x.id === slotId)!.implanted = true;
  next.needles[needle.id].status = 'IMPLANTED';
  return {
    ok: true,
    state: commitUndoable(s, next, 'IMPLANT',
      { slot: slot.displayNumber, hole: slot.hole, needle: needle.id, status: 'RESERVED' },
      { slot: slot.displayNumber, hole: slot.hole, needle: needle.id, seedCount: needle.seedCount, status: 'IMPLANTED', verifiers: [s.operator || 'unknown'], planVersion: v.label, mode: 'one-tap' }),
  };
}

/** Spec §5F: confirm needle ID, two distinct verifiers, plan must be REVIEWED. Commit point (clears undo). */
export function markImplanted(s: CaseState, slotId: string, confirmNeedleId: string, verifiers: [string, string]): Result {
  const v = activeVersion(s);
  if (v.status !== 'REVIEWED') return fail('PLAN_NOT_REVIEWED', `${v.label} is ${v.status}. Implant may be recorded only on a REVIEWED (TPS-approved) plan version.`);
  const slot = findActiveSlot(s, slotId);
  if (isErr(slot)) return { ok: false, error: slot };
  if (slot.implanted) return fail('SLOT_IMPLANTED', `Slot ${slot.displayNumber} already implanted`);
  if (!slot.assignedPhysicalId) return fail('SLOT_EMPTY', 'No needle allocated to this slot');
  if (confirmNeedleId.trim() !== slot.assignedPhysicalId) return fail('VERIFICATION_FAILED', `Entered needle #${confirmNeedleId} does not match allocated #${slot.assignedPhysicalId}`);
  const [p1, p2] = verifiers.map((x) => x.trim());
  if (!p1 || !p2 || p1.toLowerCase() === p2.toLowerCase()) return fail('VERIFICATION_FAILED', 'Two different authorized verifiers are required');
  const needle = s.needles[slot.assignedPhysicalId];
  const compat = checkCompatibility(needle, slot);
  if (compat) return { ok: false, error: compat };
  const next = clone(s);
  next.slots.find((x) => x.id === slotId)!.implanted = true;
  next.needles[needle.id].status = 'IMPLANTED';
  audit(next, 'IMPLANT', { slot: slot.displayNumber, hole: slot.hole, needle: needle.id, status: 'RESERVED' },
    { slot: slot.displayNumber, hole: slot.hole, needle: needle.id, seedCount: needle.seedCount, status: 'IMPLANTED', verifiers: [p1, p2], planVersion: v.label });
  next.undoStack = []; // implant is a committed clinical record — earlier edits are no longer undoable
  next.redoStack = [];
  return { ok: true, state: next };
}

// ------------------------------------------------------------------ Anchoring needles (implant phase)

/**
 * Anchoring needles (user workflow, 2026-11-30): right after the final plan, the source needles planned for the two
 * anchor holes are inserted first (step 1, "anchored"). Implant then runs in display order; when the call-out reaches
 * an anchor hole the needle is already in place and its seeds are implanted there (step 2). Nothing is pulled out.
 * Side is stored as screen side ('L' = screen left); labels are patient-based: screen left = patient Rt, right = Lt.
 */
export const anchorSideLabel = (side: 'L' | 'R'): 'Rt' | 'Lt' => (side === 'L' ? 'Rt' : 'Lt');
export const anchorAt = (s: CaseState, hole: string): AnchorNeedle | undefined => (s.anchors ?? []).find((a) => a.hole === hole && a.status !== 'REMOVED');

/**
 * Default left/right anchoring holes (operator can change them). Heuristic (guess, to be confirmed clinically):
 * ignore the most anterior and posterior rows, take the row with the widest left–right span (ties → more posterior row,
 * i.e. lower row value), and pick its left-most and right-most holes. For the demo pre-plan this gives b1.5 (#11) / e1.5 (#14).
 */
export function suggestAnchors(s: CaseState): { side: 'L' | 'R'; hole: string }[] {
  const pts = activeSlots(s).filter((x) => !x.implanted).map((x) => ({ hole: x.hole, p: parseHole(x.hole)! })).filter((x) => x.p);
  if (pts.length < 2) return [];
  const rows = [...new Set(pts.map((x) => x.p.row))].sort((a, b) => a - b);
  const inner = rows.length > 2 ? rows.slice(1, -1) : rows;
  let best: { row: number; span: number } | undefined;
  for (const r of inner) {
    const xs = pts.filter((x) => x.p.row === r).map((x) => x.p.x);
    const span = Math.max(...xs) - Math.min(...xs);
    if (!best || span > best.span) best = { row: r, span }; // rows ascend, so ties keep the lower (more posterior) row
  }
  let inRow = pts.filter((x) => x.p.row === best!.row);
  if (best!.span === 0) inRow = pts; // degenerate: fall back to whole plan
  const l = inRow.reduce((a, b) => (b.p.x < a.p.x ? b : a));
  const r = inRow.reduce((a, b) => (b.p.x > a.p.x ? b : a));
  return l.hole === r.hole ? [] : [{ side: 'L', hole: l.hole }, { side: 'R', hole: r.hole }];
}


/** Anchor side from the column (user 2026-12-01): left of D (A…c) = Rt (side L), right of D (d…G) = Lt (side R); D itself has none. */
export function anchorSideFor(hole: string): 'L' | 'R' | undefined {
  const p = parseHole(hole);
  if (!p || p.x === 0) return undefined;
  return p.x < 0 ? 'L' : 'R';
}

/** Planned anchors whose Rt/Lt does not match their column (cases saved before 2026-12-23 may hold them). */
export const misplacedAnchors = (s: CaseState): AnchorNeedle[] => {
  const holes = new Set(activeSlots(s).map((x) => x.hole));
  return (s.anchors ?? []).filter((a) => a.status === 'PLANNED' && holes.has(a.hole) && anchorSideFor(a.hole) !== a.side);
};

/**
 * Planning phase (user 2026-12-01): mark / unmark the needle at a hole as an anchoring needle. Rt/Lt follows the
 * column (anchorSideFor); marking a second one on the same side replaces the first. Undoable.
 */
export function toggleAnchor(s: CaseState, hole: string): Result {
  if ((s.phase ?? 'PLANNING') !== 'PLANNING') return fail('INVALID_INPUT', 'Anchoring needles are chosen in the planning phase');
  const marked = (s.anchors ?? []).find((a) => a.hole === hole);
  if (marked) { // untick, also when its stored side is wrong or the hole is on D
    const next = clone(s);
    next.anchors = (s.anchors ?? []).filter((a) => a.hole !== hole);
    return { ok: true, state: commitUndoable(s, next, 'ANCHOR_CLEAR', { side: marked.side, hole }, { side: marked.side, hole: null }) };
  }
  const side = anchorSideFor(hole);
  if (!side) return fail('INVALID_INPUT', `${hole}: column D is the midline — not Rt or Lt`);
  const act = activeSlots(s).filter((x) => x.hole === hole);
  if (!act.length) return fail('NOT_FOUND', `${hole} is not a plan position`);
  if (act.every((x) => x.implanted)) return fail('SLOT_IMPLANTED', `${hole} is already implanted`);
  const cur = (s.anchors ?? []).find((a) => a.side === side);
  const next = clone(s);
  next.anchors = [...(s.anchors ?? []).filter((a) => a.side !== side), { side, hole, status: 'PLANNED' as const }]
    .sort((a, b) => a.side.localeCompare(b.side));
  return { ok: true, state: commitUndoable(s, next, 'ANCHOR_SET', { side, hole: cur?.hole ?? null }, { side, hole }) };
}

/** Implant phase step 1: record that one anchoring needle (the planned source needle at that hole) is in. Rt first, then Lt. */
export function insertAnchor(s: CaseState, side: 'L' | 'R'): Result {
  const a = (s.anchors ?? []).find((x) => x.side === side);
  if (!a || a.status !== 'PLANNED') return fail('INVALID_INPUT', `No ${anchorSideLabel(side)} anchoring needle waiting to be inserted`);
  const next = clone(s);
  next.anchors = next.anchors!.map((x) => (x.side === side ? { ...x, status: 'INSERTED' as const } : x));
  return { ok: true, state: commitUndoable(s, next, 'ANCHOR_INSERTED', { side, hole: a.hole }, { status: 'INSERTED' }) };
}

/** Anchoring needles still to be inserted, in call-out order: Rt (side L) then Lt (side R). */
export const pendingAnchors = (s: CaseState) => (s.anchors ?? []).filter((a) => a.status === 'PLANNED').sort((a, b) => a.side.localeCompare(b.side));



/**
 * Move a position (its needle not yet implanted) to another template hole.
 * - To an empty hole: display numbers are renumbered by the new position, upper-left → lower-right, as when a
 *   position is added or removed (user 2026-12-18).
 * - (implant phase) Onto a hole whose needles are all implanted — seed top-up: add a needle at a free hole first,
 *   then move it onto the implanted hole. Its display number is kept, ordered by the hole it was added at.
 * In the implant phase only positions added in the OR (not yet implanted) may move; the final plan stays fixed.
 */
export function movePosition(s: CaseState, slotId: string, hole: string, reason?: string): Result {
  const v = activeVersion(s);
  if (v.status === 'LOCKED') return fail('PLAN_LOCKED', `${v.label} is LOCKED`);
  const slot = findActiveSlot(s, slotId);
  if (isErr(slot)) return { ok: false, error: slot };
  if (slot.implanted) return fail('SLOT_IMPLANTED', 'Implanted needles cannot be moved');
  const implantPhase = s.phase === 'IMPLANT';
  if (implantPhase && !slot.addedInOr) return fail('IMPLANT_PHASE', 'Implant phase: only needles added in the OR can be moved (the final plan is fixed)');
  const p = parseHole(hole);
  if (!p) return fail('INVALID_INPUT', `${hole} is not a template position`);
  const norm = `${p.col}${p.row.toFixed(1)}`;
  if (norm === slot.hole) return fail('INVALID_INPUT', `Already at ${norm}`);
  const atHole = activeSlots(s).filter((x) => x.hole === norm);
  if (atHole.some((x) => !x.implanted)) return fail('SLOT_OCCUPIED', `${norm} already has a needle that is not implanted`);
  if (atHole.length && !implantPhase) return fail('SLOT_OCCUPIED', `${norm} is occupied`);
  // The inserted anchoring needle itself is in the patient. Once it is implanted, another needle at that hole is a top-up and may move.
  const isTopUp = activeSlots(s).some((x) => x.hole === slot.hole && x.implanted);
  if (!isTopUp && (s.anchors ?? []).some((a) => a.hole === slot.hole && a.status === 'INSERTED')) return fail('INVALID_INPUT', `${slot.hole} holds an inserted anchoring needle`);
  const next = clone(s);
  const ns = next.slots.find((x) => x.id === slotId)!;
  // Planning: a planned anchor follows its needle and takes the side of the new column. On D (no side), or when that side
  // already has another anchor, the mark is cleared (the UI warns). An INSERTED anchor belongs to its hole and stays.
  let anchorChange: { from: AnchorNeedle; to: AnchorNeedle | null } | undefined;
  const moved = implantPhase ? undefined : next.anchors?.find((a) => a.hole === slot.hole && a.status === 'PLANNED');
  if (moved) {
    const others = next.anchors!.filter((a) => a !== moved);
    const side = anchorSideFor(norm);
    const to = side && !others.some((a) => a.side === side) ? { ...moved, hole: norm, side } : null;
    next.anchors = (to ? [...others, to] : others).sort((a, b) => a.side.localeCompare(b.side));
    anchorChange = { from: moved, to };
  }
  const topUp = atHole.length > 0;
  let renumbered: Record<string, string> | undefined;
  if (topUp) {
    ns.originHole ??= ns.hole; // later renumbering keeps ordering it by the hole it was added at
    ns.hole = norm;
  } else {
    ns.hole = norm;
    delete ns.originHole; // ordered by where it is now
    renumbered = renumberActive(next);
  }
  return {
    ok: true,
    state: commitUndoable(s, next, topUp ? 'MOVE_TO_IMPLANTED_POSITION' : 'MOVE_POSITION',
      { slot: slot.displayNumber, hole: slot.hole, needle: slot.assignedPhysicalId ?? null },
      { slot: ns.displayNumber, hole: norm, needle: slot.assignedPhysicalId ?? null, topUp: topUp ? atHole.map((x) => x.assignedPhysicalId) : undefined, renumbered, anchorChange },
      reason ?? (topUp ? 'Seed top-up at an implanted position (number kept)' : 'Position moved — display numbers updated by position')),
  };
}

/** Change inventory status of an unassigned needle (e.g. quarantine, damaged). Never for IMPLANTED/RESERVED. */
export function setNeedleStatus(s: CaseState, needleId: string, status: Exclude<NeedleStatus, 'RESERVED' | 'IMPLANTED'>, reason: string): Result {
  const n = s.needles[needleId];
  if (!n) return fail('NOT_FOUND', `Needle #${needleId} not found`);
  if (n.status === 'IMPLANTED') return fail('NEEDLE_IMPLANTED', `Needle #${needleId} is IMPLANTED — status cannot change`);
  if (n.status === 'RESERVED') return fail('NEEDLE_ALREADY_ASSIGNED', `Needle #${needleId} is allocated — remove the allocation first`);
  if (n.status === status) return fail('INVALID_INPUT', `Needle #${needleId} is already ${status}`);
  if (!reason.trim()) return fail('INVALID_INPUT', 'A reason is required for inventory status changes');
  // Opened/damaged/discarded needles must not drift back to Available silently: require QUARANTINED→AVAILABLE only.
  if (status === 'AVAILABLE' && n.status !== 'QUARANTINED') return fail('NEEDLE_NOT_AVAILABLE', `A ${n.status} needle cannot be returned to Available`);
  const next = clone(s);
  next.needles[needleId].status = status;
  return { ok: true, state: commitUndoable(s, next, 'NEEDLE_STATUS', { needle: needleId, status: n.status }, { needle: needleId, status }, reason) };
}

export function undo(s: CaseState): Result {
  const top = s.undoStack[s.undoStack.length - 1];
  if (!top) return fail('NOTHING_TO_UNDO', '되돌릴 작업이 없습니다 (단계 전환, 케이스 불러오기, Lock 이전의 편집은 되돌릴 수 없음)');
  if (activeVersion(s).status === 'LOCKED' && top.action !== 'LOCK') return fail('PLAN_LOCKED', 'Plan is LOCKED');
  const next = clone(s);
  next.undoStack.pop();
  (next.redoStack ??= []).push({ eventId: top.eventId, action: top.action, snapshot: snapshot(s) });
  Object.assign(next, structuredClone(top.snapshot));
  audit(next, 'UNDO', { undoneEventId: top.eventId, action: top.action }, { restored: true });
  return { ok: true, state: next };
}

/** Re-apply the last undone edit. Logged as a REDO event; any new edit clears the redo list. */
export function redo(s: CaseState): Result {
  const top = s.redoStack?.[s.redoStack.length - 1];
  if (!top) return fail('NOTHING_TO_UNDO', 'Nothing to redo');
  if (activeVersion(s).status === 'LOCKED') return fail('PLAN_LOCKED', 'Plan is LOCKED');
  const next = clone(s);
  next.redoStack!.pop();
  next.undoStack.push({ eventId: top.eventId, action: top.action, snapshot: snapshot(s) });
  Object.assign(next, structuredClone(top.snapshot));
  audit(next, 'REDO', { redoneEventId: top.eventId, action: top.action }, { reapplied: true });
  return { ok: true, state: next };
}

/**
 * Implant phase, after Undo / Redo: the position the call-out should show (user 2027-01-01). An undone implant goes back
 * to that needle, so it is not skipped after a double tap; a redone one moves on to the next pending needle, as the
 * Implanted button does. undefined: no implant record changed — leave the call-out where it is.
 */
export function callOutAfterHistory(before: CaseState, after: CaseState): string | undefined {
  if (after.phase !== 'IMPLANT') return undefined;
  const was = new Map(activeSlots(before).map((x) => [x.id, x.implanted]));
  const q = implantQueue(after);
  const undone = q.find((x) => !x.implanted && was.get(x.id));
  if (undone) return undone.id;
  const redone = q.find((x) => x.implanted && was.get(x.id) === false);
  if (!redone) return undefined;
  return (q.find((x) => !x.implanted && x.displayNumber > redone.displayNumber) ?? q.find((x) => !x.implanted) ?? redone).id;
}

export function setPlanReviewed(s: CaseState, reviewers: [string, string]): Result {
  const v = activeVersion(s);
  if (v.status === 'LOCKED' || v.status === 'REVIEWED') return fail('INVALID_INPUT', `${v.label} is already ${v.status}`);
  const [a, b] = reviewers.map((x) => x.trim());
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) return fail('VERIFICATION_FAILED', 'Two different reviewers are required');
  const next = clone(s);
  const nv = activeVersion(next);
  nv.status = 'REVIEWED';
  nv.reviewedBy = [a, b];
  return { ok: true, state: commitUndoable(s, next, 'PLAN_REVIEWED', { status: v.status }, { status: 'REVIEWED', reviewedBy: [a, b] }, 'Attests TPS-approved plan matches app slot data') };
}

export function lockPlan(s: CaseState, signers: [string, string]): Result {
  const v = activeVersion(s);
  if (v.status !== 'REVIEWED') return fail('PLAN_NOT_REVIEWED', 'Only a REVIEWED plan can be locked');
  const [a, b] = signers.map((x) => x.trim());
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) return fail('VERIFICATION_FAILED', 'Two-person sign-off is required');
  const next = clone(s);
  const nv = activeVersion(next);
  nv.status = 'LOCKED';
  nv.lockedBy = [a, b];
  audit(next, 'PLAN_LOCKED', { status: 'REVIEWED' }, { status: 'LOCKED', lockedBy: [a, b] });
  next.undoStack = [];
  next.redoStack = [];
  return { ok: true, state: next };
}

// ---------------------------------------------------------------- Plan versions

export type SlotDraft = { hole: string; seedCount: number; retractionMm?: number; offsetsMm?: number[]; spacingMm?: number[]; sourceModel?: string };
export type ReconItem = { kind: 'CARRIED' | 'RELEASED' | 'IMPLANTED_CARRIED' | 'IMPLANTED_ORPHAN' | 'NEW_SLOT' | 'REMOVED_SLOT'; hole: string; needle?: string; message: string };

export function validateSlotDrafts(drafts: SlotDraft[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  drafts.forEach((d, i) => {
    const row = `Row ${i + 1} (${d.hole || '?'})`;
    if (!parseHole(d.hole)) errors.push(`${row}: hole label not on template (case-sensitive)`);
    if (seen.has(d.hole)) errors.push(`${row}: duplicate hole assignment`);
    seen.add(d.hole);
    if (!Number.isInteger(d.seedCount) || d.seedCount < 1 || d.seedCount > 6) errors.push(`${row}: invalid seed count`);
    if (d.offsetsMm === undefined && d.retractionMm === undefined) errors.push(`${row}: loading geometry (retraction/offsets) absent`);
    if (d.offsetsMm && d.offsetsMm.length !== d.seedCount) errors.push(`${row}: offsets count ≠ seed count`);
  });
  if (drafts.length === 0) errors.push('Plan has no slots');
  return errors;
}

/**
 * Create a new immutable plan version (Spec §4.4, §5C/E). Matching to the previous version is by hole
 * (case-sensitive), never by display number. Physical IDs are never rewritten; old slots are untouched.
 */
export function createPlanVersion(s: CaseState, drafts: SlotDraft[], label: string, reason: string, source: PlanVersion['source'] = 'MANUAL'): Result<CaseState> & { recon?: ReconItem[] } {
  const errors = validateSlotDrafts(drafts);
  if (errors.length) return fail('INVALID_INPUT', errors.join('\n'));
  if (!reason.trim()) return fail('INVALID_INPUT', 'Reason required (e.g. TPS re-export reference)');
  const prev = activeVersion(s);
  const prevSlots = activeSlots(s);
  const next = clone(s);
  const version: PlanVersion = { id: ctx.uuid(), label, createdAt: ctx.now(), source, status: 'DRAFT', parentVersionId: prev.id };
  const recon: ReconItem[] = [];
  const ordered = orderForDisplay(drafts);
  const newSlots: PlanSlot[] = ordered.map((d, i) => {
    const offsetsMm = d.offsetsMm ?? Array.from({ length: d.seedCount }, (_, k) => (d.retractionMm ?? 0) + k * 10);
    const slot: PlanSlot = {
      id: ctx.uuid(), planVersionId: version.id, displayNumber: i + 1, hole: d.hole, seedCount: d.seedCount,
      spacingMm: d.spacingMm ?? offsetsMm.slice(1).map((o, k) => o - offsetsMm[k]),
      sourceModel: d.sourceModel ?? s.sourceModel,
      offsetsMm, planeIndices: offsetsMm.map((o) => Math.round(o / PLANE_STEP_MM)), implanted: false,
    };
    const old = prevSlots.find((p) => p.hole === d.hole);
    if (!old) {
      recon.push({ kind: 'NEW_SLOT', hole: d.hole, message: `New slot ${slot.displayNumber} at ${d.hole} — needs allocation` });
      return slot;
    }
    slot.carriedFromSlotId = old.id;
    if (old.assignedPhysicalId) {
      const n = next.needles[old.assignedPhysicalId];
      if (old.implanted) {
        slot.assignedPhysicalId = n.id;
        slot.implanted = true;
        const mismatch = checkCompatibility(n, slot);
        recon.push({ kind: 'IMPLANTED_CARRIED', hole: d.hole, needle: n.id, message: `#${n.id} already implanted at ${d.hole}${mismatch ? ` — WARNING: ${mismatch.message}` : ''}` });
      } else if (!checkCompatibility(n, slot)) {
        slot.assignedPhysicalId = n.id;
        recon.push({ kind: 'CARRIED', hole: d.hole, needle: n.id, message: `#${n.id} carried forward to slot ${slot.displayNumber} (was ${old.displayNumber})` });
      } else {
        n.status = 'AVAILABLE';
        recon.push({ kind: 'RELEASED', hole: d.hole, needle: n.id, message: `#${n.id} incompatible with revised ${d.hole} (${old.seedCount}→${d.seedCount} seeds) — returned to Available (not implanted)` });
      }
    }
    return slot;
  });
  for (const old of prevSlots) {
    if (ordered.some((d) => d.hole === old.hole)) continue;
    if (old.implanted) {
      recon.push({ kind: 'IMPLANTED_ORPHAN', hole: old.hole, needle: old.assignedPhysicalId, message: `WARNING: #${old.assignedPhysicalId} was implanted at ${old.hole}, which is absent from ${label}. Resolve with TPS.` });
    } else {
      if (old.assignedPhysicalId) next.needles[old.assignedPhysicalId].status = 'AVAILABLE';
      recon.push({ kind: 'REMOVED_SLOT', hole: old.hole, needle: old.assignedPhysicalId, message: `Slot ${old.hole} removed from plan${old.assignedPhysicalId ? ` — #${old.assignedPhysicalId} returned to Available` : ''}` });
    }
  }
  const pv = next.planVersions.find((v) => v.id === prev.id)!;
  pv.status = 'SUPERSEDED';
  next.planVersions.push(version);
  next.slots.push(...newSlots);
  next.activeVersionId = version.id;
  const ev = audit(next, 'PLAN_VERSION_CREATED', { version: prev.label }, { version: label, slots: newSlots.length, recon }, reason);
  next.undoStack.push({ eventId: ev.id, action: 'PLAN_VERSION_CREATED', snapshot: snapshot(s) });
  next.redoStack = [];
  return { ok: true, state: next, recon };
}

/** Convenience: revise one hole's seed count (draft documentation pending TPS re-export). */
export function draftsFromActive(s: CaseState): SlotDraft[] {
  return orderForDisplay(activeSlots(s)).map((x) => ({ hole: x.hole, seedCount: x.seedCount, offsetsMm: x.offsetsMm, spacingMm: x.spacingMm, sourceModel: x.sourceModel }));
}

// ---------------------------------------------------------------- Reporting

export type Totals = {
  needles: Record<NeedleStatus, number>;
  seeds: Record<NeedleStatus, number>;
  totalNeedles: number;
  totalImplantSeeds: number;
  qaSeeds: number;
  totalSources: number;
  reconciles: boolean;
  bySeedClass: Record<number, Record<NeedleStatus, number>>;
};

const zero = (): Record<NeedleStatus, number> => ({ AVAILABLE: 0, RESERVED: 0, IMPLANTED: 0, QUARANTINED: 0, DAMAGED: 0, DISCARDED: 0 });

export function totals(s: CaseState, receivedImplantSeeds = s.receivedImplantSeeds ?? 46): Totals {
  const needles = zero();
  const seeds = zero();
  const bySeedClass: Totals['bySeedClass'] = {};
  for (const n of Object.values(s.needles)) {
    needles[n.status]++;
    seeds[n.status] += n.seedCount;
    (bySeedClass[n.seedCount] ??= zero())[n.status]++;
  }
  const totalImplantSeeds = Object.values(seeds).reduce((a, b) => a + b, 0);
  // Invariant 1 cross-check: every RESERVED/IMPLANTED needle appears in exactly one active slot (implanted may be orphaned → flagged by recon).
  const act = activeSlots(s);
  const reservedOk = Object.values(s.needles).filter((n) => n.status === 'RESERVED').every((n) => act.filter((x) => x.assignedPhysicalId === n.id).length === 1);
  const dupOk = new Set(act.filter((x) => x.assignedPhysicalId).map((x) => x.assignedPhysicalId)).size === act.filter((x) => x.assignedPhysicalId).length;
  return {
    needles, seeds, bySeedClass,
    totalNeedles: Object.keys(s.needles).length,
    totalImplantSeeds,
    qaSeeds: s.qaSeeds.count,
    totalSources: totalImplantSeeds + s.qaSeeds.count,
    reconciles: totalImplantSeeds === receivedImplantSeeds && reservedOk && dupOk,
  };
}

export type VersionDiffRow = { hole: string; change: 'ADDED' | 'REMOVED' | 'SEED_COUNT' | 'RENUMBERED' | 'UNCHANGED'; before?: PlanSlot; after?: PlanSlot };

export function diffVersions(s: CaseState, fromId: string, toId: string): VersionDiffRow[] {
  const a = s.slots.filter((x) => x.planVersionId === fromId);
  const b = s.slots.filter((x) => x.planVersionId === toId);
  const rows: VersionDiffRow[] = [];
  for (const after of b) {
    const before = a.find((x) => x.hole === after.hole);
    if (!before) rows.push({ hole: after.hole, change: 'ADDED', after });
    else if (before.seedCount !== after.seedCount) rows.push({ hole: after.hole, change: 'SEED_COUNT', before, after });
    else if (before.displayNumber !== after.displayNumber) rows.push({ hole: after.hole, change: 'RENUMBERED', before, after });
    else rows.push({ hole: after.hole, change: 'UNCHANGED', before, after });
  }
  for (const before of a) if (!b.some((x) => x.hole === before.hole)) rows.push({ hole: before.hole, change: 'REMOVED', before });
  return rows;
}

export function allocationCsv(s: CaseState): string {
  const v = activeVersion(s);
  const head = 'case,planVersion,planStatus,displayNumber,hole,seedCount,physicalNeedle,needleStatus,implanted';
  const rows = orderForDisplay(activeSlots(s))
    .sort((x, y) => x.displayNumber - y.displayNumber)
    .map((x) => [s.caseCode, v.label, v.status, x.displayNumber, x.hole, x.seedCount, x.assignedPhysicalId ?? '', x.assignedPhysicalId ? s.needles[x.assignedPhysicalId]?.status : '', x.implanted].join(','));
  return [head, ...rows].join('\n');
}
