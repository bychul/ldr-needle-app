// Synthetic VariSeed-like PDFs only (no real patient data): Type0/Identity-H fonts with a ToUnicode map
// and one TJ per field, laid out like the Microsoft Print to PDF output of VariSeed reports.
import { describe, expect, test } from 'vitest';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { analyze, anonymize, caseCodeFromFileName, parseContent, parseToUnicode, verify, type PdfJsLike } from './redact';

const NAME = 'HONG, GIL DONG';
const PID = '12345678';
const gid = (ch: string) => ch.charCodeAt(0) - 29; // Arial-like glyph order, as in VariSeed output
const CHARS = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz';

function toUnicodeCMap(chars: string): string {
  const lines = [...new Set(chars)].map((c) => `<${gid(c).toString(16).padStart(4, '0').toUpperCase()}> <${c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}>`);
  return `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Adobe-Identity-UCS def
1 begincodespacerange <0000> <FFFF> endcodespacerange
${lines.length} beginbfchar
${lines.join('\n')}
endbfchar endcmap CMapName currentdict /CMap defineresource pop end end`;
}

const tj = (s: string) => `[${[...s].map((c, k) => `<${gid(c).toString(16).padStart(4, '0').toUpperCase()}>${k < s.length - 1 ? '-4.0' : ''}`).join('')}] TJ`;
const field = (font: string, x: number, y: number, s: string) =>
  `q\n0.043569 0 0 0.043734 0 0 cm\n0 0 0 rg\nBT\n0 Tr\n/${font} 327.68 Tf\n1 0 0 -1 ${x / 0.043569} ${y / 0.043734} Tm\n${tj(s)}\nET\nQ\n`;

async function makeReport(titles: string[], chars = CHARS): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const font = (base: string) => {
    const cmap = ctx.register(ctx.flateStream(toUnicodeCMap(chars)));
    const desc = ctx.obj({ Type: 'FontDescriptor', FontName: base, Flags: 32, FontBBox: [0, -200, 1000, 900], ItalicAngle: 0, Ascent: 900, Descent: -200, CapHeight: 700, StemV: 80 });
    const cid = ctx.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: base, CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, FontDescriptor: ctx.register(desc), CIDToGIDMap: 'Identity', DW: 556 });
    return ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: base, Encoding: 'Identity-H', DescendantFonts: [ctx.register(cid)], ToUnicode: cmap }));
  };
  const f1 = font('CIDFont+F1'), f2 = font('CIDFont+F2');
  titles.forEach((title, k) => {
    const page = doc.addPage([612, 792]);
    page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: f1, F2: f2 } }));
    const body = '0.75 0 0 -0.75 0 792 cm\n' + [
      field('F1', 200, 20, `VariSeed: ${title} [Page ${k + 1}]`),
      field('F1', 50, 70, 'Name:'), field('F1', 64, 88, 'PID:'), field('F1', 36, 106, 'Dept. ID:'),
      field('F2', 96, 70, NAME), field('F2', 96, 88, PID),
      field('F1', 300, 70, 'Study:'), field('F2', 340, 70, '20261202 US SIM'),
      field('F1', 60, 200, 'Needle 1 c3.0'),
    ].join('');
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(body)));
  });
  doc.setTitle(`${NAME}  (${PID}) - 20261202 US SIM - Default`);
  doc.setAuthor('tui');
  return doc.save();
}

const TITLES = ['Study Summary Report', 'Needle Loading Report', 'Needle Loading Report', 'Seed Positions Report', 'DVH Report'];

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
