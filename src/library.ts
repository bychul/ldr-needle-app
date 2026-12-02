// Saved cases on this device (localStorage) + JSON file export/import to move a case to another device.
// Cases may carry patient name/ID (clinical use); nothing leaves the device except files the user exports. Undo/redo history is not saved.
import type { CaseState } from './domain/types';

const LIB_KEY = 'ldr-needle-app:library:v1';

/** Each case keeps up to three saved copies:
 *  'preplan' – fixed snapshot taken when the case is first saved (VariSeed pre-plan as registered, before OR changes);
 *  'pre'     – latest state before the first needle is implanted (final plan);
 *  'post'    – latest state once implanting has started. */
export type SaveStage = 'preplan' | 'pre' | 'post';
export const STAGES: SaveStage[] = ['preplan', 'pre', 'post'];
export const stageLabel = (t: SaveStage) => ({ preplan: 'Pre-plan', pre: '시술전', post: '시술완료' })[t];
const isStage = (x: unknown): x is SaveStage => STAGES.includes(x as SaveStage);

export type SavedCase = {
  key: string; // caseKey + '|' + stage
  caseCode: string;
  stage: SaveStage;
  savedAt: string; // ISO
  state: CaseState;
};

export const caseKey = (s: CaseState) => `${s.caseCode}|${s.planVersions[0]?.id ?? ''}`;

/** 'post' as soon as any needle of the active plan is implanted, else 'pre'. */
export const stageOf = (s: CaseState): SaveStage =>
  s.phase === 'IMPLANT' && s.slots.some((x) => x.planVersionId === s.activeVersionId && x.implanted) ? 'post' : 'pre';
export const savedKey = (s: CaseState, stage: SaveStage = stageOf(s)) => `${caseKey(s)}|${stage}`;

export function isCaseState(x: unknown): x is CaseState {
  const s = x as CaseState;
  return !!s && s.schema === 1 && typeof s.caseCode === 'string' && !!s.needles && Array.isArray(s.slots) && Array.isArray(s.audit) && Array.isArray(s.planVersions) && Array.isArray(s.extras);
}

export function listSaved(): SavedCase[] {
  try {
    const raw = localStorage.getItem(LIB_KEY);
    const arr = raw ? (JSON.parse(raw) as SavedCase[]) : [];
    const seen = new Set<string>();
    return arr
      .filter((c) => c && isCaseState(c.state))
      .map((c) => (c.stage ? c : { ...c, stage: stageOf(c.state), key: savedKey(c.state) })) // entries saved before stages existed
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
      .filter((c) => !seen.has(c.key) && !!seen.add(c.key));
  } catch {
    return [];
  }
}

function write(arr: SavedCase[]): boolean {
  try {
    localStorage.setItem(LIB_KEY, JSON.stringify(arr));
    return true;
  } catch {
    return false; // storage full or unavailable
  }
}

const strip = (s: CaseState): CaseState => ({ ...s, undoStack: [], redoStack: [] });

/** Save (or overwrite) one copy of the case; by default the copy for its current stage (시술전 / 시술완료). */
export function saveCase(s: CaseState, now = new Date(), stage: SaveStage = stageOf(s)): boolean {
  const key = savedKey(s, stage);
  const arr = listSaved().filter((c) => c.key !== key);
  arr.push({ key, caseCode: s.caseCode, stage, savedAt: now.toISOString(), state: strip(s) });
  return write(arr);
}

/** Same as saveCase, but skips the write when the stored copy already matches. Returns the copies written (false: storage full). */
export function autoSave(s: CaseState): SaveStage[] | false {
  const key = savedKey(s);
  const all = listSaved();
  const wrote: SaveStage[] = [];
  // A case seen for the first time (new registration): also keep this state as its fixed Pre-plan copy.
  if (stageOf(s) === 'pre' && !all.some((c) => caseKey(c.state) === caseKey(s))) {
    if (!saveCase(s, new Date(), 'preplan')) return false;
    wrote.push('preplan');
  }
  const prev = all.find((c) => c.key === key);
  if (prev && JSON.stringify(prev.state) === JSON.stringify(strip(s))) return wrote;
  return saveCase(s) ? [...wrote, stageOf(s)] : false;
}

/** Next 시술 순번 on this device: one more than any saved case (or the last number handed out). */
const SEQ_KEY = 'ldr-needle-app:lastSeq';
export function nextSeqNo(): number {
  let last = 0;
  try { last = Number(localStorage.getItem(SEQ_KEY)) || 0; } catch { /* ignore */ }
  return Math.max(last, ...listSaved().map((c) => c.state.seqNo ?? 0)) + 1;
}
export function noteSeqNo(n?: number) {
  if (!n) return;
  try { if (n > (Number(localStorage.getItem(SEQ_KEY)) || 0)) localStorage.setItem(SEQ_KEY, String(n)); } catch { /* ignore */ }
}

/** "0003_OR-2026-001_2026-12-02_preplan.json" — sequence + case code, never the patient name. */
export const caseFileName = (s: CaseState, stage: SaveStage) =>
  `${s.seqNo ? `${String(s.seqNo).padStart(4, '0')}_` : ''}${s.caseCode}_${caseDate(s) || 'nodate'}_${stage}.json`;

export const isInLibrary = (s: CaseState) => listSaved().some((c) => caseKey(c.state) === caseKey(s));

/** Put a changed 시술 순번 on every saved copy of the case. Returns true when any copy changed. */
export function setCaseSeq(s: CaseState, seqNo: number | undefined): boolean {
  const all = listSaved();
  let changed = false;
  const next = all.map((c) => {
    if (caseKey(c.state) !== caseKey(s) || c.state.seqNo === seqNo) return c;
    changed = true;
    return { ...c, state: { ...c.state, seqNo } };
  });
  return changed && write(next);
}

export function deleteSaved(key: string): boolean {
  return write(listSaved().filter((c) => c.key !== key));
}


/** File content for moving a case to another device. */
export function exportJson(s: CaseState, stage: SaveStage = stageOf(s)): string {
  return JSON.stringify({ app: 'ldr-needle-app', kind: 'case', stage, exportedAt: new Date().toISOString(), state: strip(s) }, null, 1);
}

/** The copy a case file was exported from (older files: derived from the state). */
export function fileStage(text: string, s: CaseState): SaveStage {
  try {
    const st = (JSON.parse(text) as { stage?: unknown }).stage;
    return isStage(st) ? st : stageOf(s);
  } catch {
    return stageOf(s);
  }
}

/** Parse a case file (from exportJson; a bare CaseState is accepted too). */
export function parseCaseFile(text: string): CaseState | string {
  try {
    const j = JSON.parse(text) as { state?: unknown };
    const s = j && typeof j === 'object' && 'state' in j ? j.state : j;
    if (!isCaseState(s)) return '케이스 파일 형식이 아닙니다.';
    return strip(s);
  } catch {
    return 'JSON 파일을 읽을 수 없습니다.';
  }
}

export function caseDate(s: CaseState): string {
  const at = s.audit[0]?.at ?? s.planVersions[0]?.createdAt;
  const d = at ? new Date(at) : undefined;
  if (!d || Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
