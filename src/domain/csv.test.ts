import { describe, expect, it } from 'vitest';
import { activeSlots, totals } from './actions';
import { parsePlanCsv } from './csv';
import { buildCase, validateNewCase } from './demo';

// Synthetic VariSeed needle export (BOM + CRLF) — invented geometry, not a patient plan.
const SAMPLE = '\uFEFFNeedle Number,Retraction (cm),Hole Location,Number Seeds\r\n' + [
  '1,1.5,c3.0,1', '2,1.5,d3.0,1', '3,1,C2.5,2', '4,3,c2.5,1', '5,0.5,d2.5,2', '6,1,e2.5,2', '7,2,B2.0,1', '8,0.5,C2.0,2', '9,1,c2.0,1',
  '10,1,d2.0,1', '11,2,E2.0,1', '12,1,b1.5,2', '13,2,c1.5,1', '14,0,D1.5,3', '15,1.5,d1.5,1', '16,0.5,e1.5,2', '17,0.5,C1.0,2', '18,0,c1.0,3',
  '19,1,D1.0,1', '20,0,d1.0,3', '21,1.5,E1.0,1', '22,1,e1.0,1',
].join('\r\n') + '\r\n';

describe('VariSeed CSV import', () => {
  it('parses the export: 22 needles, case-sensitive holes, retraction cm → mm, CSV numbers kept', () => {
    const r = parsePlanCsv(SAMPLE);
    expect(r.errors).toEqual([]);
    expect(r.holes).toHaveLength(22);
    expect(r.holes[2]).toEqual({ hole: 'C2.5', seedCount: 2, retractionMm: 10, displayNumber: 3 });
    expect(r.holes[3].hole).toBe('c2.5');
    expect(r.holes[3].retractionMm).toBe(30);
    expect(r.warnings).toEqual([]); // numbering already upper-left → lower-right
    const s = buildCase({ caseCode: 'CSV-TEST', holes: r.holes, extras: [{ seedCount: 1, qty: 3 }], importedFrom: 'plan.csv' });
    expect(validateNewCase({ caseCode: 'CSV-TEST', holes: r.holes })).toEqual([]);
    const slots = activeSlots(s).sort((a, b) => a.displayNumber - b.displayNumber);
    expect(slots.map((x) => `${x.displayNumber}:${x.hole}:${x.assignedPhysicalId}`).slice(0, 4)).toEqual(['1:c3.0:1', '2:d3.0:2', '3:C2.5:3', '4:c2.5:4']);
    expect(slots[3].offsetsMm).toEqual([30]);
    expect(totals(s).totalImplantSeeds).toBe(r.holes.reduce((a, h) => a + h.seedCount, 0) + 3);
    expect(Object.values(s.needles).filter((n) => n.origin === 'EXTRA').map((n) => n.id)).toEqual(['23', '24', '25']);
    expect((s.audit[0].after as { importedFrom: string }).importedFrom).toBe('plan.csv');
  });
  it('keeps CSV numbering even when it differs from display order (with a warning)', () => {
    const r = parsePlanCsv('Needle Number,Retraction (cm),Hole Location,Number Seeds\n1,0,c1.0,1\n2,0,c3.0,1\n');
    expect(r.errors).toEqual([]);
    expect(r.warnings.length).toBe(1);
    const s = buildCase({ caseCode: 'X', holes: r.holes });
    expect(activeSlots(s).find((x) => x.hole === 'c1.0')!.displayNumber).toBe(1);
  });
  it('blocks duplicates, invalid holes, bad seed counts, gaps and missing columns', () => {
    const h = 'Needle Number,Retraction (cm),Hole Location,Number Seeds\n';
    expect(parsePlanCsv(h + '1,1,c1.0,1\n2,1,c1.0,2\n').errors.join(' ')).toMatch(/hole c1.0 appears 2×/);
    expect(parsePlanCsv(h + '1,1,c1.0,1\n1,1,d1.0,2\n').errors.join(' ')).toMatch(/needle #1 appears 2×/);
    expect(parsePlanCsv(h + '1,1,H1.0,1\n').errors.join(' ')).toMatch(/not on the template/);
    expect(parsePlanCsv(h + '1,1,c1.0,0\n').errors.join(' ')).toMatch(/seed count/);
    expect(parsePlanCsv(h + '1,1,c1.0,1\n3,1,d1.0,1\n').errors.join(' ')).toMatch(/missing 2/);
    expect(parsePlanCsv('Needle,Hole Location\n1,c1.0\n').errors.join(' ')).toMatch(/Missing column/);
    expect(parsePlanCsv(h + '1,1,c1.0,1\n').holes).toHaveLength(1);
  });
});
