import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { activeSlots, totals } from '../domain/actions';
import { caseCodeFromPlanFileName, parsePlanFile, type CsvPlanResult } from '../domain/csv';
import { buildCase, DEFAULT_EXTRAS, DEFAULT_SOURCE_MODEL, DEFAULT_STRENGTH_U, STRENGTH_RANGE_U, validateNewCase, type ExtraOrder, type PrePlanHole } from '../domain/demo';
import type { CaseState } from '../domain/types';
import { Modal } from './Modal';
import { PlanGrid, type Anchor } from './PlanGrid';

/** New cases start with this operator (user 2026-12-03); it can be changed in the ⋮ menu. */
const DEFAULT_OPERATOR = 'Physicist';
const DRAFT_KEY = 'ldr-needle-app:newcase-draft:v1';
/** New case codes start with this prefix, so only the serial is typed (user 2026-12-18). */
const CODE_PREFIX = 'AMC-';
/** No code yet: empty, or only the prefix. */
const codeBlank = (c: string) => !c.trim() || c.trim().toUpperCase() === CODE_PREFIX;
type Draft = { caseCode: string; patientName?: string; patientId?: string; holes: PrePlanHole[]; extras: ExtraOrder[]; qaSeeds: number; sourceModel: string; strength: string; importedFrom?: string };
/** Strength typed as text (decimal keypad); accepts 0.497 or 0,497. NaN when not a number. */
const parseStrength = (t: string) => (/^\s*\d*([.,]\d+)?\s*$/.test(t) && /\d/.test(t) ? Number(t.trim().replace(',', '.')) : NaN);
const SEEDS = [1, 2, 3, 4, 5];

const clampInt = (v: unknown, min: number, max: number, dflt: number) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt; };

/** − value + : numbers change only by buttons (no keyboard), so a field can never be empty or out of range. */
function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string }) {
  const v = clampInt(value, min, max, min);
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(Math.max(min, v - 1))} disabled={v <= min} aria-label={`${label} −`}>−</button>
      <output aria-live="polite">{v}</output>
      <button type="button" onClick={() => onChange(Math.min(max, v + 1))} disabled={v >= max} aria-label={`${label} +`}>+</button>
    </span>
  );
}

function loadDraft(current: CaseState): Draft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      const d = JSON.parse(raw) as Draft & { sourceStrengthU?: number };
      if (d && Array.isArray(d.holes) && Array.isArray(d.extras)) {
        // Older drafts stored a number and the old demo defaults; move them to the department defaults.
        const strength = d.strength ?? (d.sourceStrengthU === undefined || d.sourceStrengthU === 0.5 ? String(DEFAULT_STRENGTH_U) : String(d.sourceStrengthU));
        const sourceModel = !d.sourceModel || d.sourceModel === 'DEMO-I125' ? DEFAULT_SOURCE_MODEL : d.sourceModel;
        // Clamp numbers from older drafts (an emptied field was saved as 0 and broke the screen).
        const extras = d.extras.map((x) => ({ seedCount: clampInt(x.seedCount, 1, 6, 1), qty: clampInt(x.qty, 0, 30, 0) }));
        return { ...d, caseCode: d.caseCode.trim() ? d.caseCode : CODE_PREFIX, extras, qaSeeds: clampInt(d.qaSeeds, 0, 50, 5), strength, sourceModel };
      }
    }
  } catch { /* storage unavailable */ }
  return { caseCode: CODE_PREFIX, holes: [], extras: structuredClone(DEFAULT_EXTRAS), qaSeeds: current.qaSeeds?.count ?? 5, sourceModel: current.sourceModel && current.sourceModel !== 'DEMO-I125' ? current.sourceModel : DEFAULT_SOURCE_MODEL, strength: String(current.sourceStrengthU && current.sourceStrengthU !== 0.5 ? current.sourceStrengthU : DEFAULT_STRENGTH_U) };
}

/**
 * Register a new OR case from the pre-plan: tap template positions and choose seed counts; display numbers are assigned
 * upper-left → lower-right and needle # = display #. Extras continue the numbering in the order entered.
 */
export function NewCaseScreen({ current, onCreate, onCancel, onOpenSaved }: { current: CaseState; onCreate: (s: CaseState) => void; onCancel: () => void; onOpenSaved?: () => void }) {
  const [d, setD] = useState<Draft>(() => loadDraft(current));
  const [pop, setPop] = useState<{ hole: string; at: Anchor } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [csv, setCsv] = useState<{ name: string; r: CsvPlanResult } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Case code for a VariSeed file: "Case Code" line (from the PDF anonymizer), else the file name (AMC-0075.txt / RO-75.txt).
  const importCode = csv ? csv.r.meta?.caseCode || caseCodeFromPlanFileName(csv.name) : '';
  const readCsv = (f?: File) => {
    if (!f) return;
    f.text().then((text) => setCsv({ name: f.name, r: parsePlanFile(text) }), () => setCsv({ name: f.name, r: { rows: [], errors: ['Could not read the file'], warnings: [], holes: [] } }));
    if (fileRef.current) fileRef.current.value = '';
  };
  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* ignore */ }
  }, [d]);

  const preview = useMemo(() => buildCase({ caseCode: codeBlank(d.caseCode) ? 'NEW' : d.caseCode, holes: d.holes, importedFrom: d.importedFrom, extras: d.extras, qaSeeds: d.qaSeeds, sourceModel: d.sourceModel, sourceStrengthU: DEFAULT_STRENGTH_U }), [d]); // preview only; the real strength is validated below
  const slots = activeSlots(preview).sort((a, b) => a.displayNumber - b.displayNumber);
  const strengthU = parseStrength(d.strength);
  const strengthOk = strengthU >= STRENGTH_RANGE_U.min - 1e-9 && strengthU <= STRENGTH_RANGE_U.max + 1e-9;
  const input = { caseCode: d.caseCode, patientName: d.patientName, patientId: d.patientId, holes: d.holes, extras: d.extras, qaSeeds: d.qaSeeds, sourceModel: d.sourceModel, sourceStrengthU: strengthU, importedFrom: d.importedFrom };
  const errs = [...(codeBlank(d.caseCode) && d.caseCode.trim() ? [`Case code: ${CODE_PREFIX} 뒤에 일련번호를 입력하세요`] : []), ...validateNewCase(input)];
  const t = totals(preview);
  const byCount = SEEDS.map((k) => ({ k, n: d.holes.filter((h) => h.seedCount === k).length })).filter((x) => x.n);
  const preSeeds = d.holes.reduce((a, h) => a + h.seedCount, 0);
  const pre = d.holes.length;

  const setHole = (hole: string, seedCount?: number) => {
    setD((x) => {
      const exists = x.holes.some((h) => h.hole === hole);
      // Changing a seed count keeps the imported number/retraction; adding or deleting a position renumbers (VariSeed behaviour).
      if (seedCount && exists) return { ...x, holes: x.holes.map((h) => (h.hole === hole ? { ...h, seedCount } : h)) };
      const rest = x.holes.filter((h) => h.hole !== hole).map(({ displayNumber: _n, ...h }) => h);
      return { ...x, holes: seedCount ? [...rest, { hole, seedCount }] : rest };
    });
    setPop(null);
  };
  const updX = (i: number, patch: Partial<ExtraOrder>) => setD((x) => ({ ...x, extras: x.extras.map((e, k) => (k === i ? { ...e, ...patch } : e)) }));
  let next = pre;
  const extraPreview = d.extras.map((x) => {
    const from = next + 1;
    next += x.qty;
    return x.qty ? `#${from}${x.qty > 1 ? `–${next}` : ''}` : '—';
  });
  const curSeeds = pop ? d.holes.find((h) => h.hole === pop.hole)?.seedCount : undefined;
  const curNo = pop ? slots.find((s) => s.hole === pop.hole)?.displayNumber : undefined;

  return (
    <div className="grid-screen newcase">
      <section className="left">
        <PlanGrid state={preview} slots={slots} readOnly selectedHole={pop && !curSeeds ? pop.hole : undefined}
          selectedId={pop ? slots.find((s) => s.hole === pop.hole)?.id : undefined}
          onTapSlot={(id, at) => { const s = slots.find((x) => x.id === id); if (s) setPop({ hole: s.hole, at }); }}
          onTapHole={(hole, at) => setPop({ hole, at })} onDrop={() => {}} onViewChange={() => setPop(null)}>
          {pop && <SetupMenu at={pop.at} hole={pop.hole} no={curNo} seeds={curSeeds} onPick={(k) => setHole(pop.hole, k)} onDelete={() => setHole(pop.hole)} close={() => setPop(null)} />}
        </PlanGrid>
        <div className="muted small hint-line">VariSeed 파일(Source Location Export .txt 또는 CSV)을 불러오거나, pre-plan 위치를 탭하고 seed 수를 고르세요. 직접 입력 시 화면번호는 좌상→우하 순서로 자동 부여되고, needle 번호 = 화면번호입니다. 이미 넣은 위치를 다시 탭하면 seed 수 변경/삭제.</div>
      </section>
      <aside className="right">
        <div className="panel nc-form">
          <h3>새 케이스 등록</h3>
          <label className="nc-field">케이스 코드
            <input value={d.caseCode} maxLength={24} placeholder="예: AMC-0075" onFocus={(e) => { const el = e.currentTarget; requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length)); }} onChange={(e) => setD((x) => ({ ...x, caseCode: e.target.value }))} aria-label="Case code" />
          </label>
          <div className="muted small">영문/숫자/.-_ 만 허용.</div>
          <div className="nc-row nc-patient">
            <label className="nc-field">환자 이름<input value={d.patientName ?? ''} maxLength={40} onChange={(e) => setD((x) => ({ ...x, patientName: e.target.value }))} aria-label="Patient name" autoComplete="off" /></label>
            <label className="nc-field">환자 ID<input value={d.patientId ?? ''} maxLength={24} onChange={(e) => setD((x) => ({ ...x, patientId: e.target.value }))} aria-label="Patient ID" autoComplete="off" /></label>
          </div>
          <div className="muted small">환자 정보는 이 기기에만 저장되고 외부로 전송되지 않습니다(파일로 내보낼 때만 파일에 포함).</div>
          <div className="nc-row">
            <label className="nc-field">Source model<input value={d.sourceModel} onChange={(e) => setD((x) => ({ ...x, sourceModel: e.target.value }))} /></label>
            <label className="nc-field">Strength (U)<input type="text" inputMode="decimal" autoComplete="off" placeholder="0.497" title={`${STRENGTH_RANGE_U.min}–${STRENGTH_RANGE_U.max.toFixed(2)} U`} value={d.strength} aria-invalid={!strengthOk} className={strengthOk ? '' : 'bad'} onChange={(e) => setD((x) => ({ ...x, strength: e.target.value }))} aria-label="Source strength (U)" /></label>
            <div className="nc-field">QA seeds<Stepper value={d.qaSeeds} min={0} max={50} onChange={(v) => setD((x) => ({ ...x, qaSeeds: v }))} label="QA seeds" /></div>
          </div>
          {!strengthOk && <div className="nc-err small">Strength는 {STRENGTH_RANGE_U.min}–{STRENGTH_RANGE_U.max.toFixed(2)} U 범위의 숫자만 입력할 수 있습니다.</div>}
        </div>
        <div className="panel">
          <h3>Pre-plan: {pre} needles · {preSeeds} seeds</h3>
          <div className="nc-tiles">{byCount.length ? byCount.map((x) => <span key={x.k} className="nc-tile"><b>{x.k}</b> seed × {x.n}</span>) : <span className="muted small">아직 위치가 없습니다.</span>}</div>
          {d.importedFrom && <div className="muted small">VariSeed 파일: <b>{d.importedFrom}</b>{d.holes.some((h) => h.displayNumber === undefined) ? ' (위치 추가/삭제로 번호 재부여됨)' : ' · 파일의 needle 번호 유지'}</div>}
          <div className="row-flex">
            <button className="primary" onClick={() => fileRef.current?.click()}>📄 VariSeed 파일 불러오기</button>
            <input ref={fileRef} type="file" accept=".txt,.csv,text/plain,text/csv" hidden onChange={(e) => readCsv(e.target.files?.[0])} aria-label="VariSeed plan file" />
            {onOpenSaved && <button onClick={onOpenSaved}>📂 저장본(JSON) 열기</button>}
            <button className="danger" disabled={!pre} onClick={() => setD((x) => ({ ...x, holes: [], importedFrom: undefined }))}>위치 모두 지우기</button>
          </div>
        </div>
        <div className="panel">
          <h3>Extra 주문 (pre-plan 다음 번호, 입력 순서대로)</h3>
          <table className="tbl edit">
            <thead><tr><th>#</th><th>Seeds</th><th>개수</th><th>Needle 번호</th><th></th></tr></thead>
            <tbody>{d.extras.map((x, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td><Stepper value={x.seedCount} min={1} max={6} onChange={(v) => updX(i, { seedCount: v })} label={`Extra ${i + 1} seeds`} /></td>
                <td><Stepper value={x.qty} min={0} max={30} onChange={(v) => updX(i, { qty: v })} label={`Extra ${i + 1} quantity`} /></td>
                <td>{extraPreview[i]}</td>
                <td><button onClick={() => setD((y) => ({ ...y, extras: y.extras.filter((_, k) => k !== i) }))} aria-label={`Delete extra row ${i + 1}`}>✕</button></td>
              </tr>
            ))}</tbody>
          </table>
          <button onClick={() => setD((x) => ({ ...x, extras: [...x.extras, { seedCount: 1, qty: 1 }] }))}>+ Extra 행 추가</button>
        </div>
        <div className="panel">
          <div className="nc-total">총 {t.totalNeedles} needles · {t.totalImplantSeeds} implant seeds (+ QA {d.qaSeeds})</div>
          {errs.length > 0 && !codeBlank(d.caseCode) && <ul className="recon">{errs.map((e) => <li key={e} className="rk-IMPLANTED_ORPHAN">{e}</li>)}</ul>}
          <div className="row-flex">
            <button onClick={onCancel}>취소</button>
            <button className="primary" disabled={errs.length > 0} onClick={() => setConfirm(true)}>케이스 시작…</button>
          </div>
        </div>
      </aside>
      {csv && (
        <Modal title={`파일 검토: ${csv.name}`} tone={csv.r.errors.length ? 'warn' : undefined} onClose={() => setCsv(null)}
          actions={<><button onClick={() => setCsv(null)}>취소</button><button className="primary" disabled={csv.r.errors.length > 0} onClick={() => {
            const m = csv.r.meta ?? {};
            const code = importCode;
            // VariSeed file: case code AMC-xxxx, patient from Patient Info, extras back to 1-seed × 3 → 2-seed × 2.
            setD((x) => ({
              ...x, holes: csv.r.holes, importedFrom: csv.name, extras: structuredClone(DEFAULT_EXTRAS),
              ...(m.patientName ? { patientName: m.patientName } : {}),
              ...(m.patientId ? { patientId: m.patientId } : {}),
              ...(code ? { caseCode: code } : {}),
              ...(m.sourceModel ? { sourceModel: m.sourceModel } : {}),
              ...(m.strengthU !== undefined ? { strength: String(m.strengthU) } : {}),
            }));
            setCsv(null);
          }}>적용{pre ? ' (현재 위치 대체)' : ''}</button></>}>
          {csv.r.errors.length === 0
            ? <p>{csv.r.holes.length} needles · {csv.r.holes.reduce((a, h) => a + h.seedCount, 0)} seeds · {[...new Set(csv.r.holes.map((h) => h.seedCount))].sort().map((k) => `${k} seed × ${csv.r.holes.filter((h) => h.seedCount === k).length}`).join(', ')}. 파일의 Needle 번호를 화면번호·needle 번호로 그대로 씁니다. Extra는 #{csv.r.holes.length + 1}부터.</p>
            : <ul className="recon">{csv.r.errors.map((e) => <li key={e} className="rk-IMPLANTED_ORPHAN">{e}</li>)}</ul>}
          {csv.r.meta && csv.r.errors.length === 0 && (
            <p className="small">적용하면 채워지는 항목: {[
              csv.r.meta.patientName && <>환자 <b className="cb-patient">{csv.r.meta.patientName}</b></>,
              csv.r.meta.patientId && <>ID <b className="cb-patient">{csv.r.meta.patientId}</b></>,
              importCode && <>케이스 코드 <b>{importCode}</b></>,
              <>Extra <b>1 seed × {DEFAULT_EXTRAS.find((e) => e.seedCount === 1)?.qty ?? 0} → 2 seed × {DEFAULT_EXTRAS.find((e) => e.seedCount === 2)?.qty ?? 0}</b></>,
              csv.r.meta.sourceModel && <>Source <b>{csv.r.meta.sourceModel}</b></>,
              csv.r.meta.strengthU !== undefined && <>Strength <b>{csv.r.meta.strengthU} U</b></>,
            ].filter(Boolean).map((x, i) => <span key={i}>{i ? ' · ' : ''}{x}</span>)}</p>
          )}
          {csv.r.warnings.map((w) => <p key={w} className="muted small">⚠ {w}</p>)}
          {csv.r.rows.length > 0 && (
            <div className="csv-scroll">
              <table className="tbl">
                <thead><tr><th>Needle #</th><th>Hole</th><th>Seeds</th><th>Retraction (cm)</th><th></th></tr></thead>
                <tbody>{csv.r.rows.map((r) => (
                  <tr key={r.line} className={r.errors.length ? 'csv-bad' : ''}>
                    <td>{Number.isFinite(r.needle) ? r.needle : '?'}</td><td>{r.hole}</td><td>{Number.isFinite(r.seedCount) ? r.seedCount : '?'}</td><td>{r.retractionCm ?? '—'}</td>
                    <td>{r.errors.length ? `✗ ${r.errors.join('; ')}` : '✓'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Modal>
      )}
      {confirm && (
        <Modal title="새 케이스를 시작할까요?" tone="warn" onClose={() => setConfirm(false)}
          actions={<><button onClick={() => setConfirm(false)}>취소</button><button className="primary" onClick={() => {
            const s = buildCase({ ...input, caseCode: d.caseCode.trim(), operator: DEFAULT_OPERATOR });
            try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
            onCreate(s);
          }}>시작</button></>}>
          <p>현재 케이스 <b>{current.caseCode}</b>는 저장 목록(📂)에 저장된 뒤 닫힙니다.</p>
          <p>새 케이스 <b>{d.caseCode.trim()}</b>{d.patientName?.trim() || d.patientId?.trim() ? <> · 환자 <b>{d.patientName?.trim()}</b> {d.patientId?.trim() ? `(${d.patientId.trim()})` : ''}</> : null}: pre-plan {pre}개 위치(needle #1–{pre}), Extra {t.totalNeedles - pre}개, 총 {t.totalImplantSeeds} seeds. ① 계획 단계에서 시작합니다.</p>
        </Modal>
      )}
    </div>
  );
}

function SetupMenu({ at, hole, no, seeds, onPick, onDelete, close }: { at: Anchor; hole: string; no?: number; seeds?: number; onPick: (k: number) => void; onDelete: () => void; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.left + 18, top: at.top - 20 });
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const W = parent.clientWidth, H = parent.clientHeight, w = el.offsetWidth, h = el.offsetHeight;
    let left = at.left + 22;
    if (left + w > W - 6) left = Math.max(6, at.left - 22 - w);
    setPos({ left, top: Math.min(Math.max(6, at.top - 30), Math.max(6, H - h - 6)) });
  }, [at.left, at.top]);
  return (
    <div className="qmenu setup" ref={ref} style={{ left: pos.left, top: pos.top }} role="dialog" aria-label="Pre-plan position" onPointerDown={(e) => e.stopPropagation()}>
      <div className="qm-head"><span>{seeds ? <>화면 <b className="lg-plan">{no}</b> · <b>{hole}</b></> : <>새 위치 <b>{hole}</b></>}</span><button className="x" onClick={close} aria-label="Close menu">✕</button></div>
      <div className="qm-label">Seed 수</div>
      <div className="qm-seedbtns">
        {SEEDS.map((k) => (
          <button key={k} className={`qm-seedbtn ${seeds === k ? 'on' : ''}`} onClick={() => onPick(k)} aria-label={`${k} seed${k > 1 ? 's' : ''}`}>
            <span className="qs-n">{k}</span><span className="qs-left">seed{k > 1 ? 's' : ''}</span>
          </button>
        ))}
      </div>
      {seeds !== undefined && <div className="qm-row"><button className="danger" onClick={onDelete}>위치 삭제</button></div>}
    </div>
  );
}
