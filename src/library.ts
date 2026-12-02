// Saved cases on this device (localStorage) + JSON file export/import to move a case to another device.
// Cases may carry patient name/ID (clinical use); nothing leaves the device except files the user exports. Undo/redo history is not saved.
import type { CaseState } from './domain/types';

const LIB_KEY = 'ldr-needle-app:library:v1';

export type SavedCase = {
  key: string; // caseCode + first plan version id (two cases may share a code)
  caseCode: string;
  savedAt: string; // ISO
  state: CaseState;
};

export const caseKey = (s: CaseState) => `${s.caseCode}|${s.planVersions[0]?.id ?? ''}`;

export function isCaseState(x: unknown): x is CaseState {
  const s = x as CaseState;
  return !!s && s.schema === 1 && typeof s.caseCode === 'string' && !!s.needles && Array.isArray(s.slots) && Array.isArray(s.audit) && Array.isArray(s.planVersions) && Array.isArray(s.extras);
}

export function listSaved(): SavedCase[] {
  try {
    const raw = localStorage.getItem(LIB_KEY);
    const arr = raw ? (JSON.parse(raw) as SavedCase[]) : [];
    return arr.filter((c) => c && isCaseState(c.state)).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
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

/** Save (or overwrite) a case in the on-device library. */
export function saveCase(s: CaseState, now = new Date()): boolean {
  const key = caseKey(s);
  const arr = listSaved().filter((c) => c.key !== key);
  arr.push({ key, caseCode: s.caseCode, savedAt: now.toISOString(), state: strip(s) });
  return write(arr);
}

export function deleteSaved(key: string): boolean {
  return write(listSaved().filter((c) => c.key !== key));
}

export const isSaved = (s: CaseState) => listSaved().some((c) => c.key === caseKey(s));

/** File content for moving a case to another device. */
export function exportJson(s: CaseState): string {
  return JSON.stringify({ app: 'ldr-needle-app', kind: 'case', exportedAt: new Date().toISOString(), state: strip(s) }, null, 1);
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
