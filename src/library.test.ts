import { describe, expect, it } from 'vitest';
import { buildDemoCase } from './domain/demo';
import { caseKey, exportJson, parseCaseFile } from './library';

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
