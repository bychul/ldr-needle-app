// Synthetic VariSeed-like plan PDF for tests (invented patient and plan; no real patient data):
// Type0/Identity-H fonts with a ToUnicode map and one TJ per field, laid out like the
// Microsoft Print to PDF output of VariSeed reports.
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';

export const NAME = 'HONG, GIL DONG';
export const PID = '12345678';
const gid = (ch: string) => ch.charCodeAt(0) - 29; // Arial-like glyph order, as in VariSeed output
export const CHARS = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz';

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

// Needle Loading Report table: [needle, retraction, hole, seeds, seed positions (cm)].
export const NEEDLES: [number, string, string, number, string[]][] = [
  [1, '1.00', 'c3.0', 1, ['1.00']],
  [2, '0.50', 'D2.0', 2, ['0.50', '1.50']],
  [3, '0.00', 'e1.5', 3, ['0.00', '2.00', '3.00']],
];
function needleTable(withPositions: boolean): string[] {
  const out = [field('F2', 30, 850, 'Needle'), field('F2', 90, 850, 'Retraction'), field('F2', 160, 850, 'Hole'), field('F2', 232, 850, 'Seeds')];
  if (withPositions) ['0.00cm', '0.50cm', '1.00cm', '1.50cm', '2.00cm', '2.50cm', '3.00cm'].forEach((h, i) => out.push(field('F1', 321 + i * 54, 845, h)));
  NEEDLES.forEach(([n, ret, hole, seeds, pos], i) => {
    const y = 880 + i * 30;
    out.push(field('F1', 42, y, String(n)), field('F1', 100, y, ` ${ret}`), field('F1', 170, y, hole), field('F1', 245, y, String(seeds)));
    if (withPositions) pos.forEach((z) => out.push(field('F1', 325 + Number(z) * 108, y, z)));
    else out.push(field('F1', 420 + i * 20, y, String(seeds))); // grid chart numbers on the first page: not positions
  });
  return out;
}

export async function makeReport(titles: string[], chars = CHARS): Promise<Uint8Array> {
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
      field('F1', 580, 70, 'Source:'), field('F2', 620, 70, 'I-125 (2301)'),
      field('F1', 580, 88, 'Sources:'), field('F2', 620, 88, String(NEEDLES.reduce((s, n) => s + n[3], 0))),
      field('F1', 560, 106, 'Source Activity:'), field('F2', 620, 106, '0.497 U [ 0.391 mCi ]'),
      ...(/Needle Loading/.test(title) ? needleTable(k === 2) : []),
    ].join('');
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(body)));
  });
  doc.setTitle(`${NAME}  (${PID}) - 20261202 US SIM - Default`);
  doc.setAuthor('tui');
  return doc.save();
}

export const TITLES = ['Study Summary Report', 'Needle Loading Report', 'Needle Loading Report', 'Seed Positions Report', 'DVH Report'];
