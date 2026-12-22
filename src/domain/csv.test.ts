import { describe, expect, it } from 'vitest';
import { activeSlots, totals } from './actions';
import { caseCodeFromPlanFileName, caseCodeFromStudy, normCaseCode, parsePlanCsv, parsePlanFile, parseSourceLocationTxt } from './csv';
import { buildCase, DEFAULT_EXTRAS, validateNewCase } from './demo';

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

// Synthetic VariSeed Source Location Export (invented patient and geometry; one row per seed).
const TXT = [
  'File Info', 'Type;VariSeed Source Location Export', 'Version;001', 'Application ID;VariSeed 9.0', '',
  'Patient Info', 'Last Name;TEST', 'First Name;PATIENT ONE', 'Middle Name;', 'Patient ID (Clinic);00000001', 'Patient ID (Other);', '',
  'Study Info', 'Name;20990101 US SIM(RE) (app)', 'Creation Date;2099-01-01', 'Activity Units;U', '',
  'Source Locations',
  ';;Needle;Col;Row;Retraction (cm);Implanted?;SourceType;Activity (U);X (cm);Y (cm);Z (cm)',
  ';;1;c;2.5;0.50;;I-125 (2301);0.497;3.93;2.98;0.50',
  ';;1;c;2.5;0.50;;I-125 (2301);0.497;3.93;2.98;1.50',
  ';;2;D;2.0;1.00;;I-125 (2301);0.497;4.43;3.68;1.00',
  ';;3;E;1.0;0.00;;I-125 (2301);0.497;5.43;4.68;0.00',
  ';;3;E;1.0;0.00;;I-125 (2301);0.497;5.43;4.68;1.00',
  ';;3;E;1.0;0.00;;I-125 (2301);0.497;5.43;4.68;2.00',
  'Checksum;00000000',
].join('\r\n');

describe('VariSeed Source Location Export (.txt)', () => {
  it('groups seed rows by needle and reads patient / study / source info', () => {
    const r = parsePlanFile(TXT);
    expect(r.kind).toBe('txt');
    expect(r.errors).toEqual([]);
    expect(r.holes.map((h) => [h.displayNumber, h.hole, h.seedCount, h.retractionMm])).toEqual([[1, 'c2.5', 2, 5], [2, 'D2.0', 1, 10], [3, 'E1.0', 3, 0]]);
    expect(r.meta).toEqual({ patientName: 'TEST PATIENT ONE', patientId: '00000001', studyName: '20990101 US SIM(RE) (app)', studyDate: '2099-01-01', sourceModel: 'I125 (2301)', strengthU: 0.497 });
    expect(caseCodeFromStudy(r.meta?.studyName)).toBe('20990101_US_SIMRE_app');
  });
  it('rejects a needle whose seeds sit at different holes', () => {
    const r = parsePlanFile(TXT.replace(';;1;c;2.5;0.50;;I-125 (2301);0.497;3.93;2.98;1.50', ';;1;C;2.5;0.50;;I-125 (2301);0.497;3.93;2.98;1.50'));
    expect(r.errors[0]).toMatch(/Needle 1/);
    expect(r.holes).toEqual([]);
  });
});

describe('default extra order', () => {
  it('is 1-seed ×3 then 2-seed ×2, numbered after the pre-plan needles', () => {
    expect(DEFAULT_EXTRAS).toEqual([{ seedCount: 1, qty: 3 }, { seedCount: 2, qty: 2 }]);
    const s = buildCase({ caseCode: 'EXTRA-TEST', holes: [{ hole: 'C3.0', seedCount: 2, retractionMm: 0 }, { hole: 'D3.0', seedCount: 3, retractionMm: 0 }], extras: DEFAULT_EXTRAS });
    const extra = Object.values(s.needles).filter((n) => n.origin === 'EXTRA').map((n) => [n.id, n.seedCount]);
    expect(extra).toEqual([['3', 1], ['4', 1], ['5', 1], ['6', 2], ['7', 2]]);
  });
});

describe('case code for a VariSeed file (new case → AMC-xxxx)', () => {
  it('from the "Case Code" line written by the PDF anonymizer', () => {
    const txt = TXT.replace('Application ID;VariSeed 9.0', 'Application ID;VariSeed 9.0\r\nCase Code;AMC-0075');
    expect(parseSourceLocationTxt(txt).meta?.caseCode).toBe('AMC-0075');
    expect(parseSourceLocationTxt(TXT).meta?.caseCode).toBeUndefined();
  });
  it('from the file name', () => {
    expect(caseCodeFromPlanFileName('AMC-0075.txt')).toBe('AMC-0075');
    expect(caseCodeFromPlanFileName('RO-75.txt')).toBe('AMC-0075');
    expect(caseCodeFromPlanFileName('ro_1234 export.txt')).toBe('AMC-1234');
    expect(caseCodeFromPlanFileName('20261202 plan.txt')).toBe('');
    expect(caseCodeFromPlanFileName('PRO-75.txt')).toBe('');
    expect(normCaseCode('amc 7')).toBe('AMC-0007');
  });
});
