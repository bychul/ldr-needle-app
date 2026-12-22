// Synthetic plan PDF only (fixture.ts).
import { describe, expect, test } from 'vitest';
import { parseSourceLocationTxt } from '../domain/csv';
import { NAME, NEEDLES, PID, TITLES, makeReport } from './fixture';
import { sourceLocationFromPdf } from './sourceLocation';

describe('Source Location .txt from the plan PDF', () => {
  test('reads the Needle Loading table and seed positions; the app importer accepts it', async () => {
    const r = await sourceLocationFromPdf(await makeReport(TITLES), 'AMC-0099');
    expect(r.warnings).toEqual([]);
    expect(r.needles.map((n) => [n.needle, n.col + n.row, n.retraction, n.seeds, n.positions])).toEqual(NEEDLES.map(([n, ret, hole, s, pos]) => [n, hole, ret, s, pos]));
    expect(r.totalSeeds).toBe(6);
    expect(r.headerSources).toBe(6);

    const p = parseSourceLocationTxt(r.txt);
    expect(p.errors).toEqual([]);
    expect(p.holes.map((h) => [h.displayNumber, h.hole, h.seedCount, h.retractionMm])).toEqual([[1, 'c3.0', 1, 10], [2, 'D2.0', 2, 5], [3, 'e1.5', 3, 0]]);
    // Patient Info is kept as printed in the PDF (only the ordering PDF is anonymized); the case code rides along.
    expect(p.meta).toMatchObject({ caseCode: 'AMC-0099', patientName: 'HONG GIL DONG', patientId: PID, studyName: '20261202 US SIM', strengthU: 0.497 });
    expect(r.txt).toContain('Last Name;HONG\r\nFirst Name;GIL DONG\r\n');
    expect([r.patientName, r.patientId]).toEqual([NAME, PID]);
    expect(r.txt).toContain(';;3;e;1.5;0.00;;I-125 (2301);0.497;;;3.00');
  });

  test('without a positions page, seeds are spaced 1 cm from the retraction and a warning is given', async () => {
    const r = await sourceLocationFromPdf(await makeReport(TITLES.slice(0, 2)), 'AMC-0099');
    expect(r.needles[2].positions).toEqual(['0.00', '1.00', '2.00']);
    expect(r.warnings.length).toBe(1);
  });

  test('refuses a PDF with no Needle Loading Report', async () => {
    await expect(sourceLocationFromPdf(await makeReport(['DVH Report']), 'AMC-0099')).rejects.toThrow(/Needle Loading/);
  });
});
