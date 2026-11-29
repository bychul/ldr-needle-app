// VariSeed needle export (CSV) → pre-plan positions for a new case.
// Expected columns (order free, header names matched loosely): Needle Number, Retraction (cm), Hole Location, Number Seeds.
import { orderForDisplay, type PrePlanHole } from './demo';
import { parseHole } from './template';

export type CsvPlanRow = { line: number; needle: number; hole: string; seedCount: number; retractionCm?: number; errors: string[] };
export type CsvPlanResult = { rows: CsvPlanRow[]; errors: string[]; warnings: string[]; holes: PrePlanHole[] };

const norm = (s: string) => s.replace(/^﻿/, '').trim().replace(/^"(.*)"$/, '$1').trim();

function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === sep && !q) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(norm);
}

function findCol(head: string[], ...keys: RegExp[]): number {
  return head.findIndex((h) => keys.some((k) => k.test(h)));
}

export function parsePlanCsv(text: string): CsvPlanResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = text.replace(/^﻿/, '').split(/\r\n|\n|\r/).map((l, i) => ({ l, n: i + 1 })).filter((x) => x.l.trim() !== '');
  if (!lines.length) return { rows: [], errors: ['File is empty'], warnings, holes: [] };
  const first = lines[0].l;
  const sep = first.includes('\t') ? '\t' : first.includes(';') && !first.includes(',') ? ';' : ',';
  const head = splitLine(first, sep).map((h) => h.toLowerCase());
  const cNeedle = findCol(head, /needle/);
  const cRet = findCol(head, /retract/);
  const cHole = findCol(head, /hole|location|position/);
  const cSeeds = findCol(head, /seed/);
  const missing = [[cNeedle, 'Needle Number'], [cHole, 'Hole Location'], [cSeeds, 'Number Seeds']].filter(([c]) => c === -1).map(([, n]) => n);
  if (missing.length) return { rows: [], errors: [`Missing column(s): ${missing.join(', ')}`], warnings, holes: [] };
  if (cRet === -1) warnings.push('No "Retraction (cm)" column — retraction left at 0');

  const rows: CsvPlanRow[] = lines.slice(1).map(({ l, n }) => {
    const f = splitLine(l, sep);
    const e: string[] = [];
    const needle = Number(f[cNeedle]);
    if (!Number.isInteger(needle) || needle < 1) e.push(`needle number "${f[cNeedle] ?? ''}" is not a positive integer`);
    const rawHole = f[cHole] ?? '';
    const p = parseHole(rawHole);
    const hole = p ? `${p.col}${p.row.toFixed(1)}` : rawHole;
    if (!p) e.push(`hole "${rawHole}" is not on the template (A–G / a–f, 1.0–5.5, case-sensitive)`);
    const seedCount = Number(f[cSeeds]);
    if (!Number.isInteger(seedCount) || seedCount < 1 || seedCount > 6) e.push(`seed count "${f[cSeeds] ?? ''}" must be 1–6`);
    let retractionCm: number | undefined;
    if (cRet !== -1) {
      retractionCm = Number(f[cRet]);
      if (f[cRet] === '' || !Number.isFinite(retractionCm) || retractionCm < 0 || retractionCm > 10) { e.push(`retraction "${f[cRet] ?? ''}" must be 0–10 cm`); retractionCm = undefined; }
    }
    return { line: n, needle, hole, seedCount, retractionCm, errors: e };
  });
  if (!rows.length) errors.push('No needle rows found');

  const dup = <K,>(key: (r: CsvPlanRow) => K, label: (k: K) => string) => {
    const m = new Map<K, number[]>();
    rows.forEach((r) => m.set(key(r), [...(m.get(key(r)) ?? []), r.line]));
    for (const [k, ls] of m) if (ls.length > 1) {
      errors.push(`${label(k)} appears ${ls.length}× (lines ${ls.join(', ')})`);
      rows.filter((r) => ls.includes(r.line)).forEach((r) => r.errors.push(`duplicate ${label(k)}`));
    }
  };
  dup((r) => r.needle, (k) => `needle #${k}`);
  dup((r) => r.hole, (k) => `hole ${k}`);
  const nums = rows.map((r) => r.needle).filter((x) => Number.isInteger(x));
  const max = Math.max(0, ...nums);
  const gaps = Array.from({ length: max }, (_, i) => i + 1).filter((k) => !nums.includes(k));
  if (gaps.length) errors.push(`Needle numbers must run 1–${max} without gaps; missing ${gaps.join(', ')}`);
  for (const r of rows) for (const e of r.errors) if (!e.startsWith('duplicate')) errors.push(`Line ${r.line}: ${e}`);

  const ok = errors.length === 0;
  const holes: PrePlanHole[] = ok ? rows.map((r) => ({ hole: r.hole, seedCount: r.seedCount, retractionMm: Math.round((r.retractionCm ?? 0) * 10 * 10) / 10, displayNumber: r.needle })) : [];
  if (ok) {
    const vari = orderForDisplay(holes).map((h) => h.displayNumber);
    const sorted = [...holes].sort((a, b) => a.displayNumber! - b.displayNumber!).map((h) => h.displayNumber);
    if (vari.some((x, i) => x !== sorted[i])) warnings.push('CSV numbering differs from upper-left → lower-right order — the CSV numbers are kept as display/needle numbers');
  }
  return { rows, errors, warnings, holes };
}
