import { snapOf } from './replay';
import { ctx } from './ids';
import { parseHole } from './template';
import type { CaseState, PhysicalNeedle, PlanSlot, PlanVersion } from './types';

// Department defaults (user, 2026-11-30): I-125 model 2301, 0.497 U per seed. Editable per case.
export const DEFAULT_SOURCE_MODEL = 'I125 (2301)';
export const DEFAULT_STRENGTH_U = 0.497;
/** Allowed source strength range per seed (user, 2026-11-30), inclusive. */
export const STRENGTH_RANGE_U = { min: 0.49, max: 0.5 } as const;
export const DEMO_SOURCE_MODEL = DEFAULT_SOURCE_MODEL;
export const DEMO_STRENGTH_U = DEFAULT_STRENGTH_U;
export const PLANE_STEP_MM = 5;

export type ExtraOrder = { seedCount: number; qty: number };
/** Default extra order: 1-seed × 3, then 2-seed × 3 (numbered after the last pre-plan needle, in this order). */
/** Default extra order for a new case (user 2026-12-11): 1-seed ×3, then 2-seed ×2. */
export const DEFAULT_EXTRAS: ExtraOrder[] = [{ seedCount: 1, qty: 3 }, { seedCount: 2, qty: 2 }];
/** Built-in demo case keeps its original extras (tests and screenshots use needles #22–27). */
const DEMO_EXTRAS: ExtraOrder[] = [{ seedCount: 1, qty: 3 }, { seedCount: 2, qty: 3 }];

function makeNeedle(id: string, seedCount: number, origin: PhysicalNeedle['origin'], model: string, strength: number): PhysicalNeedle {
  return { id, seedCount, spacingMm: Array(Math.max(0, Math.trunc(seedCount) - 1 || 0)).fill(10), sourceModel: model, sourceStrengthU: strength, lotId: 'DEMO-LOT', sterile: true, stranded: true, origin, status: 'AVAILABLE' };
}

/**
 * Source order as placed clinically: pre-plan needles are labelled with the pre-plan sequence number
 * (needle #n has the seed count of pre-plan slot n). Extras continue the numbering in the order listed.
 */
export function buildInventory(prePlanSeedCounts: number[], extras: ExtraOrder[] = DEMO_EXTRAS, model = DEMO_SOURCE_MODEL, strength = DEMO_STRENGTH_U): Record<string, PhysicalNeedle> {
  const out: Record<string, PhysicalNeedle> = {};
  prePlanSeedCounts.forEach((seeds, i) => { out[String(i + 1)] = makeNeedle(String(i + 1), seeds, 'PLANNED', model, strength); });
  let n = prePlanSeedCounts.length;
  for (const x of extras) for (let k = 0; k < x.qty; k++) { n++; out[String(n)] = makeNeedle(String(n), x.seedCount, 'EXTRA', model, strength); }
  return out;
}

export function validateExtras(extras: ExtraOrder[]): string[] {
  const e: string[] = [];
  extras.forEach((x, i) => {
    if (!Number.isInteger(x.seedCount) || x.seedCount < 1 || x.seedCount > 6) e.push(`Extra row ${i + 1}: seed count must be 1–6`);
    if (!Number.isInteger(x.qty) || x.qty < 0 || x.qty > 30) e.push(`Extra row ${i + 1}: quantity must be 0–30`);
  });
  return e;
}

// Demo OR plan: hole layout and seed counts transcribed from the VariSeed 9.0 reference screen
// (geometry only — no patient data). 21 needles: 9×1, 8×2, 4×3 = 37 seeds. [hole, seedCount, retractionMm]
// Retraction values are synthetic (not visible on the reference screen).
export const DEMO_HOLES: [string, number, number][] = [
  ['c3.0', 1, 10], ['d3.0', 1, 10],
  ['C2.5', 3, 0], ['c2.5', 2, 5], ['d2.5', 2, 5], ['e2.5', 2, 5],
  ['b2.0', 1, 15], ['c2.0', 1, 15], ['d2.0', 1, 15], ['e2.0', 2, 5],
  ['b1.5', 1, 10], ['c1.5', 1, 10], ['d1.5', 2, 5], ['e1.5', 2, 5],
  ['b1.0', 2, 5], ['C1.0', 3, 0], ['c1.0', 3, 0], ['d1.0', 3, 0], ['E1.0', 1, 10], ['e1.0', 2, 5], ['F1.0', 1, 10],
];

/** Display numbers ordered approx. upper-left → lower-right (row 5.0 at the top). */
export function orderForDisplay<T extends { hole: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const pa = parseHole(a.hole)!;
    const pb = parseHole(b.hole)!;
    return pb.y - pa.y || pa.x - pb.x;
  });
}

export function makeSlot(versionId: string, displayNumber: number, hole: string, seedCount: number, retractionMm: number, model = DEMO_SOURCE_MODEL): PlanSlot {
  const offsetsMm = Array.from({ length: seedCount }, (_, k) => retractionMm + k * 10);
  return {
    id: ctx.uuid(),
    planVersionId: versionId,
    displayNumber,
    hole,
    seedCount,
    spacingMm: Array(seedCount - 1).fill(10),
    sourceModel: model,
    offsetsMm,
    planeIndices: offsetsMm.map((o) => Math.round(o / PLANE_STEP_MM)),
    implanted: false,
  };
}

export type DemoOptions = { extras?: ExtraOrder[]; preallocate?: boolean; qaSeeds?: number };

/** Pre-plan entry for a new case: template hole + seed count (display numbers are assigned automatically). */
export type PrePlanHole = { hole: string; seedCount: number; retractionMm?: number; displayNumber?: number }; // displayNumber: from an imported plan (else auto)
export type NewCaseInput = {
  caseCode: string;
  patientName?: string;
  patientId?: string;
  holes: PrePlanHole[];
  extras?: ExtraOrder[];
  sourceModel?: string;
  sourceStrengthU?: number;
  qaSeeds?: number;
  operator?: string;
  preallocate?: boolean;
  demo?: boolean;
  importedFrom?: string; // file name of an imported VariSeed CSV (audit only)
};

/** Case code: short code of letters, digits, '.', '_' or '-' only (patient name/ID have their own fields). */
export const CASE_CODE_RE = /^[A-Za-z0-9._-]{1,24}$/;

export function validateNewCase(input: NewCaseInput): string[] {
  const e: string[] = [];
  if (!CASE_CODE_RE.test(input.caseCode.trim())) e.push('Case code: 1–24 characters, letters/digits/.-_ only');
  if (!input.holes.length) e.push('Add at least one pre-plan position');
  const seen = new Set<string>();
  for (const h of input.holes) {
    if (!parseHole(h.hole)) e.push(`${h.hole}: not a template position`);
    if (seen.has(h.hole)) e.push(`${h.hole}: entered twice`);
    seen.add(h.hole);
    if (!Number.isInteger(h.seedCount) || h.seedCount < 1 || h.seedCount > 6) e.push(`${h.hole}: seed count must be 1–6`);
  }
  if (input.holes.every((h) => h.displayNumber !== undefined) && input.holes.length) {
    const nums = input.holes.map((h) => h.displayNumber!).sort((a, b) => a - b);
    if (nums.some((x, i) => x !== i + 1)) e.push('Imported needle numbers must run 1…N without gaps or duplicates');
  }
  if (input.sourceModel !== undefined && !input.sourceModel.trim()) e.push('Source model is required');
  if (input.sourceStrengthU !== undefined && !(Number.isFinite(input.sourceStrengthU) && input.sourceStrengthU >= STRENGTH_RANGE_U.min - 1e-9 && input.sourceStrengthU <= STRENGTH_RANGE_U.max + 1e-9)) e.push(`Strength: enter a number between ${STRENGTH_RANGE_U.min} and ${STRENGTH_RANGE_U.max} U (e.g. 0.497)`);
  e.push(...validateExtras(input.extras ?? []));
  if (input.qaSeeds !== undefined && (!Number.isInteger(input.qaSeeds) || input.qaSeeds < 0 || input.qaSeeds > 50)) e.push('QA seeds: 0–50');
  return e;
}

/**
 * New OR case from the pre-plan: positions get display numbers upper-left → lower-right, needle #n = display #n
 * (sources are ordered in pre-plan sequence), extras are numbered after them in the order entered.
 */
export function buildCase(input: NewCaseInput): CaseState {
  const extras = input.extras ?? [];
  const preallocate = input.preallocate ?? true;
  const model = input.sourceModel?.trim() || DEMO_SOURCE_MODEL;
  const strength = input.sourceStrengthU ?? DEMO_STRENGTH_U;
  const version: PlanVersion = {
    id: ctx.uuid(),
    label: 'Pre-plan',
    createdAt: ctx.now(),
    source: input.demo ? 'DEMO' : 'MANUAL',
    status: 'REVIEWED',
    reviewedBy: input.demo ? ['Demo Physicist', 'Demo Radiation Oncologist'] : [],
  };
  // Imported plan (every position numbered) keeps its numbers; otherwise number upper-left → lower-right.
  const imported = input.holes.length > 0 && input.holes.every((h) => h.displayNumber !== undefined);
  const ordered = imported ? [...input.holes].sort((a, b) => a.displayNumber! - b.displayNumber!) : orderForDisplay(input.holes);
  const slots = ordered.map((h, i) => makeSlot(version.id, imported ? h.displayNumber! : i + 1, h.hole, h.seedCount, h.retractionMm ?? 0, model));
  const needles = buildInventory(slots.map((s) => s.seedCount), extras, model, strength);
  if (preallocate) for (const s of slots) { s.assignedPhysicalId = String(s.displayNumber); needles[s.assignedPhysicalId].status = 'RESERVED'; }
  const implantSeeds = Object.values(needles).reduce((a, n) => a + n.seedCount, 0);
  const qa = input.qaSeeds ?? 5;
  const out: CaseState = {
    schema: 1,
    caseCode: input.caseCode.trim(),
    ...(input.patientName?.trim() || input.patientId?.trim() ? { patient: { name: input.patientName?.trim() ?? '', id: input.patientId?.trim() ?? '' } } : {}),
    operator: input.operator ?? (input.demo ? 'Demo Operator' : ''),
    sourceModel: model,
    sourceStrengthU: strength,
    needles,
    receivedImplantSeeds: implantSeeds,
    extras,
    qaSeeds: { count: qa, sterile: false, loose: true, note: 'Non-sterile loose QA seeds — never for implant' },
    planVersions: [version],
    activeVersionId: version.id,
    slots,
    audit: [
      {
        id: ctx.uuid(),
        at: ctx.now(),
        actor: 'system',
        action: input.demo ? 'CASE_CREATED_DEMO' : 'CASE_CREATED',
        planVersionId: version.id,
        before: null,
        after: { caseCode: input.caseCode.trim(), needles: Object.keys(needles).length, implantSeeds, qaSeeds: qa, slots: slots.length, prePlan: slots.map((x) => ({ n: x.displayNumber, hole: x.hole, seeds: x.seedCount })), importedFrom: input.importedFrom ?? null, extras, preallocated: preallocate },
        reason: input.demo ? 'Synthetic demo data — not a patient' : input.importedFrom ? `New case imported from VariSeed file ${input.importedFrom}` : 'New case registered from pre-plan',
      },
    ],
    phase: 'PLANNING',
    undoStack: [],
    redoStack: [],
  };
  out.audit[0].snap = snapOf(out); // replay starts from the registered pre-plan
  return out;
}

/** Demo case: pre-plan v1, every slot pre-allocated with needle # = pre-plan display # (unless preallocate=false). */
export function buildDemoCase(opts: DemoOptions = {}): CaseState {
  return buildCase({
    caseCode: 'DEMO-001',
    holes: DEMO_HOLES.map(([hole, seedCount, retractionMm]) => ({ hole, seedCount, retractionMm })),
    extras: opts.extras ?? DEMO_EXTRAS,
    preallocate: opts.preallocate,
    qaSeeds: opts.qaSeeds,
    demo: true,
  });
}
