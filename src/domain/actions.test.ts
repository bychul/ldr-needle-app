import { describe, expect, it } from 'vitest';
import { buildDemoCase as demo, buildInventory } from './demo';

const buildDemoCase = () => demo({ preallocate: false });
import {
  toggleAnchor, insertAnchor, pendingAnchors, anchorSideFor,
  addSlotWithNeedle, removePosition, activeSlots, assignNeedle, candidatesFor, createPlanVersion, diffVersions, draftsFromActive, lockPlan, markImplanted,
  removeAllocation, replaceNeedle, setNeedleStatus, swapAllocations, totals, undo, redo, markImplantedQuick, setPhase, planSummary, implantQueue, validateSlotDrafts, suggestAnchors, anchorAt, anchorSideLabel, movePosition, callOutAfterHistory,
} from './actions';
import type { CaseState, Result } from './types';

const ok = (r: Result): CaseState => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.state;
};
const slotBy = (s: CaseState, pred: (seeds: number) => boolean, nth = 0) => activeSlots(s).filter((x) => pred(x.seedCount))[nth];
const slotNo = (s: CaseState, n: number) => activeSlots(s).find((x) => x.displayNumber === n)!;
const V: [string, string] = ['Physicist A', 'Physician B'];
// Needle numbering in the demo: #1–21 = pre-plan sequence; extras #22–24 (1 seed), #25–27 (2 seeds).
// 1-seed: 1 2 7 8 9 11 12 19 21 22 23 24 · 2-seed: 4 5 6 10 13 14 15 20 25 26 27 · 3-seed: 3 16 17 18
const byCount: Record<number, string> = { 1: '1', 2: '13', 3: '3' };

describe('initial inventory (Spec §10)', () => {
  it('pre-plan 21 needles (37 seeds) + extras 1×3, 2×3 = 27 needles / 46 seeds, +5 QA = 51', () => {
    const s = buildDemoCase();
    const t = totals(s);
    expect(t.totalNeedles).toBe(27);
    expect(t.bySeedClass[1].AVAILABLE).toBe(12);
    expect(t.bySeedClass[2].AVAILABLE).toBe(11);
    expect(t.bySeedClass[3].AVAILABLE).toBe(4);
    expect(t.totalImplantSeeds).toBe(46);
    expect(t.qaSeeds).toBe(5);
    expect(t.totalSources).toBe(51);
    expect(t.reconciles).toBe(true);
  });
  it('needle #n carries the seed count of pre-plan slot n; extras continue numbering in order', () => {
    const s = buildDemoCase();
    for (const slot of activeSlots(s)) expect(s.needles[String(slot.displayNumber)].seedCount).toBe(slot.seedCount);
    expect(s.needles['18'].seedCount).toBe(3);
    expect(['22', '23', '24'].map((i) => s.needles[i].seedCount)).toEqual([1, 1, 1]);
    expect(['25', '26', '27'].map((i) => s.needles[i].seedCount)).toEqual([2, 2, 2]);
    expect(Object.values(s.needles).filter((n) => n.origin === 'EXTRA').map((n) => n.id)).toEqual(['22', '23', '24', '25', '26', '27']);
  });
  it('custom extra order is numbered in the order entered', () => {
    const inv = buildInventory([1, 2], [{ seedCount: 2, qty: 2 }, { seedCount: 1, qty: 1 }, { seedCount: 3, qty: 1 }]);
    expect(Object.values(inv).map((n) => `${n.id}:${n.seedCount}`)).toEqual(['1:1', '2:2', '3:2', '4:2', '5:1', '6:3']);
  });
  it('default case is pre-allocated: circle shows needle # = pre-plan #, extras Available', () => {
    const s = demo();
    for (const slot of activeSlots(s)) expect(slot.assignedPhysicalId).toBe(String(slot.displayNumber));
    expect(Object.values(s.needles).filter((n) => n.status === 'RESERVED')).toHaveLength(21);
    expect(Object.values(s.needles).filter((n) => n.status === 'AVAILABLE').map((n) => n.id)).toEqual(['22', '23', '24', '25', '26', '27']);
    expect(totals(s).reconciles).toBe(true);
  });
  it('adaptive change on pre-allocated case: remove #4 (2-seed), assign extra #25', () => {
    let s = demo();
    const slot4 = activeSlots(s).find((x) => x.displayNumber === 4)!;
    s = ok(removeAllocation(s, slot4.id));
    expect(s.needles['4'].status).toBe('AVAILABLE');
    s = ok(assignNeedle(s, slot4.id, '25'));
    expect(activeSlots(s).find((x) => x.id === slot4.id)!.assignedPhysicalId).toBe('25');
    const r = assignNeedle(s, activeSlots(s).find((x) => x.displayNumber === 1)!.id, '26');
    expect(!r.ok && r.error.code).toBe('SLOT_OCCUPIED');
  });
  it('QA loose seeds are never offered as implant candidates', () => {
    const s = buildDemoCase();
    for (const slot of activeSlots(s)) for (const c of candidatesFor(s, slot.id)) expect(c.sterile).toBe(true);
    expect(Object.keys(s.needles)).toHaveLength(27);
  });
  it('demo plan matches the VariSeed reference: numbering upper-left → lower-right, 37 seeds', () => {
    const s = buildDemoCase();
    const a = activeSlots(s).sort((x, y) => x.displayNumber - y.displayNumber);
    expect(a.map((x) => x.hole)).toEqual(['c3.0', 'd3.0', 'C2.5', 'c2.5', 'd2.5', 'e2.5', 'b2.0', 'c2.0', 'd2.0', 'e2.0', 'b1.5', 'c1.5', 'd1.5', 'e1.5', 'b1.0', 'C1.0', 'c1.0', 'd1.0', 'E1.0', 'e1.0', 'F1.0']);
    expect(a.map((x) => x.seedCount).join('')).toBe('113222111211222333121');
    expect(a.reduce((n, x) => n + x.seedCount, 0)).toBe(37);
  });
  it('demo plan has 9×1, 8×2, 4×3 slots with unique display numbers', () => {
    const s = buildDemoCase();
    const a = activeSlots(s);
    expect(a.filter((x) => x.seedCount === 1)).toHaveLength(9);
    expect(a.filter((x) => x.seedCount === 2)).toHaveLength(8);
    expect(a.filter((x) => x.seedCount === 3)).toHaveLength(4);
    expect(new Set(a.map((x) => x.displayNumber)).size).toBe(21);
  });
});

describe('assignment', () => {
  it('rejects #13 (2-seed) in a 1-seed slot with SEED_COUNT_MISMATCH', () => {
    const s = buildDemoCase();
    const r = assignNeedle(s, slotBy(s, (n) => n === 1).id, '13');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('SEED_COUNT_MISMATCH');
    expect(s.needles['13'].status).toBe('AVAILABLE');
  });
  it('2-seed slot offers exactly the 2-seed needles 4 5 6 10 13 14 15 20 25 26 27', () => {
    const s = buildDemoCase();
    expect(candidatesFor(s, slotBy(s, (n) => n === 2).id).map((n) => n.id)).toEqual(['4', '5', '6', '10', '13', '14', '15', '20', '25', '26', '27']);
  });
  it('assigning #13 to a matching 2-seed slot removes it from Available; second assignment is rejected', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 2, 0);
    const b = slotBy(s, (n) => n === 2, 1);
    s = ok(assignNeedle(s, a.id, '13'));
    expect(s.needles['13'].status).toBe('RESERVED');
    expect(activeSlots(s).find((x) => x.id === a.id)!.assignedPhysicalId).toBe('13');
    expect(candidatesFor(s, b.id).map((n) => n.id)).not.toContain('13');
    const r = assignNeedle(s, b.id, '13');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('NEEDLE_ALREADY_ASSIGNED');
    expect(s.audit.at(-1)!.action).toBe('ASSIGN');
  });
  it('refuses to assign onto an occupied slot', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 2);
    s = ok(assignNeedle(s, a.id, '13'));
    const r = assignNeedle(s, a.id, '14');
    expect(r.ok).toBe(false);
  });
  it('hard-stops on missing loading data and on spacing/model mismatch', () => {
    let s = buildDemoCase();
    const slot = slotBy(s, (n) => n === 2);
    s = structuredClone(s);
    delete s.slots.find((x) => x.id === slot.id)!.spacingMm;
    let r = assignNeedle(s, slot.id, '13');
    expect(!r.ok && r.error.code).toBe('MISSING_LOADING_DATA');
    s = buildDemoCase();
    const slot2 = slotBy(s, (n) => n === 2);
    s.needles['13'].spacingMm = [5];
    r = assignNeedle(s, slot2.id, '13');
    expect(!r.ok && r.error.code).toBe('LOADING_MISMATCH');
  });
  it('does not mutate the input state', () => {
    const s = buildDemoCase();
    const before = JSON.stringify(s);
    assignNeedle(s, slotBy(s, (n) => n === 2).id, '13');
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('remove / implant', () => {
  it('removing an unimplanted RESERVED #13 returns it to Available and logs the event', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 2);
    s = ok(assignNeedle(s, a.id, '13'));
    s = ok(removeAllocation(s, a.id, 'RETURN_TO_AVAILABLE', 'surgeon request'));
    expect(s.needles['13'].status).toBe('AVAILABLE');
    expect(activeSlots(s).find((x) => x.id === a.id)!.assignedPhysicalId).toBeUndefined();
    const ev = s.audit.at(-1)!;
    expect(ev.action).toBe('REMOVE');
    expect(ev.reason).toBe('surgeon request');
    expect(ev.actor).toBe('Demo Operator');
  });
  it('removing with opened/damaged disposition does NOT return the needle to Available', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 2);
    s = ok(assignNeedle(s, a.id, '13'));
    s = ok(removeAllocation(s, a.id, 'DAMAGED', 'bent'));
    expect(s.needles['13'].status).toBe('DAMAGED');
    expect(candidatesFor(s, a.id).map((n) => n.id)).not.toContain('13');
    expect(setNeedleStatus(s, '13', 'AVAILABLE', 'oops').ok).toBe(false);
  });
  it('an IMPLANTED #13 cannot be removed, returned, replaced, swapped or reassigned', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 2, 0);
    const b = slotBy(s, (n) => n === 2, 1);
    s = ok(assignNeedle(s, a.id, '13'));
    s = ok(assignNeedle(s, b.id, '14'));
    s = ok(markImplanted(s, a.id, '13', V));
    expect(s.needles['13'].status).toBe('IMPLANTED');
    const rm = removeAllocation(s, a.id);
    expect(!rm.ok && rm.error.code).toBe('NEEDLE_IMPLANTED');
    expect(s.needles['13'].status).toBe('IMPLANTED');
    expect(replaceNeedle(s, a.id, '20').ok).toBe(false);
    expect(swapAllocations(s, a.id, b.id).ok).toBe(false);
    expect(setNeedleStatus(s, '13', 'AVAILABLE', 'x').ok).toBe(false);
    const c = slotBy(s, (n) => n === 2, 2);
    expect(!assignNeedle(s, c.id, '13').ok).toBe(true);
    expect(undo(s).ok).toBe(false); // implant is a commit point
  });
  it('implant requires matching needle ID and two different verifiers', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 2);
    s = ok(assignNeedle(s, a.id, '13'));
    expect(markImplanted(s, a.id, '14', V).ok).toBe(false);
    expect(markImplanted(s, a.id, '13', ['A', 'a']).ok).toBe(false);
    expect(markImplanted(s, a.id, '13', ['A', '']).ok).toBe(false);
    expect(markImplanted(s, a.id, '13', V).ok).toBe(true);
  });
});

describe('replace (scenario C)', () => {
  it('replacing 2-seed #13 by a 1-seed needle in the same 2-seed slot is rejected', () => {
    let s = buildDemoCase();
    const a = slotNo(s, 4); // c2.5, 2 seeds on the reference layout
    expect(a.seedCount).toBe(2);
    s = ok(assignNeedle(s, a.id, '13'));
    const r = replaceNeedle(s, a.id, '22');
    expect(!r.ok && r.error.code).toBe('SEED_COUNT_MISMATCH');
    expect(s.needles['13'].status).toBe('RESERVED');
  });
  it('after a revised plan version makes slot hole 1-seed: #13 returns to Available, #22 (extra 1-seed) assigned; display # and count unchanged by reassignment', () => {
    let s = buildDemoCase();
    const slot3 = slotNo(s, 4);
    expect(slot3.seedCount).toBe(2);
    s = ok(assignNeedle(s, slot3.id, '13'));
    s = ok(removeAllocation(s, slot3.id, 'RETURN_TO_AVAILABLE', 'TPS revision pending'));
    expect(s.needles['13'].status).toBe('AVAILABLE');
    const drafts = draftsFromActive(s).map((d) => (d.hole === slot3.hole ? { ...d, seedCount: 1, offsetsMm: [d.offsetsMm![0]], spacingMm: [] } : d));
    s = ok(createPlanVersion(s, drafts, 'OR v2', 'TPS re-export #2'));
    const v2slot = activeSlots(s).find((x) => x.hole === slot3.hole)!;
    expect(v2slot.seedCount).toBe(1);
    // allocation is allowed on the DRAFT v2; implant waits for review
    s = ok(assignNeedle(s, v2slot.id, '22'));
    const after = activeSlots(s).find((x) => x.id === v2slot.id)!;
    expect(after.assignedPhysicalId).toBe('22');
    expect(after.displayNumber).toBe(v2slot.displayNumber);
    expect(after.seedCount).toBe(1);
  });
  it('replace on a 1-seed slot swaps the center label only, old needle back to Available', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 1);
    s = ok(assignNeedle(s, a.id, '1'));
    s = ok(replaceNeedle(s, a.id, '22'));
    const after = activeSlots(s).find((x) => x.id === a.id)!;
    expect(after.assignedPhysicalId).toBe('22');
    expect(after.displayNumber).toBe(a.displayNumber);
    expect(after.seedCount).toBe(1);
    expect(s.needles['1'].status).toBe('AVAILABLE');
    expect(s.needles['22'].status).toBe('RESERVED');
  });
});

describe('swap (scenario D)', () => {
  it('swapping two compatible unused needles is atomic and logged', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 2, 0);
    const b = slotBy(s, (n) => n === 2, 1);
    s = ok(assignNeedle(s, a.id, '14'));
    s = ok(assignNeedle(s, b.id, '15'));
    const n = s.audit.length;
    s = ok(swapAllocations(s, a.id, b.id));
    expect(activeSlots(s).find((x) => x.id === a.id)!.assignedPhysicalId).toBe('15');
    expect(activeSlots(s).find((x) => x.id === b.id)!.assignedPhysicalId).toBe('14');
    expect(s.audit.length).toBe(n + 1);
    expect(s.audit.at(-1)!.action).toBe('SWAP');
  });
  it('mismatched swap is rejected and nothing changes', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 1);
    const b = slotBy(s, (n) => n === 2);
    s = ok(assignNeedle(s, a.id, '1'));
    s = ok(assignNeedle(s, b.id, '13'));
    const before = JSON.stringify(s);
    const r = swapAllocations(s, a.id, b.id);
    expect(!r.ok && r.error.code).toBe('SEED_COUNT_MISMATCH');
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('plan versions (scenario E)', () => {
  it('reordered display numbers do not rewrite physical IDs or old history', () => {
    let s = buildDemoCase();
    const v1 = s.activeVersionId;
    const target = slotNo(s, 5);
    s = ok(assignNeedle(s, target.id, byCount[target.seedCount]));
    const pid = activeSlots(s).find((x) => x.id === target.id)!.assignedPhysicalId;
    const auditBefore = JSON.stringify(s.audit);
    const v1SlotsBefore = JSON.stringify(s.slots.filter((x) => x.planVersionId === v1));
    // Remove the first slot → every later display number shifts by one
    const drafts = draftsFromActive(s).filter((d) => d.hole !== slotNo(s, 1).hole);
    const r = createPlanVersion(s, drafts, 'OR v2', 'TPS re-export');
    s = ok(r);
    const carried = activeSlots(s).find((x) => x.hole === target.hole)!;
    expect(carried.displayNumber).toBe(4);
    expect(carried.assignedPhysicalId).toBe(pid);
    expect(JSON.stringify(s.slots.filter((x) => x.planVersionId === v1))).toBe(v1SlotsBefore);
    expect(JSON.stringify(s.audit.slice(0, -1))).toBe(auditBefore);
    expect(diffVersions(s, v1, s.activeVersionId).filter((d) => d.change === 'REMOVED')).toHaveLength(1);
    expect(diffVersions(s, v1, s.activeVersionId).some((d) => d.change === 'RENUMBERED')).toBe(true);
  });
  it('new plan version is DRAFT: implant blocked until reviewed', () => {
    let s = buildDemoCase();
    s = ok(createPlanVersion(s, draftsFromActive(s), 'OR v2', 'test'));
    const a = slotBy(s, (n) => n === 1);
    s = ok(assignNeedle(s, a.id, '1'));
    const r = markImplanted(s, a.id, '1', V);
    expect(!r.ok && r.error.code).toBe('PLAN_NOT_REVIEWED');
  });
  it('implanted needles carry forward as implanted; removed implanted hole is flagged', () => {
    let s = buildDemoCase();
    const a = slotNo(s, 1);
    const id = byCount[a.seedCount];
    s = ok(assignNeedle(s, a.id, id));
    s = ok(markImplanted(s, a.id, id, V));
    const r = createPlanVersion(s, draftsFromActive(s).filter((d) => d.hole !== a.hole), 'OR v2', 'test');
    expect(r.ok && r.recon!.some((x) => x.kind === 'IMPLANTED_ORPHAN')).toBe(true);
    s = ok(r);
    expect(s.needles[id].status).toBe('IMPLANTED');
  });
  it('import validation blocks duplicate holes, invalid seed counts, bad labels, absent geometry', () => {
    const errs = validateSlotDrafts([
      { hole: 'C2.5', seedCount: 2, retractionMm: 0 },
      { hole: 'C2.5', seedCount: 1, retractionMm: 0 },
      { hole: 'c3.0', seedCount: 0, retractionMm: 0 },
      { hole: 'H1.0', seedCount: 1, retractionMm: 0 },
      { hole: 'D3.0', seedCount: 1 },
    ]);
    expect(errs.some((e) => e.includes('duplicate'))).toBe(true);
    expect(errs.some((e) => e.includes('invalid seed count'))).toBe(true);
    expect(errs.some((e) => e.includes('not on template'))).toBe(true);
    expect(errs.some((e) => e.includes('geometry'))).toBe(true);
    // case-sensitive: C2.5 and c2.5 are distinct, both valid
    expect(validateSlotDrafts([{ hole: 'C2.5', seedCount: 1, retractionMm: 0 }, { hole: 'c2.5', seedCount: 1, retractionMm: 0 }])).toEqual([]);
  });
});

describe('undo / lock / totals', () => {
  it('undo restores state and appends an UNDO audit event (history is never deleted)', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 2);
    s = ok(assignNeedle(s, a.id, '13'));
    const n = s.audit.length;
    s = ok(undo(s));
    expect(s.needles['13'].status).toBe('AVAILABLE');
    expect(s.audit.length).toBe(n + 1);
    expect(s.audit.at(-1)!.action).toBe('UNDO');
    expect(s.audit.some((e) => e.action === 'ASSIGN')).toBe(true);
  });
  it('locked plan refuses edits', () => {
    let s = buildDemoCase();
    s = ok(lockPlan(s, V));
    expect(assignNeedle(s, slotBy(s, (n) => n === 1).id, '1').ok).toBe(false);
  });
  it('totals reconcile through a mixed workflow', () => {
    let s = buildDemoCase();
    const a = slotBy(s, (n) => n === 2);
    const b = slotBy(s, (n) => n === 3);
    s = ok(assignNeedle(s, a.id, '13'));
    s = ok(assignNeedle(s, b.id, '3'));
    s = ok(markImplanted(s, b.id, '3', V));
    s = ok(setNeedleStatus(s, '7', 'QUARANTINED', 'packaging damaged'));
    const t = totals(s);
    expect(t.reconciles).toBe(true);
    expect(t.seeds.IMPLANTED).toBe(3);
    expect(t.seeds.RESERVED).toBe(2);
    expect(t.seeds.QUARANTINED).toBe(1);
    expect(t.seeds.AVAILABLE).toBe(40);
    expect(t.totalSources).toBe(51);
  });
});

describe('adaptive OR changes (user request 2026-11-29)', () => {
  const A = { allowSeedChange: true };
  it('replace with a different seed count is allowed when explicitly adaptive; slot count follows needle and is flagged', () => {
    let s = demo();
    const slot4 = activeSlots(s).find((x) => x.displayNumber === 4)!; // 2 seeds, #4
    expect(replaceNeedle(s, slot4.id, '22').ok).toBe(false); // strict default still refuses
    s = ok(replaceNeedle(s, slot4.id, '22', 'RETURN_TO_AVAILABLE', undefined, A));
    const after = activeSlots(s).find((x) => x.id === slot4.id)!;
    expect(after.assignedPhysicalId).toBe('22');
    expect(after.seedCount).toBe(1);
    expect(after.plannedSeedCount).toBe(2);
    expect(after.displayNumber).toBe(4);
    expect(s.needles['4'].status).toBe('AVAILABLE');
    expect(totals(s).reconciles).toBe(true);
  });
  it('drag-swap of different seed counts exchanges needles; each slot shows its new needle count', () => {
    let s = demo();
    const sl = (n: number) => activeSlots(s).find((x) => x.displayNumber === n)!;
    const [a, b] = [sl(3), sl(1)]; // 3 seeds #3, 1 seed #1
    s = ok(swapAllocations(s, a.id, b.id, undefined, A));
    expect(sl(3).assignedPhysicalId).toBe('1');
    expect(sl(3).seedCount).toBe(1);
    expect(sl(3).plannedSeedCount).toBe(3);
    expect(sl(1).assignedPhysicalId).toBe('3');
    expect(sl(1).seedCount).toBe(3);
    // swapping back clears the flags
    s = ok(swapAllocations(s, sl(3).id, sl(1).id, undefined, A));
    expect(sl(3).plannedSeedCount).toBeUndefined();
    expect(s.audit.filter((e) => e.action === 'SWAP')).toHaveLength(2);
  });
  it('implanted needles stay locked for adaptive swap/replace', () => {
    let s = demo();
    const sl = (n: number) => activeSlots(s).find((x) => x.displayNumber === n)!;
    s = ok(markImplanted(s, sl(1).id, '1', V));
    expect(swapAllocations(s, sl(1).id, sl(2).id, undefined, A).ok).toBe(false);
    expect(replaceNeedle(s, sl(1).id, '22', 'RETURN_TO_AVAILABLE', undefined, A).ok).toBe(false);
  });
  it('dragging onto an empty slot moves the needle', () => {
    let s = demo();
    const sl = (n: number) => activeSlots(s).find((x) => x.displayNumber === n)!;
    s = ok(removeAllocation(s, sl(2).id));
    s = ok(swapAllocations(s, sl(4).id, sl(2).id, undefined, A));
    expect(sl(2).assignedPhysicalId).toBe('4');
    expect(sl(2).seedCount).toBe(2);
    expect(sl(4).assignedPhysicalId).toBeUndefined();
    expect(s.audit.at(-1)!.action).toBe('MOVE');
  });
  it('adds a needle at a new position; all positions renumber upper-left → lower-right, needle #s unchanged', () => {
    let s = demo();
    s = ok(addSlotWithNeedle(s, 'D2.0', '26'));
    const at = (h: string) => activeSlots(s).find((x) => x.hole === h)!;
    expect(at('D2.0').displayNumber).toBe(9); // row 2.0: b(7) c(8) D(9) d(10) e(11)
    expect(at('d2.0').displayNumber).toBe(10);
    expect(at('d2.0').assignedPhysicalId).toBe('9'); // physical number unchanged
    expect(at('F1.0').displayNumber).toBe(22);
    expect(at('D2.0').seedCount).toBe(2);
    expect(at('D2.0').assignedPhysicalId).toBe('26');
    expect(at('D2.0').addedInOr).toBe(true);
    expect(new Set(activeSlots(s).map((x) => x.displayNumber)).size).toBe(22);
    const ev = s.audit.at(-1)!;
    expect(ev.action).toBe('ADD_POSITION');
    expect((ev.after as { renumbered: Record<string, string> }).renumbered['d2.0']).toBe('9→10');
    expect(addSlotWithNeedle(s, 'D2.0', '25').ok).toBe(false); // occupied
    expect(addSlotWithNeedle(s, 'c3.0', '25').ok).toBe(false); // existing slot
    expect(addSlotWithNeedle(s, 'H9.0', '25').ok).toBe(false); // off template
    expect(addSlotWithNeedle(s, 'D3.5', '1').ok).toBe(false); // #1 already allocated
    expect(totals(s).reconciles).toBe(true);
    s = ok(undo(s));
    expect(activeSlots(s).some((x) => x.hole === 'D2.0')).toBe(false);
    expect(at('d2.0').displayNumber).toBe(9);
  });
  it('removing a position deletes it, returns its needle, and renumbers the rest', () => {
    let s = demo();
    const at = (h: string) => activeSlots(s).find((x) => x.hole === h);
    s = ok(removePosition(s, at('c2.5')!.id)); // was #4
    expect(at('c2.5')).toBeUndefined();
    expect(s.needles['4'].status).toBe('AVAILABLE');
    expect(activeSlots(s)).toHaveLength(20);
    expect(at('d2.5')!.displayNumber).toBe(4);
    expect(at('d2.5')!.assignedPhysicalId).toBe('5');
    expect(at('F1.0')!.displayNumber).toBe(20);
    expect(totals(s).reconciles).toBe(true);
    s = ok(markImplanted(s, at('c3.0')!.id, '1', V));
    expect(removePosition(s, at('c3.0')!.id).ok).toBe(false); // implanted position is locked
  });
  it('moving a position to an empty hole renumbers by the new position (user 2026-12-18)', () => {
    let s = demo();
    const src = slotNo(s, 1); // c3.0
    s = ok(movePosition(s, src.id, 'f1.0'));
    const moved = activeSlots(s).find((x) => x.id === src.id)!;
    expect([moved.hole, moved.displayNumber, moved.assignedPhysicalId, moved.originHole]).toEqual(['f1.0', 21, '1', undefined]);
    expect(slotNo(s, 1).hole).toBe('d3.0');
    expect(s.audit.at(-1)!.after).toMatchObject({ slot: 21, renumbered: { 'f1.0': '1→21', 'd3.0': '2→1' } });
    expect(activeSlots(s)).toHaveLength(21);
    expect(movePosition(s, src.id, 'd3.0').ok).toBe(false); // occupied
    expect(s.audit.at(-1)!.action).toBe('MOVE_POSITION');
    expect(totals(s).reconciles).toBe(true);
  });
});

describe('redo', () => {
  it('redo re-applies an undone edit, logs REDO, and a new edit clears redo', () => {
    let s = demo();
    const sl = (h: string) => activeSlots(s).find((x) => x.hole === h);
    s = ok(removePosition(s, sl('c2.5')!.id));
    s = ok(undo(s));
    expect(sl('c2.5')).toBeDefined();
    expect(s.needles['4'].status).toBe('RESERVED');
    s = ok(redo(s));
    expect(sl('c2.5')).toBeUndefined();
    expect(s.needles['4'].status).toBe('AVAILABLE');
    expect(s.audit.map((e) => e.action).slice(-3)).toEqual(['REMOVE_POSITION', 'UNDO', 'REDO']);
    s = ok(undo(s)); // undo again after redo works
    expect(sl('c2.5')).toBeDefined();
    s = ok(replaceNeedle(s, sl('c2.5')!.id, '25')); // new edit
    expect(redo(s).ok).toBe(false);
  });
  it('implant clears redo', () => {
    let s = demo();
    const sl = (n: number) => activeSlots(s).find((x) => x.displayNumber === n)!;
    s = ok(replaceNeedle(s, sl(4).id, '25'));
    s = ok(undo(s));
    s = ok(markImplanted(s, sl(1).id, '1', V));
    expect(redo(s).ok).toBe(false);
  });
});

describe('one-tap implant', () => {
  it('records immediately, locks the needle, is logged and undoable', () => {
    let s = demo();
    const sl = (n: number) => activeSlots(s).find((x) => x.displayNumber === n)!;
    s = ok(markImplantedQuick(s, sl(3).id));
    expect(s.needles['3'].status).toBe('IMPLANTED');
    expect(sl(3).implanted).toBe(true);
    expect(s.audit.at(-1)!.action).toBe('IMPLANT');
    expect(removePosition(s, sl(3).id).ok).toBe(false);
    expect(swapAllocations(s, sl(3).id, sl(1).id, undefined, { allowSeedChange: true }).ok).toBe(false);
    expect(markImplantedQuick(s, sl(3).id).ok).toBe(false);
    s = ok(undo(s));
    expect(s.needles['3'].status).toBe('RESERVED');
    expect(s.audit.at(-1)!.action).toBe('UNDO');
    expect(totals(s).reconciles).toBe(true);
  });
});

describe('OR phases (planning → final plan → implant call-out)', () => {
  it('planning summary: positions and remaining needle numbers per seed count', () => {
    const s = demo();
    const sum = planSummary(s);
    expect(sum.positions).toBe(21);
    expect(sum.seeds).toBe(37);
    expect(sum.bySeed.find((b) => b.seedCount === 1)).toEqual({ seedCount: 1, positions: 9, available: ['22', '23', '24'] });
    expect(sum.bySeed.find((b) => b.seedCount === 2)).toEqual({ seedCount: 2, positions: 8, available: ['25', '26', '27'] });
    expect(sum.bySeed.find((b) => b.seedCount === 3)).toEqual({ seedCount: 3, positions: 4, available: [] });
  });
  it('final plan locks edits, records the plan, implant still works; returning to planning re-enables edits', () => {
    let s = demo();
    s = ok(setPhase(s, 'IMPLANT'));
    const ev = s.audit.at(-1)!;
    expect(ev.action).toBe('FINAL_PLAN_CONFIRMED');
    expect((ev.after as { finalPlan: unknown[] }).finalPlan).toHaveLength(21);
    const q = implantQueue(s);
    expect(q.map((x) => x.displayNumber)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
    const r = removePosition(s, q[0].id);
    expect(!r.ok && r.error.code).toBe('IMPLANT_PHASE');
    s = ok(markImplantedQuick(s, q[0].id));
    expect(s.needles['1'].status).toBe('IMPLANTED');
    s = ok(setPhase(s, 'PLANNING'));
    expect(removePosition(s, q[1].id).ok).toBe(true);
  });
  it('cannot finalise with an empty position', () => {
    let s = demo();
    s = ok(removeAllocation(s, activeSlots(s)[0].id));
    expect(!setPhase(s, 'IMPLANT').ok).toBe(true);
  });
});

describe('extra needle during/after implant', () => {
  it('adds a position in the implant phase and renumbers like planning (VariSeed); needle #s and implant records unchanged', () => {
    let s = demo();
    s = ok(setPhase(s, 'IMPLANT'));
    for (const x of implantQueue(s)) s = ok(markImplantedQuick(s, x.id));
    s = ok(addSlotWithNeedle(s, 'D2.0', '25'));
    const added = activeSlots(s).find((x) => x.hole === 'D2.0')!;
    expect(added.displayNumber).toBe(9); // row 2.0: b, c, D, d …
    const d20 = activeSlots(s).find((x) => x.hole === 'd2.0')!;
    expect([d20.displayNumber, d20.assignedPhysicalId, d20.implanted]).toEqual([10, '9', true]);
    expect(s.audit.at(-1)!.action).toBe('ADD_POSITION_DURING_IMPLANT');
    expect(implantQueue(s).find((x) => !x.implanted)!.id).toBe(added.id);
    s = ok(markImplantedQuick(s, added.id));
    expect(s.needles['25'].status).toBe('IMPLANTED');
    expect(totals(s).reconciles).toBe(true);
    // other edits still blocked in implant phase
    expect(addSlotWithNeedle(s, 'D3.5', '26', { fromSlotId: added.id }).ok).toBe(false);
  });
});

describe('extra needle at an implanted position', () => {
  it('allows a second needle at a hole only when the existing one is implanted', () => {
    let s = demo();
    const c30 = () => activeSlots(s).filter((x) => x.hole === 'c3.0');
    expect(addSlotWithNeedle(s, 'c3.0', '22').ok).toBe(false); // #1 not implanted yet
    s = ok(setPhase(s, 'IMPLANT'));
    s = ok(markImplantedQuick(s, c30()[0].id));
    s = ok(addSlotWithNeedle(s, 'c3.0', '22'));
    expect(c30()).toHaveLength(2);
    const extra = c30().find((x) => !x.implanted)!;
    expect(extra.assignedPhysicalId).toBe('22');
    expect(extra.displayNumber).toBe(2); // same hole: right after the implanted #1, the rest shift by one
    expect(c30().find((x) => x.implanted)!.displayNumber).toBe(1);
    expect(s.audit.at(-1)!.action).toBe('ADD_AT_IMPLANTED_POSITION');
    expect(addSlotWithNeedle(s, 'c3.0', '23').ok).toBe(false); // extra not yet implanted
    s = ok(markImplantedQuick(s, extra.id));
    expect(totals(s).reconciles).toBe(true);
  });
});

describe('anchoring needles (chosen in planning, anchored first in implant)', () => {
  it('suggestion is only a hint: b1.5 / e1.5; nothing is anchored unless the operator ticks it', () => {
    let s = demo();
    expect(suggestAnchors(s)).toEqual([{ side: 'L', hole: 'b1.5' }, { side: 'R', hole: 'e1.5' }]);
    s = ok(setPhase(s, 'IMPLANT'));
    expect(s.anchors).toEqual([]);
  });
  it('planning: tick a needle as anchor; Rt/Lt from the column (left of D = Rt), one per side, undoable', () => {
    expect([anchorSideFor('b1.5'), anchorSideFor('c2.0'), anchorSideFor('D2.0'), anchorSideFor('d1.0'), anchorSideFor('G3.0')]).toEqual(['L', 'L', undefined, 'R', 'R']);
    let s = demo();
    s = ok(toggleAnchor(s, 'b1.5'));
    s = ok(toggleAnchor(s, 'e1.5'));
    expect(s.anchors).toEqual([{ side: 'L', hole: 'b1.5', status: 'PLANNED' }, { side: 'R', hole: 'e1.5', status: 'PLANNED' }]);
    s = ok(toggleAnchor(s, 'b2.0')); // second Rt replaces the first
    expect(s.anchors!.find((a) => a.side === 'L')!.hole).toBe('b2.0');
    s = ok(undo(s));
    s = ok(toggleAnchor(s, 'b1.5')); // untick
    expect(s.anchors!.map((a) => a.side)).toEqual(['R']);
    expect(toggleAnchor(s, 'A5.5').ok).toBe(false);
    expect(toggleAnchor(ok(setPhase(s, 'IMPLANT')), 'b2.0').ok).toBe(false);
  });
  it('anchor follows a moved needle and is dropped with a removed position', () => {
    let s = ok(toggleAnchor(demo(), 'b1.5'));
    s = ok(movePosition(s, slotNo(s, 11).id, 'A1.5'));
    expect(anchorAt(s, 'A1.5')!.side).toBe('L');
    s = ok(removePosition(s, activeSlots(s).find((x) => x.hole === 'A1.5')!.id));
    expect(s.anchors).toEqual([]);
  });
  it('anchor moved across the midline takes the new side; onto D or an occupied side it is cleared; undo restores it', () => {
    const rt = ok(toggleAnchor(demo(), 'b1.5'));
    let s = ok(movePosition(rt, slotNo(rt, 11).id, 'f2.0'));
    expect(s.anchors).toEqual([{ side: 'R', hole: 'f2.0', status: 'PLANNED' }]);
    expect(ok(undo(s)).anchors).toEqual(rt.anchors);
    s = ok(movePosition(rt, slotNo(rt, 11).id, 'D1.0'));
    expect(s.anchors).toEqual([]);
    expect(s.audit.at(-1)!.after).toMatchObject({ anchorChange: { from: { side: 'L', hole: 'b1.5' }, to: null } });
    const both = ok(toggleAnchor(rt, 'e1.5'));
    s = ok(movePosition(both, slotNo(both, 11).id, 'f2.0'));
    expect(s.anchors).toEqual([{ side: 'R', hole: 'e1.5', status: 'PLANNED' }]);
    expect(ok(undo(s)).anchors).toEqual(both.anchors);
  });
  it('an older saved case with a wrong Rt/Lt anchor cannot go to implant until it is unticked and set again', () => {
    for (const hole of ['e1.5', 'D1.0']) {
      let s = demo();
      if (hole === 'D1.0') s = ok(movePosition(s, slotNo(s, 11).id, hole));
      s = { ...s, anchors: [{ side: 'L', hole, status: 'PLANNED' }] };
      const r = setPhase(s, 'IMPLANT');
      expect(r.ok ? '' : r.error.message).toContain(`⚓Rt ${hole}`);
      s = ok(toggleAnchor(s, hole));
      expect(s.anchors).toEqual([]);
      expect(setPhase(s, 'IMPLANT').ok).toBe(true);
    }
    // already inserted: kept, only the label is corrected
    const ins = ok(setPhase({ ...demo(), anchors: [{ side: 'L', hole: 'e1.5', status: 'INSERTED' }] }, 'IMPLANT'));
    expect(ins.anchors).toEqual([{ side: 'R', hole: 'e1.5', status: 'INSERTED' }]);
  });
  it('a top-up needle on an implanted anchor hole can be moved again; the anchor stays, and cannot move before it is implanted', () => {
    let s = ok(setPhase(ok(toggleAnchor(demo(), 'b1.5')), 'IMPLANT'));
    s = ok(insertAnchor(s, 'L'));
    const planning = ok(setPhase(s, 'PLANNING'));
    expect(movePosition(planning, slotNo(planning, 11).id, 'A1.5').ok).toBe(false);
    s = ok(markImplantedQuick(s, slotNo(s, 11).id));
    s = ok(addSlotWithNeedle(s, 'A1.0', '22'));
    const top = () => activeSlots(s).find((x) => x.assignedPhysicalId === '22')!;
    s = ok(movePosition(s, top().id, 'b1.5'));
    const back = ok(setPhase(s, 'PLANNING'));
    for (const from of [s, back]) {
      const m = ok(movePosition(from, top().id, 'A1.0'));
      expect(m.anchors).toEqual([{ side: 'L', hole: 'b1.5', status: 'INSERTED' }]);
      expect(activeSlots(m).find((x) => x.assignedPhysicalId === '22')!.hole).toBe('A1.0');
    }
  });
  it('implant: Rt then Lt "Anchored", then display order from 1; at the anchor hole a normal Implanted', () => {
    let s = ok(toggleAnchor(ok(toggleAnchor(demo(), 'e1.5')), 'b1.5'));
    s = ok(setPhase(s, 'IMPLANT'));
    expect(pendingAnchors(s).map((a) => anchorSideLabel(a.side))).toEqual(['Rt', 'Lt']);
    expect(insertAnchor(s, 'R').ok).toBe(true); // order is guided by the UI; each side is recorded on its own
    s = ok(insertAnchor(s, 'L'));
    expect(pendingAnchors(s).map((a) => a.side)).toEqual(['R']);
    s = ok(insertAnchor(s, 'R'));
    expect(pendingAnchors(s)).toEqual([]);
    expect(insertAnchor(s, 'R').ok).toBe(false);
    for (const x of implantQueue(s)) s = ok(markImplantedQuick(s, x.id));
    expect(s.needles['11'].status).toBe('IMPLANTED');
    expect(anchorAt(s, 'b1.5')!.status).toBe('INSERTED');
    expect(totals(s).reconciles).toBe(true);
  });
  it('anchors survive return to planning when their holes remain', () => {
    let s = ok(setPhase(ok(toggleAnchor(demo(), 'b1.5')), 'IMPLANT'));
    s = ok(insertAnchor(s, 'L'));
    s = ok(setPhase(ok(setPhase(s, 'PLANNING')), 'IMPLANT'));
    expect(s.anchors!.map((a) => a.status)).toEqual(['INSERTED']);
  });
});

describe('new case registration', () => {
  it('numbers positions upper-left → lower-right, needle # = display #, extras follow', async () => {
    const { buildCase, validateNewCase } = await import('./demo');
    const input = { caseCode: 'OR-2026-12', holes: [{ hole: 'd1.0', seedCount: 3 }, { hole: 'c2.0', seedCount: 1 }, { hole: 'C1.0', seedCount: 2 }], extras: [{ seedCount: 1, qty: 2 }, { seedCount: 2, qty: 1 }] };
    expect(validateNewCase(input)).toEqual([]);
    const s = buildCase(input);
    expect(activeSlots(s).sort((a, b) => a.displayNumber - b.displayNumber).map((x) => [x.displayNumber, x.hole, x.assignedPhysicalId])).toEqual([[1, 'c2.0', '1'], [2, 'C1.0', '2'], [3, 'd1.0', '3']]);
    expect(Object.values(s.needles).filter((n) => n.origin === 'EXTRA').map((n) => [n.id, n.seedCount])).toEqual([['4', 1], ['5', 1], ['6', 2]]);
    expect(totals(s).totalImplantSeeds).toBe(6 + 4);
    expect(totals(s).reconciles).toBe(true);
    expect(s.audit[0].action).toBe('CASE_CREATED');
  });
  it('rejects patient-like case codes, duplicates and empty plans', async () => {
    const { validateNewCase } = await import('./demo');
    expect(validateNewCase({ caseCode: '홍길동', holes: [{ hole: 'c1.0', seedCount: 1 }] }).length).toBeGreaterThan(0);
    expect(validateNewCase({ caseCode: 'A1', holes: [] }).length).toBeGreaterThan(0);
    expect(validateNewCase({ caseCode: 'A1', holes: [{ hole: 'c1.0', seedCount: 1 }, { hole: 'c1.0', seedCount: 2 }] }).length).toBeGreaterThan(0);
    expect(validateNewCase({ caseCode: 'A1', holes: [{ hole: 'Z9.0', seedCount: 1 }] }).length).toBeGreaterThan(0);
  });
});

describe('source defaults and strength', () => {
  it('new cases default to I125 (2301), 0.497 U; strength limited to 0.49–0.50 U', async () => {
    const { buildCase, validateNewCase } = await import('./demo');
    const s = buildCase({ caseCode: 'S1', holes: [{ hole: 'c1.0', seedCount: 2 }] });
    expect([s.sourceModel, s.sourceStrengthU, s.needles['1'].sourceStrengthU]).toEqual(['I125 (2301)', 0.497, 0.497]);
    const base = { caseCode: 'S1', holes: [{ hole: 'c1.0', seedCount: 1 }] };
    expect(validateNewCase({ ...base, sourceStrengthU: 0.497 })).toEqual([]);
    expect(validateNewCase({ ...base, sourceStrengthU: Number.NaN }).join()).toMatch(/Strength/);
    expect(validateNewCase({ ...base, sourceStrengthU: 0 }).join()).toMatch(/Strength/);
    expect(validateNewCase({ ...base, sourceStrengthU: 0.49 })).toEqual([]);
    expect(validateNewCase({ ...base, sourceStrengthU: 0.5 })).toEqual([]);
    expect(validateNewCase({ ...base, sourceStrengthU: 0.489 }).join()).toMatch(/0.49 and 0.5/);
    expect(validateNewCase({ ...base, sourceStrengthU: 0.52 }).join()).toMatch(/Strength/);
    expect(validateNewCase({ ...base, sourceModel: ' ' }).join()).toMatch(/Source model/);
  });
});

describe('seed top-up after the adaptive plan', () => {
  it('add a needle at a free hole (renumbered by position), then move it onto an implanted hole — number kept, ordered by first position', () => {
    let s = ok(setPhase(demo(), 'IMPLANT'));
    for (const x of implantQueue(s)) s = ok(markImplantedQuick(s, x.id));
    s = ok(addSlotWithNeedle(s, 'c3.5', '22'));
    const added = activeSlots(s).find((x) => x.assignedPhysicalId === '22')!;
    expect(added.displayNumber).toBe(1); // c3.5 is above every planned row
    s = ok(movePosition(s, added.id, 'c3.0')); // c3.0 = implanted needle #1 (now display 2)
    const moved = () => activeSlots(s).find((x) => x.id === added.id)!;
    expect([moved().hole, moved().displayNumber, moved().originHole]).toEqual(['c3.0', 1, 'c3.5']);
    expect(s.audit.at(-1)!.action).toBe('MOVE_TO_IMPLANTED_POSITION');
    s = ok(markImplantedQuick(s, added.id));
    expect(activeSlots(s).filter((x) => x.hole === 'c3.0').every((x) => x.implanted)).toBe(true);
    s = ok(addSlotWithNeedle(s, 'd3.5', '23')); // a later addition renumbers; the moved needle stays ordered by c3.5
    expect(moved().displayNumber).toBe(1);
    expect(activeSlots(s).find((x) => x.hole === 'd3.5')!.displayNumber).toBe(2);
    expect(totals(s).reconciles).toBe(true);
  });
  it('an added needle moved to another empty hole in the implant phase is renumbered by its new hole', () => {
    let s = ok(setPhase(demo(), 'IMPLANT'));
    s = ok(addSlotWithNeedle(s, 'c3.5', '22'));
    const added = () => activeSlots(s).find((x) => x.assignedPhysicalId === '22')!;
    expect(added().displayNumber).toBe(1);
    s = ok(movePosition(s, added().id, 'f1.0'));
    expect([added().hole, added().displayNumber, added().originHole]).toEqual(['f1.0', 22, undefined]);
    expect(slotNo(s, 1).hole).toBe('c3.0');
    expect(totals(s).reconciles).toBe(true);
  });
  it('in the implant phase planned positions cannot move; added needles cannot go onto a hole with a pending needle', () => {
    let s = ok(setPhase(demo(), 'IMPLANT'));
    expect(movePosition(s, slotNo(s, 2).id, 'c3.5').ok).toBe(false);
    s = ok(addSlotWithNeedle(s, 'c3.5', '22'));
    const added = activeSlots(s).find((x) => x.assignedPhysicalId === '22')!;
    expect(movePosition(s, added.id, 'd3.0').ok).toBe(false); // #2 not implanted yet
  });
});

describe('tray-order rearrangement (user 2026-12-03)', () => {
  it('is empty for an untouched pre-plan (needle # = display #)', async () => {
    const { proposeTrayOrder } = await import('./actions');
    expect(proposeTrayOrder(demo({ preallocate: true }))).toEqual([]);
  });
  it('after a swap and a replace with an extra, proposes only the needle outside the lowest numbers; apply + undo', async () => {
    const { proposeTrayOrder, applyNeedleOrder } = await import('./actions');
    let s = demo({ preallocate: true });
    // 2-seed slots 4 and 5 swapped → #5 at slot 4, #4 at slot 5
    s = ok(swapAllocations(s, slotNo(s, 4).id, slotNo(s, 5).id));
    // slot 6 (2 seeds) gets extra #25 → #6 back in stock
    s = ok(replaceNeedle(s, slotNo(s, 6).id, '25'));
    const p = proposeTrayOrder(s);
    expect(p.map((x) => `${x.dn}:${x.from}>${x.to}`)).toEqual(['6:25>6']); // the swap of #4/#5 stays (both tray 1)
    const r = ok(applyNeedleOrder(s, p));
    expect([4, 5, 6].map((n) => slotNo(r, n).assignedPhysicalId)).toEqual(['5', '4', '6']);
    expect(r.needles['25'].status).toBe('AVAILABLE');
    expect(r.needles['6'].status).toBe('RESERVED');
    expect(proposeTrayOrder(r)).toEqual([]);
    expect(r.audit.at(-1)!.action).toBe('REORDER_NEEDLES');
    const u = ok(undo(r));
    expect(slotNo(u, 6).assignedPhysicalId).toBe('25');
    expect(u.needles['6'].status).toBe('AVAILABLE');
  });
  it('leaves implanted slots alone', async () => {
    const { proposeTrayOrder } = await import('./actions');
    let s = demo({ preallocate: true });
    s = ok(swapAllocations(s, slotNo(s, 4).id, slotNo(s, 5).id));
    s = ok(setPhase(s, 'IMPLANT'));
    s = ok(markImplantedQuick(s, slotNo(s, 4).id));
    s = ok(setPhase(s, 'PLANNING'));
    expect(proposeTrayOrder(s).some((x) => x.dn === 4)).toBe(false);
  });
});

describe('tray-order: only tray-lowering changes', () => {
  it('does not swap within the same tray', async () => {
    const { proposeTrayOrder } = await import('./actions');
    let s = demo({ preallocate: true });
    // 1-seed slot 1 (#1) replaced by extra #22 (tray 2); position 2 removed (frees #2)
    s = ok(replaceNeedle(s, slotNo(s, 1).id, '22'));
    s = ok(removePosition(s, slotNo(s, 2).id)); // frees #2 (1 seed, tray 1)
    const p = proposeTrayOrder(s).filter((x) => x.seeds === 1);
    expect(p.every((x) => (Number(x.from) - 1) / 15 >= 1 && Number(x.to) <= 15)).toBe(true);
    // #22 (tray 2) → #1, and #19 (tray 2, called before #21) → freed #2; tray-1 needles and #21 (last) stay
    expect(p.map((x) => `${x.from}>${x.to}`).sort()).toEqual(['19>2', '22>1']);
  });
  it('exchanges a later-tray needle called before an earlier-tray one (AMC-0074: 2-seed #19 at 화면 7, #14 at 화면 17)', async () => {
    const { proposeTrayOrder, applyNeedleOrder } = await import('./actions');
    let s = demo({ preallocate: true });
    // 2-seed slots: put a tray-2 2-seed needle early and leave a tray-1 one late
    const two = activeSlots(s).filter((x) => x.seedCount === 2).sort((a, b) => a.displayNumber - b.displayNumber);
    const spare2 = Object.values(s.needles).find((n) => n.status === 'AVAILABLE' && n.seedCount === 2 && Number(n.id) > 15)!;
    const early = two[1], late = two.at(-1)!;
    // late gets the tray-2 spare, early keeps its tray-1 needle → then swap so the tray-2 one is early
    s = ok(replaceNeedle(s, late.id, spare2.id));
    s = ok(swapAllocations(s, slotNo(s, early.displayNumber).id, slotNo(s, late.displayNumber).id));
    expect(slotNo(s, early.displayNumber).assignedPhysicalId).toBe(spare2.id);
    const lowId = slotNo(s, late.displayNumber).assignedPhysicalId!;
    const p = proposeTrayOrder(s).filter((x) => x.seeds === 2);
    expect(p.map((x) => `${x.dn}:${x.from}>${x.to}`)).toEqual([
      `${early.displayNumber}:${spare2.id}>${lowId}`,
      `${late.displayNumber}:${lowId}>${spare2.id}`,
    ]);
    const r = ok(applyNeedleOrder(s, proposeTrayOrder(s)));
    expect(proposeTrayOrder(r)).toEqual([]);
  });
});

describe('call-out after Undo / Redo of an implant (user 2027-01-01)', () => {
  it('goes back to the undone needle, and on to the next one after Redo', () => {
    let s = ok(setPhase(demo(), 'IMPLANT'));
    for (const n of [1, 2, 3]) s = ok(markImplantedQuick(s, slotNo(s, n).id)); // #3 by a double tap
    const u = ok(undo(s));
    expect(callOutAfterHistory(s, u)).toBe(slotNo(u, 3).id);
    const u2 = ok(undo(u));
    expect(callOutAfterHistory(u, u2)).toBe(slotNo(u2, 2).id);
    const r = ok(redo(u2));
    expect(callOutAfterHistory(u2, r)).toBe(slotNo(r, 3).id);
  });
  it('an undone implant out of order returns to that needle, not the first pending one', () => {
    let s = ok(setPhase(demo(), 'IMPLANT'));
    s = ok(markImplantedQuick(s, slotNo(s, 5).id));
    const u = ok(undo(s));
    expect(callOutAfterHistory(s, u)).toBe(slotNo(u, 5).id);
  });
  it('leaves the call-out alone when no implant record changed', () => {
    let s = ok(toggleAnchor(demo(), 'b1.5'));
    expect(callOutAfterHistory(s, ok(undo(s)))).toBeUndefined(); // planning
    s = ok(insertAnchor(ok(setPhase(s, 'IMPLANT')), 'L'));
    expect(callOutAfterHistory(s, ok(undo(s)))).toBeUndefined(); // anchor only
    const h = ok(addSlotWithNeedle(s, 'D5.0', '22'));
    expect(callOutAfterHistory(h, ok(undo(h)))).toBeUndefined(); // added position removed again
  });
});
