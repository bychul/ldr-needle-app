// Synthetic VariSeed-like PDFs only (src/anonymize/fixture.ts); no real patient data.
import { describe, expect, test } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { CHARS, NAME, PID, TITLES, makeReport } from './fixture';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analyze, anonymize, caseCodeFromFileName, parseContent, parseToUnicode, verify, type PdfJsLike } from './redact';

describe('VariSeed PDF anonymizer', () => {
  test('finds the name, ID and the last Needle Loading Report page', async () => {
    const a = await analyze(await makeReport(TITLES));
    expect(a.pageCount).toBe(5);
    expect(a.keepCount).toBe(3);
    expect(a.name).toBe(NAME);
    expect(a.pid).toBe(PID);
    expect(a.studyName).toBe('20261202 US SIM');
  });

  test('rewrites the text itself, keeps pages 1…3 and passes the pdf.js check', async () => {
    const src = await makeReport(TITLES);
    const r = await anonymize(src, { name: NAME, pid: PID, code: 'AMC-0075', keepCount: 3 });
    expect(r.pages).toBe(3);
    expect(r.replaced).toBe(6); // name + ID on each of 3 pages
    const checks = await verify(pdfjs as unknown as PdfJsLike, r.bytes, { name: NAME, pid: PID, code: 'AMC-0075', pages: 3 });
    expect(checks.filter((c) => !c.ok)).toEqual([]);

    const out = await PDFDocument.load(r.bytes);
    expect(out.getTitle()).toBe('AMC-0075');
    expect(out.getAuthor()).toBe('');
  });

  test('verification fails when the name is still there', async () => {
    const src = await makeReport(TITLES);
    const checks = await verify(pdfjs as unknown as PdfJsLike, src, { name: NAME, pid: PID, code: 'AMC-0075', pages: 5 });
    expect(checks.filter((c) => !c.ok).map((c) => c.label)).toEqual(expect.arrayContaining(['이름 전체가 남아 있지 않음', '등록번호가 남아 있지 않음']));
  });

  test('refuses when the font has no glyph for the case code', async () => {
    const src = await makeReport(TITLES, CHARS.replace('-', '').replace('M', ''));
    await expect(anonymize(src, { name: NAME, pid: PID, code: 'AMC-0075', keepCount: 3 })).rejects.toThrow(/글자가 없습니다/);
  });

  test('case code from the file name', () => {
    expect(caseCodeFromFileName('RO-75.pdf')).toBe('AMC-0075');
    expect(caseCodeFromFileName('RO-0075.PDF')).toBe('AMC-0075');
    expect(caseCodeFromFileName('RO-1234.pdf')).toBe('AMC-1234');
    expect(caseCodeFromFileName('plan.pdf')).toBe('');
  });

  test('ToUnicode bfrange and content parsing', () => {
    const m = parseToUnicode('2 beginbfrange <0024> <0026> <0041> <0010> <0011> [<0061> <0062>] endbfrange');
    expect([m.get(0x24), m.get(0x26), m.get(0x10), m.get(0x11)]).toEqual(['A', 'C', 'a', 'b']);
    const ops = parseContent(new TextEncoder().encode('BT /F1 12 Tf [(a\\)b) -3 <0041>] TJ ET'));
    const t = ops.find((o) => o.op === 'TJ')!;
    expect(t.start).toBe(13); // the "[" of the array
    expect((t.args[0] as unknown[]).length).toBe(3);
  });
});
