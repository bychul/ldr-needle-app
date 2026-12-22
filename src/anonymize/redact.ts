// VariSeed plan-report PDF → anonymized copy for seed ordering.
// Runs entirely in the browser (pdf-lib); nothing leaves the device.
//
// The patient name and ID are removed from the page content itself: every text-showing operator
// whose decoded text contains them is rewritten (same font, same position) with the case code.
// Nothing is covered with boxes, so the original text cannot be recovered by copy/paste or extraction.
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream,
} from 'pdf-lib';

// ───────────────────────── content stream tokenizer ─────────────────────────

type Val = number | string | Uint8Array | Val[] | { name: string } | null;
interface Op { op: string; args: Val[]; start: number; end: number }

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);

/** Splits a content stream into operators with their operands and byte ranges. */
export function parseContent(b: Uint8Array): Op[] {
  const ops: Op[] = [];
  let i = 0;
  const n = b.length;
  let args: Val[] = [];
  let argStart = -1;
  const stack: Val[][] = [];
  const starts: number[] = [];

  const skipWs = () => {
    while (i < n) {
      if (WS.has(b[i])) i++;
      else if (b[i] === 37) { while (i < n && b[i] !== 10 && b[i] !== 13) i++; }
      else break;
    }
  };
  const push = (v: Val, s: number) => {
    if (stack.length) stack[stack.length - 1].push(v);
    else { if (argStart < 0) argStart = s; args.push(v); }
  };

  while (true) {
    skipWs();
    if (i >= n) break;
    const s = i;
    const c = b[i];
    if (c === 40) { // ( literal string )
      i++;
      const out: number[] = [];
      let depth = 1;
      while (i < n) {
        const ch = b[i++];
        if (ch === 92) {
          const e = b[i++];
          if (e === 110) out.push(10); else if (e === 114) out.push(13); else if (e === 116) out.push(9);
          else if (e === 98) out.push(8); else if (e === 102) out.push(12);
          else if (e === 13) { if (b[i] === 10) i++; }
          else if (e === 10) { /* line continuation */ }
          else if (e >= 48 && e <= 55) {
            let v = e - 48;
            for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k++) v = v * 8 + (b[i++] - 48);
            out.push(v & 255);
          } else out.push(e);
        } else if (ch === 40) { depth++; out.push(ch); }
        else if (ch === 41) { if (--depth === 0) break; out.push(ch); }
        else out.push(ch);
      }
      push(Uint8Array.from(out), s);
    } else if (c === 60 && b[i + 1] === 60) { // << dict >> : values kept opaque
      i += 2; stack.push([]); starts.push(s);
    } else if (c === 62 && b[i + 1] === 62) {
      i += 2; stack.pop(); push(null, starts.pop() ?? s);
    } else if (c === 60) { // <hex>
      i++;
      let hex = '';
      while (i < n && b[i] !== 62) { if (!WS.has(b[i])) hex += String.fromCharCode(b[i]); i++; }
      i++;
      if (hex.length % 2) hex += '0';
      const out = new Uint8Array(hex.length / 2);
      for (let k = 0; k < out.length; k++) out[k] = parseInt(hex.slice(k * 2, k * 2 + 2), 16);
      push(out, s);
    } else if (c === 91) { i++; stack.push([]); starts.push(s); }
    else if (c === 93) { i++; const arr = stack.pop() ?? []; push(arr, starts.pop() ?? s); }
    else if (c === 47) { // /Name
      i++;
      let name = '';
      while (i < n && !WS.has(b[i]) && !DELIM.has(b[i])) name += String.fromCharCode(b[i++]);
      push({ name }, s);
    } else {
      let w = '';
      while (i < n && !WS.has(b[i]) && !DELIM.has(b[i])) w += String.fromCharCode(b[i++]);
      if (!w) { i++; continue; }
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) push(parseFloat(w), s);
      else if (w === 'true' || w === 'false' || w === 'null') push(null, s);
      else if (stack.length) push(null, s);
      else {
        ops.push({ op: w, args, start: argStart < 0 ? s : argStart, end: i });
        args = []; argStart = -1;
        if (w === 'BI') { // inline image: skip binary data up to EI
          while (i < n && !(b[i] === 69 && b[i + 1] === 73 && WS.has(b[i - 1]) && (i + 2 >= n || WS.has(b[i + 2])))) i++;
          i += 2;
        }
      }
    }
  }
  return ops;
}

// ───────────────────────── fonts ─────────────────────────

export interface FontCodec {
  twoByte: boolean;
  decode(bytes: Uint8Array): string;
  /** Encodes text with this font; throws if a character has no glyph. */
  encode(text: string): Uint8Array;
}

function utf16beToString(hex: string): string {
  let s = '';
  for (let k = 0; k + 4 <= hex.length; k += 4) s += String.fromCharCode(parseInt(hex.slice(k, k + 4), 16));
  return s;
}

/** Parses a ToUnicode CMap (bfchar + bfrange). */
export function parseToUnicode(text: string): Map<number, string> {
  const m = new Map<number, string>();
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, src, dst] of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) m.set(parseInt(src, 16), utf16beToString(dst));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, lo, hi, rest] of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f]*>)/g)) {
      const a = parseInt(lo, 16), z = parseInt(hi, 16);
      if (rest.startsWith('[')) {
        const items = [...rest.matchAll(/<([0-9A-Fa-f]*)>/g)].map((x) => x[1]);
        for (let c = a; c <= z && c - a < items.length; c++) m.set(c, utf16beToString(items[c - a]));
      } else {
        const hex = rest.slice(1, -1);
        const base = utf16beToString(hex);
        const last = base.charCodeAt(base.length - 1);
        for (let c = a; c <= z; c++) m.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - a)));
      }
    }
  }
  return m;
}

/** Reads a TrueType 'cmap' (Windows Unicode, format 4) → char code → glyph id. */
export function trueTypeCmap(font: Uint8Array): ((cp: number) => number) | null {
  const dv = new DataView(font.buffer, font.byteOffset, font.byteLength);
  try {
    const numTables = dv.getUint16(4);
    let cmapOff = -1;
    for (let t = 0; t < numTables; t++) {
      const r = 12 + t * 16;
      const tag = String.fromCharCode(font[r], font[r + 1], font[r + 2], font[r + 3]);
      if (tag === 'cmap') cmapOff = dv.getUint32(r + 8);
    }
    if (cmapOff < 0) return null;
    const nSub = dv.getUint16(cmapOff + 2);
    let sub = -1;
    for (let k = 0; k < nSub; k++) {
      const r = cmapOff + 4 + k * 8;
      const pid = dv.getUint16(r), eid = dv.getUint16(r + 2), off = dv.getUint32(r + 4);
      if (dv.getUint16(cmapOff + off) !== 4) continue;
      if ((pid === 3 && eid === 1) || (pid === 0 && sub < 0)) sub = cmapOff + off;
    }
    if (sub < 0) return null;
    const segX2 = dv.getUint16(sub + 6);
    const ends = sub + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
    return (cp: number) => {
      for (let s = 0; s < segX2; s += 2) {
        if (dv.getUint16(ends + s) < cp) continue;
        const start = dv.getUint16(starts + s);
        if (start > cp) return 0;
        const delta = dv.getInt16(deltas + s), ro = dv.getUint16(ranges + s);
        if (ro === 0) return (cp + delta) & 0xffff;
        const g = dv.getUint16(ranges + s + ro + (cp - start) * 2);
        return g === 0 ? 0 : (g + delta) & 0xffff;
      }
      return 0;
    };
  } catch {
    return null;
  }
}

function streamBytes(s: unknown): Uint8Array | null {
  if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode();
  if (s instanceof PDFStream) return s.getContents();
  return null;
}

export function fontCodec(font: PDFDict): FontCodec {
  const subtype = font.get(PDFName.of('Subtype'))?.toString();
  const twoByte = subtype === '/Type0';
  const tu = streamBytes(font.lookup(PDFName.of('ToUnicode')));
  const toUni = tu ? parseToUnicode(new TextDecoder('latin1').decode(tu)) : new Map<number, string>();
  const fromUni = new Map<string, number>();
  for (const [code, s] of toUni) if (s.length === 1 && !fromUni.has(s)) fromUni.set(s, code);

  // Fallback for characters the ToUnicode map does not list: the embedded TrueType's own cmap
  // (CID = glyph id when CIDToGIDMap is Identity, as in VariSeed / Microsoft Print to PDF output).
  let gidOf: ((cp: number) => number) | null = null;
  if (twoByte) {
    const desc = font.lookup(PDFName.of('DescendantFonts'), PDFArray).lookup(0, PDFDict);
    const c2g = desc.get(PDFName.of('CIDToGIDMap'));
    const fd = desc.lookup(PDFName.of('FontDescriptor'));
    const ff = fd instanceof PDFDict ? streamBytes(fd.lookup(PDFName.of('FontFile2'))) : null;
    if (ff && (!c2g || c2g.toString() === '/Identity')) gidOf = trueTypeCmap(ff);
  }

  return {
    twoByte,
    decode(bytes) {
      let s = '';
      if (twoByte) {
        for (let k = 0; k + 1 < bytes.length; k += 2) {
          const code = (bytes[k] << 8) | bytes[k + 1];
          s += toUni.get(code) ?? '�';
        }
      } else {
        for (const code of bytes) s += toUni.get(code) ?? String.fromCharCode(code);
      }
      return s;
    },
    encode(text) {
      const out: number[] = [];
      for (const ch of text) {
        let code = fromUni.get(ch);
        if (code === undefined && gidOf) { const g = gidOf(ch.codePointAt(0)!); if (g) code = g; }
        if (code === undefined && !twoByte && ch.charCodeAt(0) < 256 && !toUni.size) code = ch.charCodeAt(0);
        if (code === undefined) throw new Error(`글꼴에 '${ch}' 글자가 없습니다.`);
        if (twoByte) out.push(code >> 8, code & 255); else out.push(code);
      }
      return Uint8Array.from(out);
    },
  };
}

// ───────────────────────── page text with positions ─────────────────────────

export interface TextRun { text: string; x: number; y: number; font: string; op: Op }

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const I: M = [1, 0, 0, 1, 0, 0];

function runText(op: Op, codec: FontCodec | undefined): string {
  const parts: Uint8Array[] = [];
  const a = op.op === 'TJ' ? (op.args[0] as Val[]) ?? [] : [op.args[op.args.length - 1]];
  for (const v of a) if (v instanceof Uint8Array) parts.push(v);
  return parts.map((p) => (codec ? codec.decode(p) : new TextDecoder('latin1').decode(p))).join('');
}

/** Text-showing operators with decoded text and device position (y up, PDF points). */
export function textRuns(ops: Op[], codecs: Map<string, FontCodec>): TextRun[] {
  const runs: TextRun[] = [];
  let ctm: M = I;
  const gs: M[] = [];
  let tm: M = I, tlm: M = I, lead = 0, font = '';
  for (const o of ops) {
    const a = o.args as number[];
    switch (o.op) {
      case 'q': gs.push(ctm); break;
      case 'Q': ctm = gs.pop() ?? I; break;
      case 'cm': ctm = mul(a as unknown as M, ctm); break;
      case 'BT': tm = tlm = I; break;
      case 'Tm': tm = tlm = a.slice(0, 6) as M; break;
      case 'Td': tm = tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm); break;
      case 'TD': lead = -a[1]; tm = tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm); break;
      case 'TL': lead = a[0]; break;
      case 'T*': tm = tlm = mul([1, 0, 0, 1, 0, -lead], tlm); break;
      case 'Tf': font = (o.args[0] as { name: string })?.name ?? ''; break;
      case 'Tj': case 'TJ': case "'": case '"': {
        if (o.op === "'" || o.op === '"') tm = tlm = mul([1, 0, 0, 1, 0, -lead], tlm);
        const p = mul(tm, ctm);
        runs.push({ text: runText(o, codecs.get(font)), x: p[4], y: p[5], font, op: o });
        break;
      }
    }
  }
  return runs;
}

// ───────────────────────── document helpers ─────────────────────────

function pageContent(doc: PDFDocument, pageIndex: number): Uint8Array {
  const node = doc.getPage(pageIndex).node;
  const c = node.get(PDFName.of('Contents'));
  const refs = c instanceof PDFArray ? c.asArray() : c ? [c] : [];
  const chunks = refs.map((r) => streamBytes(r instanceof PDFRef ? doc.context.lookup(r) : r) ?? new Uint8Array());
  const len = chunks.reduce((s, x) => s + x.length + 1, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const ch of chunks) { out.set(ch, o); o += ch.length; out[o++] = 10; }
  return out;
}

function pageFonts(doc: PDFDocument, pageIndex: number): Map<string, FontCodec> {
  const m = new Map<string, FontCodec>();
  let node: PDFDict | undefined = doc.getPage(pageIndex).node;
  let res: PDFDict | undefined;
  while (node && !res) { // Resources may be inherited from the page tree
    const r = node.lookup(PDFName.of('Resources'));
    if (r instanceof PDFDict) res = r;
    const p: unknown = node.lookup(PDFName.of('Parent'));
    node = p instanceof PDFDict ? p : undefined;
  }
  const fonts = res?.lookup(PDFName.of('Font'));
  if (fonts instanceof PDFDict) {
    for (const [k, v] of fonts.entries()) {
      const f = v instanceof PDFRef ? doc.context.lookup(v) : v;
      if (f instanceof PDFDict) m.set(k.asString().slice(1), fontCodec(f));
    }
  }
  return m;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

// ───────────────────────── public API ─────────────────────────

export interface Analysis {
  pageCount: number;
  /** Report title of each page, e.g. "VariSeed: Needle Loading Report [Page 2]". */
  titles: string[];
  /** Pages to keep: from the first page through the last Needle Loading Report page (0 if none found). */
  keepCount: number;
  name: string;
  pid: string;
  studyName: string;
}

/** Finds the value printed to the right of a label ("Name:") on the same line. */
function valueRightOf(runs: TextRun[], label: string): string {
  const l = runs.find((r) => norm(r.text) === label);
  if (!l) return '';
  const same = runs
    .filter((r) => r !== l && Math.abs(r.y - l.y) < 3 && r.x > l.x && norm(r.text))
    .sort((a, b) => a.x - b.x);
  const v = same[0];
  return v && !/:$/.test(norm(v.text)) ? norm(v.text) : '';
}

export async function analyze(bytes: Uint8Array): Promise<Analysis> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const titles: string[] = [];
  let first: TextRun[] = [];
  for (let p = 0; p < doc.getPageCount(); p++) {
    const runs = textRuns(parseContent(pageContent(doc, p)), pageFonts(doc, p));
    if (p === 0) first = runs;
    titles.push(norm(runs.find((r) => /^\s*VariSeed:/.test(r.text))?.text ?? ''));
  }
  let keepCount = 0;
  titles.forEach((t, k) => { if (/Needle Loading Report/i.test(t)) keepCount = k + 1; });
  return {
    pageCount: titles.length,
    titles,
    keepCount,
    name: valueRightOf(first, 'Name:'),
    pid: valueRightOf(first, 'PID:'),
    studyName: valueRightOf(first, 'Study:'),
  };
}

/** "RO-75.pdf" / "RO-0075.pdf" → "AMC-0075". */
export function caseCodeFromFileName(fileName: string, prefix = 'AMC'): string {
  const m = fileName.replace(/\.pdf$/i, '').match(/(\d+)(?!.*\d)/);
  return m ? `${prefix}-${m[1].padStart(4, '0').slice(-4)}` : '';
}

export interface Result { bytes: Uint8Array; replaced: number; pages: number }

/**
 * Keeps pages 1…keepCount and rewrites every text run containing the name or ID with the case code.
 * Document info (title/author/…) is reset so the file name / title does not carry the patient name either.
 */
export async function anonymize(src: Uint8Array, o: { name: string; pid: string; code: string; keepCount: number }): Promise<Result> {
  const targets = [o.name, o.pid].map(norm).filter((t) => t.length >= 2).sort((a, b) => b.length - a.length);
  if (!targets.length) throw new Error('지울 이름/등록번호가 비어 있습니다.');
  if (!o.code.trim()) throw new Error('케이스 번호가 비어 있습니다.');
  const srcDoc = await PDFDocument.load(src, { updateMetadata: false });
  const keep = Math.max(1, Math.min(o.keepCount, srcDoc.getPageCount()));

  const doc = await PDFDocument.create();
  const pages = await doc.copyPages(srcDoc, [...Array(keep).keys()]);
  pages.forEach((p) => doc.addPage(p));

  let replaced = 0;
  for (let p = 0; p < keep; p++) {
    const content = pageContent(doc, p);
    const codecs = pageFonts(doc, p);
    const runs = textRuns(parseContent(content), codecs);
    const edits: { start: number; end: number; text: string }[] = [];
    for (const r of runs) {
      const t = r.text.replace(/\s+/g, ' ');
      if (!targets.some((x) => t.includes(x))) continue;
      let next = t;
      for (const x of targets) next = next.split(x).join(o.code.trim());
      const codec = codecs.get(r.font);
      if (!codec) throw new Error(`글꼴 ${r.font}을(를) 찾을 수 없습니다.`);
      const hex = [...codec.encode(next)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
      // Same operator kind so text state (position, leading) behaves exactly as before.
      const pre = r.op.op === '"' ? `${r.op.args[0]} ${r.op.args[1]} ` : '';
      const body = r.op.op === 'TJ' ? `[<${hex}>] TJ` : `${pre}<${hex}> ${r.op.op}`;
      edits.push({ start: r.op.start, end: r.op.end, text: body });
      replaced++;
    }
    if (!edits.length) continue;
    const parts: Uint8Array[] = [];
    let at = 0;
    for (const e of edits.sort((a, b) => a.start - b.start)) {
      parts.push(content.subarray(at, e.start), new TextEncoder().encode(e.text));
      at = e.end;
    }
    parts.push(content.subarray(at));
    const total = parts.reduce((s, x) => s + x.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const x of parts) { out.set(x, off); off += x.length; }
    const ref = doc.context.register(doc.context.flateStream(out));
    doc.getPage(p).node.set(PDFName.of('Contents'), ref);
  }

  doc.setTitle(o.code.trim());
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setCreator('LDR Needle Map – PDF anonymizer');
  doc.setProducer('pdf-lib');
  return { bytes: await doc.save(), replaced, pages: keep };
}

// ───────────────────────── verification (independent text extraction) ─────────────────────────

export interface Check { ok: boolean; label: string; detail?: string }

/** Minimal shape of pdf.js used here, so the browser and the tests can pass their own build. */
export interface PdfJsLike {
  getDocument(src: { data: Uint8Array }): { promise: Promise<{
    numPages: number;
    getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }>;
    getMetadata(): Promise<{ info: unknown }>;
  }> };
}

/**
 * Re-opens the output with pdf.js (a separate parser) and checks that neither the name, its parts,
 * nor the ID can be found in the page text or the document info.
 */
export async function verify(pdfjs: PdfJsLike, out: Uint8Array, o: { name: string; pid: string; code: string; pages: number }): Promise<Check[]> {
  const doc = await pdfjs.getDocument({ data: out.slice() }).promise;
  let text = '';
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    text += tc.items.map((it) => (it as { str?: string }).str ?? '').join(' ') + '\n';
  }
  const info = JSON.stringify((await doc.getMetadata()).info ?? {});
  const flat = (s: string) => s.replace(/[\s,.\-_]+/g, '').toUpperCase();
  const hay = flat(text), hayInfo = flat(info);
  const checks: Check[] = [];
  const name = norm(o.name), pid = norm(o.pid);
  if (name) checks.push({ ok: !hay.includes(flat(name)) && !hayInfo.includes(flat(name)), label: '이름 전체가 남아 있지 않음' });
  if (pid) checks.push({ ok: !hay.includes(flat(pid)) && !hayInfo.includes(flat(pid)), label: '등록번호가 남아 있지 않음' });
  const words = new Set(text.toUpperCase().split(/[^A-Z0-9가-힣]+/));
  const parts = name.toUpperCase().split(/[^A-Z0-9가-힣]+/).filter((w) => w.length >= 2);
  const left = parts.filter((w) => words.has(w));
  if (parts.length) checks.push({ ok: !left.length, label: '이름의 각 부분(성·이름)이 남아 있지 않음', detail: left.length ? `발견: ${left.join(', ')}` : undefined });
  const codeCount = text.split(o.code.trim()).length - 1;
  checks.push({ ok: codeCount >= o.pages, label: `${o.code.trim()} 표시 확인`, detail: `${codeCount}곳` });
  checks.push({ ok: doc.numPages === o.pages, label: `${o.pages}쪽만 포함`, detail: `${doc.numPages}쪽` });
  return checks;
}
/** Positioned text runs of one page. */
export const pageRuns = (doc: PDFDocument, p: number): TextRun[] => textRuns(parseContent(pageContent(doc, p)), pageFonts(doc, p));
