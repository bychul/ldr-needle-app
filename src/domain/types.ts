import type { PlanSnap } from './replay';
// Domain types — based on Dev Spec v1.1 §4 and §6.
export type NeedleStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'IMPLANTED'
  | 'QUARANTINED'
  | 'DAMAGED'
  | 'DISCARDED';

export type PlanStatus = 'DRAFT' | 'IMPORTED' | 'REVIEWED' | 'LOCKED' | 'SUPERSEDED';

export type PhysicalNeedle = {
  id: string; // manufacturer label stored as string, e.g. "18"
  seedCount: number;
  spacingMm: number[]; // inter-seed spacing, length = seedCount - 1
  sourceModel: string;
  sourceStrengthU?: number;
  lotId?: string;
  sterile: true;
  stranded: true;
  origin: 'PLANNED' | 'EXTRA';
  status: NeedleStatus;
};

export type PlanSlot = {
  id: string; // immutable UUID within a version
  planVersionId: string;
  displayNumber: number; // VariSeed sequence number (display only)
  hole: string; // case-sensitive, e.g. 'C2.5' vs 'c2.5'
  seedCount: number;
  plannedSeedCount?: number; // original seed count when an adaptive change loaded a different-count needle
  spacingMm?: number[]; // required loading geometry (missing => hard stop)
  sourceModel?: string; // required source model (missing => hard stop)
  offsetsMm?: number[];
  planeIndices?: number[];
  assignedPhysicalId?: string;
  implanted: boolean;
  carriedFromSlotId?: string;
  originHole?: string; // where the slot was first placed; set when it is moved. Renumbering sorts by this (VariSeed)
  addedInOr?: boolean; // position added during the OR (not in the imported plan) // reconciliation link to previous version
};

export type PlanVersion = {
  id: string;
  label: string; // e.g. "OR v1"
  createdAt: string;
  source: 'PDF' | 'MANUAL' | 'DEMO';
  status: PlanStatus;
  reviewedBy?: string[];
  lockedBy?: string[];
  parentVersionId?: string;
};

export type AuditEvent = {
  id: string;
  at: string;
  actor: string;
  action: string;
  planVersionId: string;
  before: unknown;
  after: unknown;
  reason?: string;
  snap?: PlanSnap; // active plan right after this event (for step-by-step replay); absent in records made before 2026-12-03
};

export type QaSeedInventory = {
  count: number;
  sterile: false;
  loose: true;
  note: string;
};

/** Anchoring (stabilising) needle: a non-source needle inserted first at a plan hole, pulled out when that hole is reached. */
export type AnchorNeedle = { side: 'L' | 'R'; hole: string; status: 'PLANNED' | 'INSERTED' | 'REMOVED' };

export type Snapshot = Pick<CaseState, 'needles' | 'slots' | 'planVersions' | 'activeVersionId' | 'anchors'>;

export type CaseState = {
  schema: 1;
  caseCode: string; // short case code (kept separate from patient data)
  seqNo?: number; // legacy (builds of 2026-12-02 only); no longer shown or used — the case code carries the number
  patient?: { name: string; id: string }; // clinical use (user 2026-12-02): stays on the device / in exported files only
  operator: string;
  sourceModel: string;
  sourceStrengthU: number;
  needles: Record<string, PhysicalNeedle>;
  receivedImplantSeeds: number; // sterile implant seeds received (pre-plan + extras)
  extras: { seedCount: number; qty: number }[]; // extra order, numbered after the pre-plan needles
  qaSeeds: QaSeedInventory;
  planVersions: PlanVersion[];
  activeVersionId: string;
  slots: PlanSlot[]; // all versions; previous versions are never mutated
  audit: AuditEvent[];
  phase?: 'PLANNING' | 'IMPLANT'; // OR workflow: plan updates → final plan → implant call-out
  anchors?: AnchorNeedle[]; // implant phase: left/right anchoring needles (not sources, no inventory effect)
  undoStack: { eventId: string; action: string; snapshot: Snapshot }[];
  redoStack?: { eventId: string; action: string; snapshot: Snapshot }[]; // filled by Undo, cleared by any new edit
};

export type ErrorCode =
  | 'NOT_FOUND'
  | 'SLOT_NOT_ACTIVE'
  | 'SLOT_IMPLANTED'
  | 'SLOT_OCCUPIED'
  | 'SLOT_EMPTY'
  | 'NEEDLE_NOT_AVAILABLE'
  | 'NEEDLE_IMPLANTED'
  | 'NEEDLE_ALREADY_ASSIGNED'
  | 'SEED_COUNT_MISMATCH'
  | 'LOADING_MISMATCH'
  | 'MISSING_LOADING_DATA'
  | 'PLAN_LOCKED'
  | 'IMPLANT_PHASE'
  | 'PLAN_NOT_REVIEWED'
  | 'VERIFICATION_FAILED'
  | 'NOTHING_TO_UNDO'
  | 'INVALID_INPUT';

export type DomainError = { code: ErrorCode; message: string };
export type Result<T = CaseState> = { ok: true; state: T; info?: string[] } | { ok: false; error: DomainError };
