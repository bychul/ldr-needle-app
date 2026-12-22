// VariSeed plan-report PDF → "VariSeed Source Location Export" style .txt, so a case can be
// registered in the app (＋ 새 케이스 등록 → VariSeed 파일 불러오기) from the same PDF used for seed ordering.
// Patient Info keeps the name and ID printed in the PDF (only the ordering PDF is anonymized);
// the case code (AMC-xxxx) is written as "Case Code" so the app uses it for the new case.
//
// Read from the PDF: the Needle Loading Report table (needle #, retraction, hole, seeds per needle),
// the per-seed retraction positions on the Needle Loading Report page with "0.00cm 0.50cm …" columns,
// and the header (Study, Source, Source Activity, Sources). The PDF has no seed X/Y coordinates,
// so those columns are left empty (the app does not use them).
import { PDFDocument } from 'pdf-lib';
import { pageRuns, type TextRun } from './redact';

export interface PdfNeedle { needle: number; col: string; row: string; retraction: string; seeds: number; positions: string[] }
export interface SourceLocationResult {
  txt: string;
  needles: PdfNeedle[];
  totalSeeds: number;
  /** "Sources:" printed in the PDF header, to cross-check the table (NaN if not found). */
  headerSources: number;
  patientName: string;
  patientId: string;
  warnings: string[];
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const HOLE = /^([A-Ga-f])([1-5]\.[05])$/;
const NUM2 = /^\d+\.\d\d$/;

function rightOf(runs: TextRun[], label: string): string {
  const l = runs.find((r) => norm(r.text) === label);
  if (!l) return '';
  const v = runs.filter((r) => r !== l && Math.abs(r.y - l.y) < 3 && r.x > l.x && norm(r.text)).sort((a, b) => a.x - b.x)[0];
  return v ? norm(v.text) : '';
}

/** Groups runs into lines (same baseline within 2.5 pt), each sorted left → right. */
function lines(runs: TextRun[]): TextRun[][] {
  const out: TextRun[][] = [];
  for (const r of [...runs].filter((x) => norm(x.text)).sort((a, b) => b.y - a.y || a.x - b.x)) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0].y - r.y) < 2.5) last.push(r); else out.push([r]);
  }
  return out.map((l) => l.sort((a, b) => a.x - b.x));
}

export async function sourceLocationFromPdf(bytes: Uint8Array, code: string): Promise<SourceLocationResult> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const warnings: string[] = [];
  const byNeedle = new Map<number, PdfNeedle>();
  let header: TextRun[] = [];
  let sawPositions = false;

  for (let p = 0; p < doc.getPageCount(); p++) {
    const runs = pageRuns(doc, p);
    const title = norm(runs.find((r) => /^\s*VariSeed:/.test(r.text))?.text ?? '');
    if (p === 0) header = runs;
    if (!/Needle Loading Report/i.test(title)) continue;
    const seedsHead = runs.find((r) => norm(r.text) === 'Seeds');
    if (!seedsHead) continue;
    const hasPositions = runs.some((r) => /^\d+\.\d\dcm$/.test(norm(r.text)));
    for (const l of lines(runs)) {
      const left = l.filter((r) => r.x < seedsHead.x + 30).map((r) => norm(r.text));
      if (left.length !== 4 || !/^\d+$/.test(left[0]) || !NUM2.test(left[1]) || !HOLE.test(left[2]) || !/^\d+$/.test(left[3])) continue;
      const [, col, row] = HOLE.exec(left[2])!;
      const n: PdfNeedle = byNeedle.get(Number(left[0])) ?? { needle: Number(left[0]), col, row, retraction: left[1], seeds: Number(left[3]), positions: [] };
      if (n.col !== col || n.row !== row || n.seeds !== Number(left[3])) warnings.push(`니들 ${n.needle}: 쪽마다 내용이 다릅니다.`);
      if (hasPositions) {
        const pos = l.filter((r) => r.x > seedsHead.x + 30).map((r) => norm(r.text)).filter((t) => NUM2.test(t));
        if (pos.length) { n.positions = pos; sawPositions = true; }
      }
      byNeedle.set(n.needle, n);
    }
  }

  const needles = [...byNeedle.values()].sort((a, b) => a.needle - b.needle);
  if (!needles.length) throw new Error('PDF에서 Needle Loading Report 표를 찾지 못했습니다.');
  if (!sawPositions) warnings.push('seed별 위치 표가 없어 Z는 Retraction부터 1 cm 간격으로 넣었습니다.');
  for (const n of needles) {
    if (n.positions.length === n.seeds) continue;
    if (sawPositions) warnings.push(`니들 ${n.needle}: seed 위치 ${n.positions.length}개 / seed ${n.seeds}개 — Z를 1 cm 간격으로 넣었습니다.`);
    n.positions = Array.from({ length: n.seeds }, (_, k) => (Number(n.retraction) + k).toFixed(2));
  }

  const study = rightOf(header, 'Study:');
  const source = rightOf(header, 'Source:');
  const act = /^([\d.]+)\s*U\b/.exec(rightOf(header, 'Source Activity:'))?.[1] ?? '';
  const headerSources = Number(rightOf(header, 'Sources:'));
  const app = norm(header.find((r) => /^VariSeed \d/.test(norm(r.text)))?.text ?? 'VariSeed');
  const patientName = rightOf(header, 'Name:');
  const patientId = rightOf(header, 'PID:');
  if (!patientName || !patientId) warnings.push('환자 이름 또는 ID(PID)를 PDF에서 찾지 못했습니다.');
  const [last, ...firsts] = patientName.split(',');
  if (!source) warnings.push('Source(종류)를 찾지 못했습니다.');
  if (!act) warnings.push('Source Activity(U)를 찾지 못했습니다.');
  const totalSeeds = needles.reduce((s, n) => s + n.seeds, 0);

  const c = code.trim();
  const rows = needles.flatMap((n) => n.positions.map((z) => `;;${n.needle};${n.col};${n.row};${n.retraction};;${source};${act};;;${z}`));
  const txt = [
    'File Info', 'Type;VariSeed Source Location Export', 'Version;001', `Application ID;${app}`, 'Generated By;LDR Needle Map (from plan PDF)', `Case Code;${c}`, '',
    'Patient Info', `Last Name;${(last ?? '').trim()}`, `First Name;${firsts.join(',').trim()}`, 'Middle Name;', `Patient ID (Clinic);${patientId}`, 'Patient ID (Other);', '',
    'Study Info', `Name;${study}`, 'Activity Units;U', '',
    'Source Locations',
    ';;Needle;Col;Row;Retraction (cm);Implanted?;SourceType;Activity (U);X (cm);Y (cm);Z (cm)',
    ...rows,
  ].join('\r\n') + '\r\n';
  return { txt, needles, totalSeeds, headerSources, patientName, patientId, warnings };
}
