// VariSeed pre-plan files → pre-plan positions for a new case.
//  • Source Location Export (.txt, ';'-separated sections; one row per seed → grouped by needle), with patient/study info.
//  • Needle export (CSV). Columns (order free, header names matched loosely): Needle Number, Retraction (cm), Hole Location, Number Seeds.
import { orderForDisplay, type PrePlanHole } from './demo';
import { parseHole } from './template';

export type CsvPlanRow = { line: number; needle: number; hole: string; seedCount: number; retractionCm?: number; errors: string[] };
/** Extra facts read from a Source Location Export (used to prefill the new-case form). */
export type PlanFileMeta = { caseCode?: string; patientName?: string; patientId?: string; studyName?: string; studyDate?: string; sourceModel?: string; strengthU?: number };
export type CsvPlanResult = { rows: CsvPlanRow[]; errors: string[]; warnings: string[]; holes: PrePlanHole[]; meta?: PlanFileMeta; kind?: 'txt' | 'csv' };
type RawRow = { line: number; needle: string; hole: string; seeds: string; retraction?: string };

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

  const raw: RawRow[] = lines.slice(1).map(({ l, n }) => {
    const f = splitLine(l, sep);
    return { line: n, needle: f[cNeedle] ?? '', hole: f[cHole] ?? '', seeds: f[cSeeds] ?? '', retraction: cRet === -1 ? undefined : f[cRet] ?? '' };
  });
  return { ...checkRows(raw, warnings, 'CSV'), kind: 'csv' };
}

/** Shared checks for both formats: template holes, seed counts, retraction, duplicates, 1…N numbering. */
function checkRows(raw: RawRow[], warnings: string[], src: string): CsvPlanResult {
  const errors: string[] = [];
  const rows: CsvPlanRow[] = raw.map(({ line: n, ...f }) => {
    const e: string[] = [];
    const needle = Number(f.needle);
    if (!Number.isInteger(needle) || needle < 1) e.push(`needle number "${f.needle}" is not a positive integer`);
    const rawHole = f.hole;
    const p = parseHole(rawHole);
    const hole = p ? `${p.col}${p.row.toFixed(1)}` : rawHole;
    if (!p) e.push(`hole "${rawHole}" is not on the template (A–G / a–f, 1.0–5.5, case-sensitive)`);
    const seedCount = Number(f.seeds);
    if (!Number.isInteger(seedCount) || seedCount < 1 || seedCount > 6) e.push(`seed count "${f.seeds}" must be 1–6`);
    let retractionCm: number | undefined;
    if (f.retraction !== undefined) {
      retractionCm = Number(f.retraction);
      if (f.retraction === '' || !Number.isFinite(retractionCm) || retractionCm < 0 || retractionCm > 10) { e.push(`retraction "${f.retraction}" must be 0–10 cm`); retractionCm = undefined; }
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
    if (vari.some((x, i) => x !== sorted[i])) warnings.push(`${src} numbering differs from upper-left → lower-right order — the ${src} numbers are kept as display/needle numbers`);
  }
  return { rows, errors, warnings, holes };
}

const TXT_TYPE = /VariSeed Source Location Export/i;
export const isSourceLocationExport = (text: string) => TXT_TYPE.test(text.slice(0, 400));

/**
 * VariSeed "Source Location Export" (.txt): sections "File Info", "Patient Info", "Study Info", "Source Locations".
 * Source rows: ;;Needle;Col;Row;Retraction (cm);Implanted?;SourceType;Activity (U);X;Y;Z — one row per seed, so the
 * seed count of a needle is its number of rows. Col is case-sensitive (c ≠ C).
 */
export function parseSourceLocationTxt(text: string): CsvPlanResult {
  const warnings: string[] = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const kv = new Map<string, string>();
  let headAt = -1;
  lines.forEach((l, i) => {
    if (headAt === -1 && /^;;\s*needle\s*;/i.test(l)) headAt = i;
    const m = /^([^;]+);(.*)$/.exec(l);
    if (headAt === -1 && m && !kv.has(m[1].trim())) kv.set(m[1].trim(), m[2].trim());
  });
  if (headAt === -1) return { rows: [], errors: ['No "Source Locations" table found'], warnings, holes: [], kind: 'txt' };
  const head = lines[headAt].split(';').map((h) => h.trim().toLowerCase());
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const cN = col(/^needle$/), cC = col(/^col$/), cR = col(/^row$/), cRet = col(/retract/), cType = col(/sourcetype/), cAct = col(/^activity/);
  if ([cN, cC, cR].some((c) => c === -1)) return { rows: [], errors: ['Source Locations table needs Needle, Col and Row columns'], warnings, holes: [], kind: 'txt' };

  type Seed = { line: number; f: string[] };
  const byNeedle = new Map<string, Seed[]>();
  for (let i = headAt + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.startsWith(';;')) { if (l.trim() && !/^checksum;/i.test(l)) break; continue; }
    const f = l.split(';').map((x) => x.trim());
    if (!f[cN]) continue;
    byNeedle.set(f[cN], [...(byNeedle.get(f[cN]) ?? []), { line: i + 1, f }]);
  }
  const extra: string[] = [];
  const raw: RawRow[] = [...byNeedle.entries()].map(([needle, seeds]) => {
    const [a] = seeds;
    const same = (c: number) => c === -1 || seeds.every((s) => s.f[c] === a.f[c]);
    if (!same(cC) || !same(cR) || !same(cRet)) extra.push(`Needle ${needle}: its seeds are not all at the same hole/retraction (lines ${seeds.map((s) => s.line).join(', ')})`);
    return { line: a.line, needle, hole: `${a.f[cC]}${a.f[cR]}`, seeds: String(seeds.length), retraction: cRet === -1 ? undefined : a.f[cRet] };
  });
  if (cRet === -1) warnings.push('No "Retraction (cm)" column — retraction left at 0');
  const r = checkRows(raw, warnings, 'File');
  r.errors.unshift(...extra);
  if (extra.length) r.holes = [];

  // Meta for the new-case form.
  const all = [...byNeedle.values()].flat();
  const uniq = (c: number) => (c === -1 ? [] : [...new Set(all.map((s) => s.f[c]).filter(Boolean))]);
  const types = uniq(cType), acts = uniq(cAct).map(Number);
  const meta: PlanFileMeta = {};
  const name = [kv.get('Last Name'), kv.get('First Name'), kv.get('Middle Name')].filter(Boolean).join(' ').trim();
  if (name) meta.patientName = name;
  const pid = kv.get('Patient ID (Clinic)') || kv.get('Patient ID (Other)');
  if (pid) meta.patientId = pid;
  const cc = normCaseCode(kv.get('Case Code') ?? '');
  if (cc) meta.caseCode = cc;
  if (kv.get('Name')) meta.studyName = kv.get('Name');
  if (kv.get('Creation Date')) meta.studyDate = kv.get('Creation Date');
  if (types.length === 1) meta.sourceModel = types[0].replace(/^I-125\b/i, 'I125');
  else if (types.length > 1) warnings.push(`More than one source type in the file: ${types.join(', ')}`);
  const units = kv.get('Activity Units');
  if (acts.length === 1 && Number.isFinite(acts[0]) && (!units || /^u$/i.test(units))) meta.strengthU = acts[0];
  else if (acts.length > 1) warnings.push(`Seed activity differs between seeds (${acts.join(', ')}) — strength not filled in`);
  else if (units && !/^u$/i.test(units)) warnings.push(`Activity units are ${units}, not U — strength not filled in`);
  return { ...r, meta, kind: 'txt' };
}

/** "AMC-0075" / "AMC 75" / "RO-75" → "AMC-0075" ('' if not a case number). */
export function normCaseCode(s: string): string {
  const m = /^\s*(?:AMC|RO)[-_ ]?(\d{1,4})\s*$/i.exec(s);
  return m ? `AMC-${m[1].padStart(4, '0')}` : '';
}
/** Case code from a plan file name: "AMC-0075.txt", "RO-75.txt" → "AMC-0075". */
export function caseCodeFromPlanFileName(fileName: string): string {
  const m = /(?:^|[^A-Za-z])((?:AMC|RO)[-_ ]?\d{1,4})(?!\d)/i.exec(fileName.replace(/\.[^.]+$/, ''));
  return m ? normCaseCode(m[1]) : '';
}

/** Case code suggestion from the VariSeed study name: "20261130 US SIM(RE) (app)" → "20261130_US_SIMRE_app". */
export const caseCodeFromStudy = (name?: string) =>
  (name ?? '').replace(/[()]/g, '').trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 24);

/** Either VariSeed format, chosen by content. */
export const parsePlanFile = (text: string): CsvPlanResult => (isSourceLocationExport(text) ? parseSourceLocationTxt(text) : parsePlanCsv(text));
