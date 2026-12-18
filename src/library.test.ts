import { beforeEach, describe, expect, it } from 'vitest';
import { buildDemoCase } from './domain/demo';
import { autoSave, caseKey, exportJson, fileStage, listSaved, parseCaseFile, saveCase, stageOf } from './library';
import { markImplantedQuick, setPhase } from './domain/actions';
import type { CaseState } from './domain/types';

describe('case file export / import', () => {
  it('round-trips a case without undo history', () => {
    const s = buildDemoCase();
    const r = parseCaseFile(exportJson(s));
    expect(typeof r).not.toBe('string');
    const c = r as typeof s;
    expect([c.caseCode, caseKey(c), c.slots.length, c.undoStack.length]).toEqual([s.caseCode, caseKey(s), s.slots.length, 0]);
  });
  it('rejects non-case files', () => {
    expect(parseCaseFile('{"a":1}')).toBe('케이스 파일 형식이 아닙니다.');
    expect(parseCaseFile('not json')).toBe('JSON 파일을 읽을 수 없습니다.');
  });
});

describe('saved copies per stage', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  });
  it('keeps 시술전 and 시술완료 as separate entries of one case', () => {
    const pre = buildDemoCase();
    saveCase(pre);
    const r = setPhase(pre, 'IMPLANT');
    if (!r.ok) throw new Error(r.error.message);
    expect(stageOf(r.state)).toBe('pre');
    saveCase(r.state); // still 시술전: overwrites
    expect(listSaved().map((c) => c.stage)).toEqual(['pre']);
    const slot = r.state.slots.find((x) => x.planVersionId === r.state.activeVersionId)!;
    const r2 = markImplantedQuick(r.state, slot.id);
    if (!r2.ok) throw new Error(r2.error.message);
    const post: CaseState = r2.state;
    expect(stageOf(post)).toBe('post');
    saveCase(post);
    const list = listSaved();
    expect(list.map((c) => c.stage).sort()).toEqual(['post', 'pre']);
    expect(list.find((c) => c.stage === 'pre')!.state.phase).toBe('IMPLANT');
  });
  it('going back to planning after implants does not overwrite 시술전 (AMC-0074)', () => {
    const s0 = buildDemoCase();
    autoSave(s0);
    const r = setPhase(s0, 'IMPLANT');
    if (!r.ok) throw new Error(r.error.message);
    autoSave(r.state);
    const slot = r.state.slots.find((x) => x.planVersionId === r.state.activeVersionId)!;
    const r2 = markImplantedQuick(r.state, slot.id);
    if (!r2.ok) throw new Error(r2.error.message);
    autoSave(r2.state);
    const r3 = setPhase(r2.state, 'PLANNING'); // e.g. to add a needle after implant
    if (!r3.ok) throw new Error(r3.error.message);
    expect(stageOf(r3.state)).toBe('post');
    autoSave(r3.state);
    const pre = listSaved().find((c) => c.stage === 'pre')!.state;
    expect(pre.slots.some((x) => x.implanted)).toBe(false);
    expect(listSaved().find((c) => c.stage === 'post')!.state.phase).toBe('PLANNING');
  });
  it('keeps a fixed Pre-plan copy from the first save of a new case', () => {
    const s = buildDemoCase();
    autoSave(s);
    expect(listSaved().map((c) => c.stage).sort()).toEqual(['pre', 'preplan']);
    const edited = { ...s, operator: 'X' };
    autoSave(edited);
    const list = listSaved();
    expect(list.find((c) => c.stage === 'preplan')!.state.operator).toBe(s.operator);
    expect(list.find((c) => c.stage === 'pre')!.state.operator).toBe('X');
    expect(fileStage(exportJson(s, 'preplan'), s)).toBe('preplan');
  });
});
