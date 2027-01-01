import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  addSlotWithNeedle, activeSlots, activeVersion, allocationCsv, assignNeedle, candidatesFor, createPlanVersion, diffVersions, lockPlan, markImplanted, markImplantedQuick, toggleAnchor, insertAnchor, pendingAnchors, misplacedAnchors, suggestAnchors, anchorSideFor, anchorAt, anchorSideLabel, movePosition, planSummary, implantQueue, setPhase,
  removePosition, replaceNeedle, setNeedleStatus, setPlanReviewed, swapAllocations, totals, undo, redo, callOutAfterHistory,
  type ReconItem, type RemoveDisposition, type SlotDraft,
} from './domain/actions';
import type { CaseState, DomainError, NeedleStatus, PhysicalNeedle, PlanSlot, Result } from './domain/types';
import { download } from './download';
import { useCaseStore } from './store';
import { Modal } from './ui/Modal';
import { useCaseFolder } from './folder';
import { auditText } from './auditText';
import { ReplayScreen } from './ui/Replay';
import { autoSave, caseDate, caseKey, isInLibrary, saveCase, stageLabel, stageOf } from './library';
import { CaseLibrary } from './ui/CaseLibrary';
import { PlanGrid, type Anchor, type DropTarget } from './ui/PlanGrid';
import { NewCaseScreen } from './ui/NewCaseScreen';
import { ConfirmFlow } from './ui/ConfirmFlow';
import { applyNeedleOrder, proposeTrayOrder, type ReorderItem } from './domain/actions';

/** OR adaptive edits: the operator may load a needle with a different seed count (slot count follows, flagged + audited). */
const A = { allowSeedChange: true };

// The single-file preview runs inside a sandboxed viewer where downloads and print are blocked.
const EMBED = import.meta.env.MODE === 'single';

type Tab = 'grid' | 'inventory' | 'review' | 'implant' | 'audit' | 'newcase' | 'library' | 'replay';
type Dlg =
  | { kind: 'error'; error: DomainError }
  | { kind: 'confirmAssign'; slotId: string; needleId: string }
  | { kind: 'confirmReplace'; slotId: string; needleId: string }
  | { kind: 'remove'; slotId: string }
  | { kind: 'implant'; slotId: string }
  | { kind: 'confirmSwap'; a: string; b: string }
  | { kind: 'signoff'; purpose: 'review' | 'lock' }
  | { kind: 'needle'; needleId: string }
  | { kind: 'recon'; items: ReconItem[]; label: string }
  | { kind: 'text'; title: string; text: string };

const STATUS_KO: Record<NeedleStatus, string> = {
  AVAILABLE: 'Available', RESERVED: 'Assigned', IMPLANTED: 'Implanted', QUARANTINED: 'Quarantined', DAMAGED: 'Damaged', DISCARDED: 'Discarded',
};

export default function App() {
  const { state, apply, persisted } = useCaseStore();
  // Keep the on-device library current: the case's 시술전 / 시술완료 copy follows every change (debounced).
  const { folder, choose, reconnect, forget, write, writeAllNow } = useCaseFolder();
  const writeRef = useRef(write);
  writeRef.current = write;
  // Every copy written to the library is also written to the chosen folder (when one is connected).
  // The built-in demo case is not auto-saved (keeps the clinical list and folder clean); 💾 still saves it.
  const save = (s: typeof state) => { if (s.audit[0]?.reason?.startsWith('Synthetic demo')) return; const w = autoSave(s); if (w && w.length) void writeRef.current(s, w); };
  const lastState = useRef(state);
  const justLoaded = useRef(false); // a saved copy was just opened: don't write it over another copy until it is changed
  useEffect(() => {
    const prev = lastState.current;
    lastState.current = state;
    if (justLoaded.current) { justLoaded.current = false; return; }
    // New case: store its Pre-plan copy right away, before any OR change.
    if (!isInLibrary(state)) save(state);
    // First implant: store the final pre-implant state right away (the debounce could otherwise skip it).
    if (prev !== state && caseKey(prev) === caseKey(state) && stageOf(prev) === 'pre' && stageOf(state) === 'post') save(prev);
    const t = window.setTimeout(() => save(state), 800);
    return () => window.clearTimeout(t);
  }, [state]);
  const [tab, setTab] = useState<Tab>('grid');
  const [selectedId, setSelectedId] = useState<string>();
  const [mode, setMode] = useState<'idle' | 'replace' | 'swap'>('idle');
  const [seedTab, setSeedTab] = useState(2);
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [toast, setToast] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [pop, setPop] = useState<{ target: DropTarget; at: Anchor } | null>(null);
  const [topUp, setTopUp] = useState<{ slotId: string; at: Anchor } | null>(null); // implant phase: move an added needle onto an implanted hole
  const toastTimer = useRef<number | undefined>(undefined);

  const version = activeVersion(state);
  const slots = useMemo(() => activeSlots(state).sort((a, b) => a.displayNumber - b.displayNumber), [state]);
  const selected = slots.find((s) => s.id === selectedId);
  const t = totals(state);
  const phase = state.phase ?? 'PLANNING';
  const queue = implantQueue(state);
  const firstPending = queue.find((x) => !x.implanted);
  // The needle the call-out panel is on: the next anchoring needle (Rt → Lt) first, then the selected / next pending one.
  const nextAnchor = pendingAnchors(state)[0];
  const callOutSlotId = (nextAnchor ? queue.find((x) => x.hole === nextAnchor.hole && !x.implanted) : undefined)?.id
    ?? (slots.find((x) => x.id === selectedId && !x.implanted) ?? firstPending)?.id;

  const [confirming, setConfirming] = useState(false);
  // 확정 → 시술: anchor check + tray-order offer first (ConfirmFlow); an incomplete plan or a wrong Rt/Lt anchor goes straight to the refusal.
  const startConfirm = () => (activeSlots(state).some((x) => !x.assignedPhysicalId) || ((state.anchors ?? []).length && !proposeTrayOrder(state).length) || misplacedAnchors(state).length ? switchPhase('IMPLANT') : setConfirming(true));
  const confirmWith = (items: ReorderItem[]) => {
    setConfirming(false);
    if (!items.length) return switchPhase('IMPLANT');
    const r = applyNeedleOrder(state, items);
    if (!r.ok) return void run(r);
    switchPhase('IMPLANT', r.state);
  };
  const switchPhase = (p: 'PLANNING' | 'IMPLANT', base: CaseState = state) => {
    const r = setPhase(base, p);
    if (run(r, p === 'IMPLANT' ? 'Final plan confirmed — implant call-out' : 'Back to planning')) {
      setPop(null);
      setMode('idle');
      setSelectedId(p === 'IMPLANT' && r.ok ? implantQueue(r.state).find((x) => !x.implanted)?.id : undefined);
    }
  };
  const implantAndNext = (slotId: string) => {
    const s = slots.find((x) => x.id === slotId)!;
    const r = markImplantedQuick(state, slotId);
    if (quick(r, '') && r.ok) {
      const q = implantQueue(r.state);
      const after = q.find((x) => !x.implanted && x.displayNumber > s.displayNumber) ?? q.find((x) => !x.implanted);
      setSelectedId(after?.id);
    }
  };

  // Pop-up messages and change blinking removed (user 2026-12-02); only warnings show (small, top). Undo/Redo in the toolbar.
  const [toastKind, setToastKind] = useState<'warn' | 'info'>('warn');
  const flash = (msg: string, kind: false | 'warn' | 'info' = false) => {
    if (!kind) return;
    setToastKind(kind);
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(undefined), 5000);
  };
  const seedNote = (before: CaseState, after: CaseState) => {
    const notes = activeSlots(after).flatMap((s) => {
      const b = before.slots.find((x) => x.id === s.id);
      return b && b.seedCount !== s.seedCount ? [`slot ${s.displayNumber}: ${b.seedCount}→${s.seedCount} seeds`] : [];
    });
    return notes.length ? `⚠ seed 수 변경 · ${notes.join(', ')}` : '';
  };
  /** Apply immediately (no dialog) — used by the quick menu and drag & drop. Undo is offered in the toast. */
  const quick = (r: Result, msg: string) => {
    void msg; // kept for the audit-style wording at call sites; no pop-up any more
    apply(r);
    setPop(null);
    if (!r.ok) setDlg({ kind: 'error', error: r.error });
    else {
      const warn = seedNote(state, r.state);
      if (warn) flash(warn, 'warn'); else setToast(undefined);
    }
    return r.ok;
  };
  const dropOn = (fromId: string, target: DropTarget) => {
    const from = slots.find((x) => x.id === fromId)!;
    if ('slotId' in target) {
      const to = slots.find((x) => x.id === target.slotId)!;
      if (to.implanted) { // seed top-up: move the added needle onto the implanted hole
        quick(movePosition(state, fromId, to.hole), `#${from.assignedPhysicalId} → ${to.hole} (이식된 위치 보충) · 화면번호 ${from.displayNumber} 유지`);
        setSelectedId(fromId);
        return;
      }
      quick(swapAllocations(state, fromId, target.slotId, undefined, A), to.assignedPhysicalId ? `Swapped #${from.assignedPhysicalId} ⇄ #${to.assignedPhysicalId}` : `Moved #${from.assignedPhysicalId} → slot ${to.displayNumber}`);
      setSelectedId(target.slotId);
    } else {
      const r = movePosition(state, fromId, target.hole);
      if (quick(r, `#${from.assignedPhysicalId} → ${target.hole} · 화면번호 갱신`) && r.ok) {
        // The move onto D, or to a side that already has an anchor, clears the anchor mark: say so.
        const lost = (state.anchors ?? []).find((a) => a.hole === from.hole && a.status === 'PLANNED');
        if (phase === 'PLANNING' && lost && !anchorAt(r.state, target.hole)) {
          const side = anchorSideFor(target.hole);
          flash(`⚠ ⚓${anchorSideLabel(lost.side)} 앵커 해제됨 (${from.hole} → ${target.hole}: ${side ? `${anchorSideLabel(side)} 쪽에 이미 앵커 있음` : 'D열은 앵커 불가'}) · 필요하면 다시 지정하세요`, 'warn');
        }
      }
    }
  };
  const run = (r: Result, okMsg?: string) => {
    apply(r);
    if (!r.ok) setDlg({ kind: 'error', error: r.error });
    else {
      setDlg(null);
      if (okMsg) flash(okMsg);
    }
    return r.ok;
  };

  /** Undo / Redo: when an implant record changes, the call-out follows it. */
  const stepHistory = (r: Result) => {
    if (run(r) && r.ok) {
      const id = callOutAfterHistory(state, r.state);
      if (id) setSelectedId(id);
    }
    setToast(undefined);
  };

  const tapSlot = (id: string, at?: Anchor) => {
    const s = slots.find((x) => x.id === id);
    if (!s) return;
    setTopUp(null);
    if (mode === 'swap' && selectedId && id !== selectedId) {
      setDlg({ kind: 'confirmSwap', a: selectedId, b: id });
      return;
    }
    setMode('idle');
    if (s.implanted) { setPop(at ? { target: { hole: s.hole }, at } : null); return; } // implanted: offer an extra needle at the same hole
    if (phase === 'IMPLANT') { setPop(null); setSelectedId(id); setTopUp(s.addedInOr && at ? { slotId: id, at } : null); return; }
    setPop(at ? { target: { slotId: id }, at } : null);
    setSelectedId(id); // re-tap keeps selection (deselect with ✕) — avoids accidental toggles on touch
    setSeedTab(s.seedCount);
  };

  const tapNeedle = (n: PhysicalNeedle) => {
    if (selected && mode === 'replace') {
      const r = replaceNeedle(state, selected.id, n.id, undefined, undefined, A); // dry run — validation only
      if (!r.ok) setDlg({ kind: 'error', error: r.error });
      else setDlg({ kind: 'confirmReplace', slotId: selected.id, needleId: n.id });
      return;
    }
    if (selected && !selected.assignedPhysicalId && !selected.implanted) {
      const r = assignNeedle(state, selected.id, n.id, undefined, A); // dry run
      if (!r.ok) setDlg({ kind: 'error', error: r.error });
      else setDlg({ kind: 'confirmAssign', slotId: selected.id, needleId: n.id });
      return;
    }
    setDlg({ kind: 'needle', needleId: n.id });
  };

  const counts = (
    <div className="counts">
      <span className="c-av">Avail {t.needles.AVAILABLE}</span>
      <span className="c-rs">Assigned {t.needles.RESERVED}</span>
      <span className="c-im">Implanted {t.needles.IMPLANTED}</span>
      <span className={t.reconciles ? 'c-ok' : 'c-bad'}>{t.reconciles ? `✓ ${t.totalImplantSeeds} seeds reconcile` : '✗ totals do not reconcile'}</span>
    </div>
  );

  return (
    <div className="app">
      <div className="case-bar" title="Prototype — not validated for clinical use">
        <span className="cb-side" />
        <span className="cb-title"><b>{state.caseCode}</b>{state.patient && (state.patient.name || state.patient.id) ? <> · <span className="cb-patient">{state.patient.name}{state.patient.id ? ` (${state.patient.id})` : ''}</span></> : null} · {caseDate(state)}</span>
        <span className="cb-side cb-right">
          {folder.set && !folder.connected && <button className="cb-folder" data-folder-btn onClick={() => void reconnect()} title={`저장 폴더 ${folder.name} 다시 연결`}>📁 폴더 연결</button>}
          <div className="kebab">
            <button aria-label="More" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>⋮</button>
            {menuOpen && (
              <>
                <div className="kebab-backdrop" onPointerDown={() => setMenuOpen(false)} />
                <div className="kebab-menu" role="menu">
                  <div className="km-info">Case <b>{state.caseCode}</b> · {version.label}</div>
                  <div className="km-info muted small">Prototype · not validated for clinical use · 버전 {__BUILD_TIME__}</div>
                  <div className="km-info">{counts}</div>
                  <label className="km-op">환자 이름 <input value={state.patient?.name ?? ''} maxLength={40} autoComplete="off" onChange={(e) => apply({ ok: true, state: { ...state, patient: { name: e.target.value, id: state.patient?.id ?? '' } } })} /></label>
                  <label className="km-op">환자 ID <input value={state.patient?.id ?? ''} maxLength={24} autoComplete="off" onChange={(e) => apply({ ok: true, state: { ...state, patient: { name: state.patient?.name ?? '', id: e.target.value } } })} /></label>
                  <label className="km-op">Operator <input value={state.operator} onChange={(e) => apply({ ok: true, state: { ...state, operator: e.target.value } })} /></label>
                  {([['grid', 'Plan Grid'], ['inventory', 'Case & Inventory'], ['implant', 'Implant Log / Export'], ['audit', `Audit log (${state.audit.length})`]] as [Tab, string][]).map(([k, label]) => (
                    <button key={k} role="menuitem" className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setMenuOpen(false); }}>{label}</button>
                  ))}
                  <button role="menuitem" onClick={() => { setMenuOpen(false); if (saveCase(state)) void write(state, [stageOf(state)]); flash(isInLibrary(state) ? `💾 ${stageLabel(stageOf(state))} 저장본을 이 기기에 저장 (파일은 📂에서 내보내기)` : '⚠ 저장 공간이 부족해 저장하지 못했습니다.', 'info'); }}>💾 이 기기에 저장 ({stageLabel(stageOf(state))})</button>
                <button role="menuitem" className={tab === 'library' ? 'on' : ''} onClick={() => { setTab('library'); setMenuOpen(false); }}>📂 저장된 케이스 · 파일 내보내기</button>
                <button role="menuitem" className={`km-new ${tab === 'newcase' ? 'on' : ''}`} onClick={() => { setTab('newcase'); setMenuOpen(false); }}>＋ 새 케이스 등록</button>
                <button role="menuitem" onClick={() => { setMenuOpen(false); location.href = './anonymize.html'; }}>📄 소스 주문 PDF 익명화</button>
                </div>
              </>
            )}
          </div>
        </span>
      </div>
      {/* One compact toolbar: phase + undo/redo + ⋮ menu (everything else lives in the menu) */}
      <div className={`toolbar ph-${phase}`}>
        {tab !== 'grid' && <button onClick={() => setTab('grid')} aria-label="Back to plan grid">◀ Grid</button>}
        {tab === 'newcase' ? <><span className="tb-title">새 케이스 등록</span><span className="tb-spacer" /></> : (<>
        <div className="ph-steps" role="group" aria-label="OR phase">
          <span className={phase === 'PLANNING' ? 'on' : ''}>① 계획</span>
          <span className="arrow">→</span>
          <span className={phase === 'IMPLANT' ? 'on' : ''}>② 시술</span>
        </div>
        {phase === 'PLANNING'
          ? <button className="primary" onClick={startConfirm}><span className="tb-lbl">최종 플랜 </span>확정 → 시술</button>
          : <button onClick={() => switchPhase('PLANNING')}>← 계획<span className="tb-lbl"> 수정</span></button>}
        <span className="tb-spacer" />
        <span className={`tb-chip ${t.reconciles ? 'c-ok' : 'c-bad'}`} title="Implant seed totals">{t.reconciles ? `✓ ${t.totalImplantSeeds}` : '✗ totals'}</span>
        <button onClick={() => stepHistory(undo(state))} disabled={!state.undoStack.length} title={state.undoStack.at(-1)?.action} aria-label="Undo">↶<span className="tb-lbl"> Undo</span></button>
        <button onClick={() => stepHistory(redo(state))} disabled={!state.redoStack?.length} title={state.redoStack?.at(-1)?.action} aria-label="Redo">↷<span className="tb-lbl"> Redo</span></button>
        </>)}
      </div>

      <main className="main">
        {tab === 'grid' && (
          <div className="grid-screen">
            <section className="left">
              <PlanGrid state={state} slots={slots} selectedId={phase === 'IMPLANT' ? callOutSlotId : selectedId} currentId={phase === 'IMPLANT' ? callOutSlotId : undefined} selectedHole={pop && 'hole' in pop.target ? pop.target.hole : undefined}
                swapFromId={mode === 'swap' ? selectedId : undefined} onTapSlot={tapSlot} readOnly={phase === 'IMPLANT'}
                showAnchors
                onTapHole={(hole, at) => { setTopUp(null); setMode('idle'); setSelectedId(undefined); setPop({ target: { hole }, at }); }}
                onDrop={(f, t) => { setTopUp(null); dropOn(f, t); }} onViewChange={() => { setPop(null); setTopUp(null); }}>
                {topUp && phase === 'IMPLANT' && <TopUpMenu state={state} slotId={topUp.slotId} at={topUp.at} close={() => setTopUp(null)}
                  onMove={(hole) => { const s = slots.find((x) => x.id === topUp.slotId)!; setTopUp(null); quick(movePosition(state, s.id, hole), `#${s.assignedPhysicalId} → ${hole} (이식된 위치 보충) · 화면번호 ${s.displayNumber} 유지`); }} />}
                {pop && <QuickMenu state={state} target={pop.target} at={pop.at} close={() => setPop(null)}
                  onAnchor={(hole) => { const side = anchorAt(state, hole)?.side ?? anchorSideFor(hole)!; quick(toggleAnchor(state, hole), (state.anchors ?? []).some((a) => a.hole === hole) ? `⚓ ${anchorSideLabel(side)} 앵커링 해제 (${hole})` : `⚓ ${anchorSideLabel(side)} 앵커링 니들 → ${hole}`); }}
                  onRemove={(slotId, id) => { if (quick(removePosition(state, slotId), id ? `Removed position (#${id} → Available) · numbers updated` : 'Position removed · numbers updated')) setSelectedId(undefined); }}
                  onPick={(n) => {
                    if ('hole' in pop.target) {
                      const hole = pop.target.hole;
                      const r = addSlotWithNeedle(state, hole, n.id);
                      if (quick(r, `Added #${n.id} at ${hole} · numbers updated`) && r.ok && phase === 'IMPLANT') {
                        setSelectedId(activeSlots(r.state).find((x) => x.assignedPhysicalId === n.id)?.id); // call-out jumps to the new needle
                      }
                      return;
                    }
                    const s = slots.find((x) => x.id === (pop.target as { slotId: string }).slotId)!;
                    if (s.assignedPhysicalId) quick(replaceNeedle(state, s.id, n.id, 'RETURN_TO_AVAILABLE', undefined, A), `Slot ${s.displayNumber}: #${s.assignedPhysicalId} → #${n.id}`);
                    else quick(assignNeedle(state, s.id, n.id, undefined, A), `Slot ${s.displayNumber}: #${n.id}`);
                  }}
                  onImplant={(slotId) => { const s = slots.find((x) => x.id === slotId)!; quick(markImplantedQuick(state, slotId), `#${s.assignedPhysicalId} implanted at ${s.hole}`); }}
                />}
              </PlanGrid>
              {phase === 'IMPLANT' ? <div className="muted small hint-line">시술 단계: 플랜이 고정되어 있습니다. 원을 누르면 호출 위치로 이동합니다. 남은 needle을 추가 삽입하려면 빈 <b>+</b>를 누르세요(추가하면 화면번호가 위치 순서대로 다시 매겨집니다). 이식된 위치에 보충할 때는 빈 <b>+</b>에 먼저 추가한 뒤 그 니들을 이식된 원 위로 끌어 옮기세요(옮겨도 번호 유지).</div> : <div className="muted small hint-line">Tap a needle for Remove / Replace. Drag a needle onto another needle to swap, or onto an empty <b>+</b> to move it (display numbers update by position). Tap an empty <b>+</b> to add a needle there.</div>}
              {mode === 'swap' && <div className="mode-hint">Swap mode: tap the second allocated slot. <button onClick={() => setMode('idle')}>Cancel</button></div>}
            </section>
            <aside className="right">
              {phase === 'IMPLANT' ? (<>
                <CallOut state={state} queue={queue} current={slots.find((x) => x.id === selectedId) ?? firstPending}
                  onGo={(id) => setSelectedId(id)} onImplant={implantAndNext}
                  onAnchored={(side) => quick(insertAnchor(state, side), '')}
                />
                <SeedSummaryPanel state={state} />
              </>) : (<>
              <SeedSummaryPanel state={state} />
              <SlotPanel
                slot={selected}
                state={state}
                mode={mode}
                onRemove={() => selected && setDlg({ kind: 'remove', slotId: selected.id })}
                onReplace={() => setMode(mode === 'replace' ? 'idle' : 'replace')}
                onSwap={() => setMode(mode === 'swap' ? 'idle' : 'swap')}
                onImplant={() => selected && quick(markImplantedQuick(state, selected.id), `#${selected.assignedPhysicalId} implanted at ${selected.hole}`)}
                onClose={() => { setSelectedId(undefined); setMode('idle'); }}
              />
              <InventoryPanel state={state} seedTab={seedTab} setSeedTab={setSeedTab} slot={selected} mode={mode} onTap={tapNeedle} />
              </>)}
            </aside>
          </div>
        )}
        {tab === 'inventory' && <InventoryScreen state={state} onNeedle={(id) => setDlg({ kind: 'needle', needleId: id })} onNewCase={() => setTab('newcase')} persisted={persisted} />}
        {tab === 'newcase' && <NewCaseScreen current={state} onCancel={() => setTab('grid')} onOpenSaved={() => setTab('library')} onCreate={(s) => { save(state); apply({ ok: true, state: s }); setSelectedId(undefined); setPop(null); setMode('idle'); setTab('grid'); flash(`새 케이스 ${s.caseCode} 시작`); }} />}
        {tab === 'review' && (
          <ReviewScreen
            state={state}
            onCreate={(drafts, label, reason) => {
              const r = createPlanVersion(state, drafts, label, reason);
              apply(r);
              if (!r.ok) setDlg({ kind: 'error', error: r.error });
              else { setSelectedId(undefined); setDlg({ kind: 'recon', items: r.recon ?? [], label }); }
            }}
            onReview={() => setDlg({ kind: 'signoff', purpose: 'review' })}
          />
        )}
        {tab === 'implant' && <ImplantLog state={state} onText={(title, text) => setDlg({ kind: 'text', title, text })} />}
        {tab === 'audit' && <AuditScreen state={state} onReplay={() => setTab('replay')} />}
        {tab === 'replay' && <ReplayScreen state={state} onClose={() => setTab('audit')} />}
        {tab === 'library' && <CaseLibrary current={state} onClose={() => setTab('grid')} folder={folder} onChooseFolder={choose} onReconnect={reconnect} onForgetFolder={forget} onWriteAll={writeAllNow}
          onLoad={(s) => { save(state); justLoaded.current = true; apply({ ok: true, state: s }); setSelectedId(undefined); setPop(null); setTopUp(null); setMode('idle'); setTab('grid'); flash(`📂 케이스 ${s.caseCode} 불러옴`, 'info'); }} />}
      </main>


      {toast && <div className={`toast ${toastKind}`} role="status" onClick={() => setToast(undefined)}>{toast}</div>}
      {confirming && <ConfirmFlow state={state} onCancel={() => setConfirming(false)} onConfirm={confirmWith} />}
      {dlg && <Dialogs key={JSON.stringify(dlg)} dlg={dlg} state={state} close={() => setDlg(null)} run={run} onDone={() => setMode('idle')} />}
    </div>
  );
}

/** Case date = when the case was registered (first audit event), local date. */

/** Touch: the click that follows the opening tap would land on whatever control appears under the finger
 * (e.g. the anchor checkbox). Menus ignore input for a short moment after opening. */
function useArmed(ms = 350) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setArmed(true), ms); return () => window.clearTimeout(t); }, [ms]);
  return armed;
}

// ------------------------------------------------------------------ Seed top-up menu (implant phase, needle added in the OR)

function TopUpMenu({ state, slotId, at, close, onMove }: { state: CaseState; slotId: string; at: Anchor; close: () => void; onMove: (hole: string) => void }) {
  const armed = useArmed();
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
  const act = activeSlots(state);
  const slot = act.find((x) => x.id === slotId);
  const holes = [...new Set(act.filter((x) => x.implanted).map((x) => x.hole))]
    .filter((h) => h !== slot?.hole && act.filter((x) => x.hole === h).every((x) => x.implanted))
    .map((h) => ({ h, n: Math.min(...act.filter((x) => x.hole === h).map((x) => x.displayNumber)) }))
    .sort((a, b) => a.n - b.n);
  const [hole, setHole] = useState(holes[0]?.h ?? '');
  if (!slot || slot.implanted) return null;
  return (
    <div className="qmenu" ref={ref} style={{ left: pos.left, top: pos.top, pointerEvents: armed ? undefined : 'none' }} role="dialog" aria-label="Seed top-up" onPointerDown={(e) => e.stopPropagation()}>
      <div className="qm-head"><span>화면 <b className="lg-plan">{slot.displayNumber}</b> · #{slot.assignedPhysicalId} · {slot.hole}</span><button className="x" onClick={close} aria-label="Close menu">✕</button></div>
      <div className="qm-label">이식된 위치로 옮겨 보충 (화면번호 {slot.displayNumber} 유지)</div>
      {holes.length ? (
        <div className="qm-row">
          <select aria-label="Implanted hole" value={hole} onChange={(e) => setHole(e.target.value)}>
            {holes.map((x) => <option key={x.h} value={x.h}>{x.h} (화면 {x.n})</option>)}
          </select>
          <button className="primary" disabled={!hole} onClick={() => onMove(hole)}>옮기기</button>
        </div>
      ) : <div className="muted small">아직 모두 이식된 위치가 없습니다.</div>}
      <div className="muted small">원을 이식된 원 위로 끌어 놓아도 됩니다.</div>
    </div>
  );
}

// ------------------------------------------------------------------ Quick menu (popover beside the tapped position)

function QuickMenu({ state, target, at, close, onRemove, onPick, onImplant, onAnchor }: {
  state: CaseState; target: DropTarget; at: Anchor; close: () => void;
  onRemove: (slotId: string, needleId?: string) => void; onPick: (n: PhysicalNeedle) => void; onImplant: (slotId: string) => void;
  onAnchor: (hole: string) => void;
}) {
  const armed = useArmed();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.left + 18, top: at.top - 20 });
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const W = parent.clientWidth, H = parent.clientHeight, w = el.offsetWidth, h = el.offsetHeight;
    let left = at.left + 22;
    if (left + w > W - 6) left = Math.max(6, at.left - 22 - w); // flip to the left side of the needle
    const top = Math.min(Math.max(6, at.top - 30), Math.max(6, H - h - 6));
    setPos({ left, top });
  }, [at.left, at.top]);
  const slot = 'slotId' in target ? state.slots.find((s) => s.id === target.slotId) : undefined;
  const needle = slot?.assignedPhysicalId ? state.needles[slot.assignedPhysicalId] : undefined;
  const avail = Object.values(state.needles).filter((n) => n.status === 'AVAILABLE').sort((a, b) => Number(a.id) - Number(b.id));
  const groups = [...new Set(avail.map((n) => n.seedCount))].sort();
  const atHole = 'hole' in target ? state.slots.filter((s) => s.planVersionId === state.activeVersionId && s.hole === target.hole) : [];
  const title = !slot && atHole.length ? <>Extra needle at <b>{(target as { hole: string }).hole}</b> <span className="muted small">(implanted here: {atHole.map((s) => `#${s.assignedPhysicalId}`).join(', ')})</span></> : slot ? <>Slot <b className="lg-plan">{slot.displayNumber}</b> · {slot.hole} · <b className="lg-seed">{slot.seedCount}</b> seed{slot.seedCount > 1 ? 's' : ''}{needle ? <> · <b>#{needle.id}</b></> : ''}</> : <>New position <b>{(target as { hole: string }).hole}</b></>;
  return (
    <div className="qmenu" ref={ref} style={{ left: pos.left, top: pos.top, pointerEvents: armed ? undefined : 'none' }} role="dialog" aria-label="Needle actions" onPointerDown={(e) => e.stopPropagation()}>
      <div className="qm-head"><span>{title}</span><button className="x" onClick={close} aria-label="Close menu">✕</button></div>
      {slot?.implanted ? <div className="locked-note">🔒 Implanted — locked.</div> : (
        <>
          {slot && needle && (
            <div className="qm-row">
              <button className="danger" onClick={() => onRemove(slot.id, needle.id)}>Remove #{needle.id}</button>
              <button onClick={() => onImplant(slot.id)}>Implanted</button>
            </div>
          )}
          {slot && !needle && <div className="qm-row"><button className="danger" onClick={() => onRemove(slot.id)}>Delete position</button></div>}
          {slot && (state.phase ?? 'PLANNING') === 'PLANNING' && (() => {
            const side = anchorSideFor(slot.hole);
            const on = (state.anchors ?? []).some((a) => a.hole === slot.hole);
            const rec = suggestAnchors(state).some((a) => a.hole === slot.hole);
            const other = side ? (state.anchors ?? []).find((a) => a.side === side && a.hole !== slot.hole) : undefined;
            return (
              <div className="qm-anchor" role="group" aria-label="Anchoring needle">
                {side || on ? (
                  <label className={on ? 'on' : ''}>
                    <input type="checkbox" checked={on} onChange={() => onAnchor(slot.hole)} /> ⚓ 앵커링 니들 ({side ? anchorSideLabel(side) : 'D열 불가 · 해제하세요'}){rec ? <span className="muted small"> 추천</span> : null}
                  </label>
                ) : <span className="muted small">⚓ D열(중앙)은 Rt/Lt 앵커로 지정할 수 없습니다.</span>}
                {side && !on && other && <span className="muted small">현재 {anchorSideLabel(side)} 앵커 {other.hole} → 이 위치로 바뀝니다</span>}
              </div>
            );
          })()}
          <div className="qm-label">{slot ? (needle ? 'Replace with' : 'Load') : atHole.length ? 'Add extra needle at this implanted position' : 'Add needle here'} — choose seed count (lowest available number is used)</div>
          {avail.length === 0 && <div className="muted small">No available needles.</div>}
          <div className="qm-seedbtns">
            {[1, 2, 3, ...groups.filter((g) => g > 3)].map((g) => {
              const first = avail.find((n) => n.seedCount === g);
              const left = avail.filter((n) => n.seedCount === g).length;
              return (
                <button key={g} className={`qm-seedbtn ${slot && g !== slot.seedCount ? 'diff' : ''}`} disabled={!first} onClick={() => first && onPick(first)}
                  aria-label={`${g} seed${g > 1 ? 's' : ''}${first ? `, uses needle ${first.id}` : ', none available'}`}>
                  <span className="qs-n">{g} seed{g > 1 ? 's' : ''}</span>
                  <span className="qs-id">{first ? `#${first.id}` : 'none'}</span>
                  <span className="qs-left">{left} left</span>
                </button>
              );
            })}
          </div>
          {slot && groups.some((g) => g !== slot.seedCount) && <div className="muted small">Different seed count changes this slot's count (flagged). It must match the adaptive plan in VariSeed.</div>}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Planning summary & implant call-out

function SeedSummaryPanel({ state }: { state: CaseState }) {
  const sum = planSummary(state);
  return (
    <div className="panel summary">
      <div className="sum-head">플랜 <b>{sum.positions}</b> needles · <b>{sum.seeds}</b> seeds</div>
      <div className="sum-tiles">
        {sum.bySeed.filter((b) => b.positions || b.available.length || b.seedCount <= 3).map((b) => (
          <div key={b.seedCount} className={`sum-tile ${b.available.length === 0 ? 'zero' : ''}`}>
            <div className="st-k">{b.seedCount} seed</div>
            <div className="st-left"><b>{b.available.length}</b><span> 남음</span></div>
            <div className="st-ids">{b.available.length ? b.available.map((i) => `#${i}`).join(' ') : '—'}</div>
            <div className="st-pos">플랜 {b.positions}개 위치</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CallOut({ state, queue, current, onGo, onImplant, onAnchored }: { state: CaseState; queue: PlanSlot[]; current?: PlanSlot; onGo: (id: string) => void; onImplant: (id: string) => void; onAnchored: (side: 'L' | 'R') => void }) {
  const done = queue.filter((x) => x.implanted).length;
  // Step 1: anchoring needles first, Rt → Lt ("Anchored" button). Step 2: display order from 1.
  const pend = pendingAnchors(state);
  if (pend.length) {
    const a = pend[0];
    const at = queue.find((x) => x.hole === a.hole && !x.implanted);
    const total = (state.anchors ?? []).length;
    return (
      <div className="panel callout" aria-live="polite">
        <div className="co-progress">⚓ 앵커링 {total - pend.length + 1} / {total} · 그다음 화면번호 1번부터 이식</div>
        <div className="co-line"><span className="co-label">화면번호</span><span className="co-dn">{at?.displayNumber ?? '—'}</span><span className="co-anchor-badge">⚓ {anchorSideLabel(a.side)} 앵커</span></div>
        <div className="co-line"><span className="co-label">Needle 번호</span><span className="co-needle">{at?.assignedPhysicalId ?? '—'}</span></div>
        <div className="co-line"><span className="co-label">Hole 위치</span><span className="co-hole">{a.hole}</span></div>
        {at && <div className="co-seeds">{at.seedCount} seed{at.seedCount > 1 ? 's' : ''}</div>}
        <div className="co-actions" style={{ gridTemplateColumns: '1fr' }}>
          <button className="btn-anchor big-btn" onClick={() => onAnchored(a.side)}>⚓ Anchored ✓ 다음</button>
        </div>
        <div className="co-next">
          <div className="muted small">다음 순서</div>
          {pend.slice(1).map((x) => { const sl = queue.find((q) => q.hole === x.hole && !q.implanted); return (
            <div key={x.side} className="co-row"><span className="lg-plan">⚓</span><span>#{sl?.assignedPhysicalId}</span><span>{x.hole} ⚓{anchorSideLabel(x.side)}</span><span className="muted">{sl?.seedCount}s</span></div>); })}
          {queue.filter((x) => !x.implanted).slice(0, 4 - pend.length + 1).map((x) => (
            <div key={x.id} className="co-row"><span className="lg-plan">{x.displayNumber}</span><span>#{x.assignedPhysicalId}</span><span>{x.hole}</span><span className="muted">{x.seedCount}s</span></div>
          ))}
        </div>
        <div className="muted small">Rt/Lt는 환자 기준(화면 왼쪽 = 환자 Rt). 앵커링 니들은 계획 단계에서 니들을 눌러 지정합니다.</div>
      </div>
    );
  }
  if (!current) {
    const t = totals(state);
    const leftInNeedles = t.totalImplantSeeds - t.seeds.IMPLANTED;
    return (
      <div className="panel callout">
        <div className="co-done">✓ 전체 {queue.length}개 이식 완료</div>
        <div className="co-final">
          <div><span className="co-cell"><span className="co-k">사용 니들</span><b>{t.needles.IMPLANTED}</b></span><span className="co-op">+</span><span className="co-cell"><span className="co-k">남은 니들</span><b>{t.totalNeedles - t.needles.IMPLANTED}</b></span><span className="co-op">=</span><span className="co-cell"><span className="co-k">총 니들</span><b>{t.totalNeedles}</b></span></div>
          <div><span className="co-cell"><span className="co-k">사용 시드</span><b>{t.seeds.IMPLANTED}</b></span><span className="co-op">+</span><span className="co-cell"><span className="co-k">남은 시드</span><b>{leftInNeedles + t.qaSeeds}</b></span><span className="co-op">=</span><span className="co-cell"><span className="co-k">총 시드</span><b>{t.totalSources}</b></span></div>
          <div className="muted small">남은 시드·총 시드는 QA 시드 {t.qaSeeds}개 포함</div>
        </div>
      </div>
    );
  }
  const i = queue.findIndex((x) => x.id === current.id);
  const prev = queue[i - 1];
  const nxt = queue[i + 1];
  const upcoming = queue.slice(i + 1).filter((x) => !x.implanted).slice(0, 4);
  const inserted = (h: string) => anchorAt(state, h)?.status === 'INSERTED';
  const anchorHere = !current.implanted && inserted(current.hole) ? anchorAt(state, current.hole) : undefined;
  return (
    <div className="panel callout" aria-live="polite">
      <div className="co-progress">{done} / {queue.length} 이식 완료</div>
      <div className="co-line"><span className="co-label">화면번호</span><span className="co-dn">{current.displayNumber}</span>{anchorHere && <span className="co-anchor-badge">⚓ {anchorSideLabel(anchorHere.side)} 앵커</span>}</div>
      <div className="co-line"><span className="co-label">Needle 번호</span><span className="co-needle">{current.assignedPhysicalId ?? '—'}</span></div>
      <div className="co-line"><span className="co-label">Hole 위치</span><span className="co-hole">{current.hole}</span></div>
      <div className="co-seeds">{current.seedCount} seed{current.seedCount > 1 ? 's' : ''}{current.implanted ? ' · 🔒 이식됨' : ''}</div>
      <div className="co-actions">
        <button onClick={() => prev && onGo(prev.id)} disabled={!prev} aria-label="Previous position">◀</button>
        <button className="primary big-btn" disabled={current.implanted || !current.assignedPhysicalId} onClick={() => onImplant(current.id)}>Implanted ✓ 다음</button>
        <button onClick={() => nxt && onGo(nxt.id)} disabled={!nxt} aria-label="Next position">▶</button>
      </div>
      {upcoming.length > 0 && (
        <div className="co-next">
          <div className="muted small">다음 순서</div>
          {upcoming.map((x) => (
            <button key={x.id} className="co-row" onClick={() => onGo(x.id)}>
              <span className="lg-plan">{x.displayNumber}</span><span>#{x.assignedPhysicalId}</span><span>{x.hole}{inserted(x.hole) ? ` ⚓${anchorSideLabel(anchorAt(state, x.hole)!.side)}` : ''}</span><span className="muted">{x.seedCount}s</span>
            </button>
          ))}
        </div>
      )}
      <div className="muted small">{state.caseCode} · 이식 기록은 Undo로 되돌릴 수 있습니다.</div>
    </div>
  );
}

// ------------------------------------------------------------------ Panels

function SlotPanel({ slot, state, mode, onRemove, onReplace, onSwap, onImplant, onClose }: {
  slot?: PlanSlot; state: CaseState; mode: string; onRemove: () => void; onReplace: () => void; onSwap: () => void; onImplant: () => void; onClose: () => void;
}) {
  if (!slot) return <div className="panel slot-panel empty-hint">Tap a needle target on the grid. Empty target → choose a needle below. Allocated target → Remove / Replace / Swap / Mark implanted.</div>;
  const n = slot.assignedPhysicalId ? state.needles[slot.assignedPhysicalId] : undefined;
  return (
    <div className="panel slot-panel">
      <div className="sp-head">
        <div>
          <div className="sp-title">Plan slot <b className="lg-plan">{slot.displayNumber}</b> · hole <b>{slot.hole}</b></div>
          <div className="muted">Requires <b className="lg-seed">{slot.seedCount}</b> seed(s) · spacing [{slot.spacingMm?.join(', ') || '—'}] mm · offsets [{slot.offsetsMm?.join(', ')}] mm</div>
        </div>
        <button className="x" onClick={onClose} aria-label="Deselect">✕</button>
      </div>
      <div className="sp-needle">{n ? <>Needle <b className="big">#{n.id}</b> <span className={`badge ns-${n.status}`}>{STATUS_KO[n.status]}</span></> : <span className="muted">Unallocated — pick a {slot.seedCount}-seed needle below</span>}</div>
      {!n && !slot.implanted && <div className="sp-actions"><button onClick={onRemove}>Remove position…</button></div>}
      {n && !slot.implanted && (
        <div className="sp-actions">
          <button onClick={onRemove}>Remove position…</button>
          <button className={mode === 'replace' ? 'on' : ''} onClick={onReplace}>{mode === 'replace' ? 'Cancel replace' : 'Replace needle'}</button>
          <button className={mode === 'swap' ? 'on' : ''} onClick={onSwap}>{mode === 'swap' ? 'Cancel swap' : 'Swap with…'}</button>
          <button className="primary" onClick={onImplant}>Mark implanted</button>
        </div>
      )}
      {mode === 'replace' && <div className="mode-hint">Replace mode: tap a compatible needle below.</div>}
      {slot.implanted && <div className="locked-note">🔒 Implanted — cannot be removed, replaced or swapped.</div>}
    </div>
  );
}

function InventoryPanel({ state, seedTab, setSeedTab, slot, mode, onTap }: { state: CaseState; seedTab: number; setSeedTab: (n: number) => void; slot?: PlanSlot; mode: string; onTap: (n: PhysicalNeedle) => void }) {
  const [manual, setManual] = useState('');
  const all = Object.values(state.needles).sort((a, b) => Number(a.id) - Number(b.id));
  const compatible = slot ? new Set(candidatesFor(state, slot.id).map((n) => n.id)) : undefined;
  const picking = !!slot && ((!slot.assignedPhysicalId && !slot.implanted) || mode === 'replace');
  const list = all.filter((n) => n.seedCount === seedTab);
  return (
    <div className="panel inv-panel">
      <div className="inv-tabs" role="tablist">
        {[1, 2, 3].map((k) => {
          const c = all.filter((n) => n.seedCount === k);
          return (
            <button key={k} role="tab" aria-selected={seedTab === k} className={seedTab === k ? 'on' : ''} onClick={() => setSeedTab(k)}>
              {k} seed{k > 1 ? 's' : ''} <small>{c.filter((n) => n.status === 'AVAILABLE').length}/{c.length}</small>
            </button>
          );
        })}
      </div>
      {picking && <div className="muted small">Slot needs {slot!.seedCount} seed(s). Highlighted chips are compatible; others will be refused with a reason.</div>}
      <div className="chips">
        {list.map((n) => {
          const ok = compatible?.has(n.id);
          return (
            <button key={n.id} className={`chip ns-${n.status} ${picking && ok ? 'compat' : ''} ${picking && !ok ? 'dim' : ''}`} onClick={() => onTap(n)} aria-label={`Needle ${n.id}, ${n.seedCount} seeds, ${n.status}`}>
              <span className="chip-id">{n.id}</span>
              <span className="chip-st">{n.status === 'AVAILABLE' ? (n.origin === 'EXTRA' ? 'extra' : '') : STATUS_KO[n.status]}</span>
            </button>
          );
        })}
      </div>
      {picking && (
        <form className="manual" onSubmit={(e) => { e.preventDefault(); const n = state.needles[manual.trim()]; if (n) onTap(n); else onTap({ id: manual.trim(), seedCount: 0, spacingMm: [], sourceModel: '', sterile: true, stranded: true, origin: 'EXTRA', status: 'DISCARDED' }); setManual(''); }}>
          <label>Type label read from needle <input inputMode="numeric" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="e.g. 18" /></label>
          <button type="submit" disabled={!manual.trim()}>Check</button>
        </form>
      )}
      <div className="qa-note">QA loose seeds: {state.qaSeeds.count} (non-sterile) — separate inventory, never selectable here.</div>
    </div>
  );
}

// ------------------------------------------------------------------ Dialogs

function Dialogs({ dlg, state, close, run, onDone }: { dlg: Dlg; state: CaseState; close: () => void; run: (r: Result, msg?: string) => boolean; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [disp, setDisp] = useState<RemoveDisposition>('RETURN_TO_AVAILABLE');
  const [confirmId, setConfirmId] = useState('');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const slot = (id: string) => state.slots.find((s) => s.id === id)!;
  const reasonField = <label className="field">Reason (optional) <input value={reason} onChange={(e) => setReason(e.target.value)} /></label>;
  const dispField = (
    <fieldset className="field">
      <legend>What happens to the removed physical needle?</legend>
      {([['RETURN_TO_AVAILABLE', 'Not implanted, intact → return to Available'], ['QUARANTINED', 'Quarantine (needs check)'], ['DAMAGED', 'Opened / damaged → not reusable'], ['DISCARDED', 'Discard']] as [RemoveDisposition, string][]).map(([v, l]) => (
        <label key={v} className="radio"><input type="radio" name="disp" checked={disp === v} onChange={() => setDisp(v)} /> {l}</label>
      ))}
    </fieldset>
  );
  const people = (
    <div className="two">
      <label className="field">Person 1 <input value={p1} onChange={(e) => setP1(e.target.value)} /></label>
      <label className="field">Person 2 <input value={p2} onChange={(e) => setP2(e.target.value)} /></label>
    </div>
  );

  switch (dlg.kind) {
    case 'error':
      return (
        <Modal title={dlg.error.code === 'SEED_COUNT_MISMATCH' || dlg.error.code === 'LOADING_MISMATCH' ? 'Hard mismatch — assignment refused' : 'Action refused'} tone="danger" onClose={close}>
          <p className="err-text">{dlg.error.message}</p>
          <p className="muted small">Code: {dlg.error.code}. Nothing was changed.</p>
        </Modal>
      );
    case 'confirmAssign': {
      const s = slot(dlg.slotId);
      const n = state.needles[dlg.needleId];
      return (
        <Modal title="Verify assignment" onClose={close} actions={<><button onClick={close}>Cancel</button><button className="primary" onClick={() => run(assignNeedle(state, s.id, n.id, reason || undefined, A), `#${n.id} → slot ${s.displayNumber}`)}>Assign #{n.id}</button></>}>
          <VerifyTable rows={[['Physical needle', `#${n.id}`, `#${n.id}`], ['Seed count', `${s.seedCount} (plan)`, `${n.seedCount} (needle)`], ['Spacing mm', `[${s.spacingMm}]`, `[${n.spacingMm}]`], ['Source model', s.sourceModel ?? '—', n.sourceModel]]} head={['', 'Plan slot ' + s.displayNumber + ' · ' + s.hole, 'Needle']} />
          <p className="muted small">Read the label on the physical needle and confirm it is #{n.id}.</p>
          {reasonField}
        </Modal>
      );
    }
    case 'confirmReplace': {
      const s = slot(dlg.slotId);
      return (
        <Modal title={`Replace #${s.assignedPhysicalId} → #${dlg.needleId}`} onClose={close} actions={<><button onClick={close}>Cancel</button><button className="primary" onClick={() => { if (run(replaceNeedle(state, s.id, dlg.needleId, disp, reason || undefined, A), `Slot ${s.displayNumber}: #${dlg.needleId}`)) onDone(); }}>Replace</button></>}>
          <p>Slot <b>{s.displayNumber}</b> ({s.hole}, {s.seedCount} seed{s.seedCount > 1 ? 's' : ''}). Plan number and seed count stay the same; only the centre label changes.</p>
          {dispField}
          {reasonField}
        </Modal>
      );
    }
    case 'remove': {
      const s = slot(dlg.slotId);
      return (
        <Modal title={`Remove position ${s.displayNumber} (${s.hole})${s.assignedPhysicalId ? ` with #${s.assignedPhysicalId}` : ''}`} onClose={close} actions={<><button onClick={close}>Cancel</button><button className="primary" onClick={() => run(removePosition(state, s.id, disp, reason || undefined), 'Position removed · numbers updated')}>Remove</button></>}>
          <p className="muted small">The position is deleted and the remaining positions are renumbered upper-left → lower-right. Needle numbers do not change.</p>
          {dispField}
          {reasonField}
        </Modal>
      );
    }
    case 'implant': {
      const s = slot(dlg.slotId);
      return (
        <Modal title="Mark implanted — two-person verification" tone="warn" onClose={close} actions={<><button onClick={close}>Cancel</button><button className="primary" onClick={() => run(markImplanted(state, s.id, confirmId, [p1, p2]), `#${s.assignedPhysicalId} implanted`)}>Confirm implant</button></>}>
          <p>Slot <b>{s.displayNumber}</b> · hole <b>{s.hole}</b> · <b>{s.seedCount}</b> seed(s) · plan <b>{activeVersion(state).label}</b> ({activeVersion(state).status})</p>
          <label className="field">Type the needle number read from the physical label <input inputMode="numeric" value={confirmId} onChange={(e) => setConfirmId(e.target.value)} /></label>
          {people}
          <p className="muted small">This is a committed record: it cannot be undone and the needle can never return to Available. Prototype only — not a clinical record.</p>
        </Modal>
      );
    }
    case 'confirmSwap': {
      const a = slot(dlg.a);
      const b = slot(dlg.b);
      return (
        <Modal title="Swap allocations" onClose={() => { close(); onDone(); }} actions={<><button onClick={() => { close(); onDone(); }}>Cancel</button><button className="primary" onClick={() => { run(swapAllocations(state, a.id, b.id, reason || undefined, A), 'Swapped'); onDone(); }}>Swap</button></>}>
          <p>Slot <b>{a.displayNumber}</b> ({a.hole}, {a.seedCount}s): #{a.assignedPhysicalId ?? '—'} → #{b.assignedPhysicalId ?? '—'}</p>
          <p>Slot <b>{b.displayNumber}</b> ({b.hole}, {b.seedCount}s): #{b.assignedPhysicalId ?? '—'} → #{a.assignedPhysicalId ?? '—'}</p>
          <p className="muted small">Both directions are checked for seed count and loading; the swap is all-or-nothing.</p>
          {reasonField}
        </Modal>
      );
    }
    case 'signoff':
      return (
        <Modal title={dlg.purpose === 'review' ? `Mark ${activeVersion(state).label} REVIEWED` : `Lock ${activeVersion(state).label}`} tone="warn" onClose={close}
          actions={<><button onClick={close}>Cancel</button><button className="primary" onClick={() => run(dlg.purpose === 'review' ? setPlanReviewed(state, [p1, p2]) : lockPlan(state, [p1, p2]), dlg.purpose === 'review' ? 'Plan REVIEWED' : 'Plan LOCKED')}>{dlg.purpose === 'review' ? 'Mark reviewed' : 'Lock'}</button></>}>
          <p>{dlg.purpose === 'review' ? 'Attest that the slot list matches the TPS-approved OR plan export. The app does not approve plans.' : 'End-of-case sign-off. After locking, this plan version is frozen: no more removal, replacement, swaps, additions or implant records, and Undo/Redo are cleared. Further changes need a new plan version.'}</p>
          {people}
        </Modal>
      );
    case 'needle':
      return <NeedleDialog state={state} id={dlg.needleId} close={close} run={run} />;
    case 'recon':
      return (
        <Modal title={`${dlg.label} created — reconciliation`} tone="warn" onClose={close}>
          <p>New version is <b>DRAFT/UNVERIFIED</b>. Allocation is allowed, but implant is blocked until two people mark it REVIEWED (Review Changes tab).</p>
          <ul className="recon">{dlg.items.filter((i) => i.kind !== 'CARRIED').map((i, k) => <li key={k} className={`rk-${i.kind}`}>{i.message}</li>)}</ul>
          <p className="muted small">{dlg.items.filter((i) => i.kind === 'CARRIED').length} allocation(s) carried forward unchanged by hole.</p>
        </Modal>
      );
    case 'text':
      return (
        <Modal title={dlg.title} onClose={close}>
          <textarea className="export-text" readOnly value={dlg.text} onFocus={(e) => e.currentTarget.select()} />
        </Modal>
      );
  }
}

function VerifyTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <table className="verify">
      <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r[0]}><th>{r[0]}</th><td>{r[1]}</td><td>{r[2]}</td></tr>)}</tbody>
    </table>
  );
}

function NeedleDialog({ state, id, close, run }: { state: CaseState; id: string; close: () => void; run: (r: Result, m?: string) => boolean }) {
  const n = state.needles[id];
  const [reason, setReason] = useState('');
  if (!n) return <Modal title={`Needle #${id}`} tone="danger" onClose={close}><p>#{id} is not in this case's inventory.</p></Modal>;
  const where = activeSlots(state).find((s) => s.assignedPhysicalId === id);
  const canChange = n.status !== 'IMPLANTED' && n.status !== 'RESERVED';
  return (
    <Modal title={`Needle #${n.id}`} onClose={close}>
      <VerifyTable head={['', 'Value', '']} rows={[['Seeds', String(n.seedCount), ''], ['Spacing mm', `[${n.spacingMm}]`, ''], ['Model', n.sourceModel, ''], ['Lot', n.lotId ?? '—', ''], ['Origin', n.origin, ''], ['Status', STATUS_KO[n.status], where ? `slot ${where.displayNumber} (${where.hole})` : '']]} />
      {canChange && (
        <>
          <label className="field">Reason (required) <input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="sp-actions">
            {n.status !== 'QUARANTINED' && <button onClick={() => run(setNeedleStatus(state, id, 'QUARANTINED', reason), `#${id} quarantined`)}>Quarantine</button>}
            {n.status === 'QUARANTINED' && <button onClick={() => run(setNeedleStatus(state, id, 'AVAILABLE', reason), `#${id} available`)}>Release to Available</button>}
            {n.status !== 'DAMAGED' && <button onClick={() => run(setNeedleStatus(state, id, 'DAMAGED', reason), `#${id} damaged`)}>Damaged</button>}
            {n.status !== 'DISCARDED' && <button onClick={() => run(setNeedleStatus(state, id, 'DISCARDED', reason), `#${id} discarded`)}>Discard</button>}
          </div>
        </>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ Screens

function InventoryScreen({ state, onNeedle, onNewCase, persisted }: { state: CaseState; onNeedle: (id: string) => void; onNewCase: () => void; persisted: boolean }) {
  const t = totals(state);
  const statuses: NeedleStatus[] = ['AVAILABLE', 'RESERVED', 'IMPLANTED', 'QUARANTINED', 'DAMAGED', 'DISCARDED'];
  return (
    <div className="screen">
      <h2>Case & Inventory</h2>
      <p className="muted">Case code {state.caseCode} (synthetic) · source {state.sourceModel}, {state.sourceStrengthU} U · pre-plan needles #1–{Object.values(state.needles).filter((n) => n.origin === 'PLANNED').length} follow the pre-plan sequence; extras: {(state.extras ?? []).map((x) => `${x.seedCount}-seed × ${x.qty}`).join(', ') || 'none'}. {persisted ? 'Saved in this browser.' : 'Browser storage unavailable — state will not survive reload.'}</p>
      <table className="tbl">
        <thead><tr><th>Class</th>{statuses.map((s) => <th key={s}>{STATUS_KO[s]}</th>)}<th>Needles</th><th>Seeds</th></tr></thead>
        <tbody>
          {[1, 2, 3].map((k) => {
            const row = t.bySeedClass[k];
            const total = statuses.reduce((a, s) => a + (row?.[s] ?? 0), 0);
            return <tr key={k}><th>{k} seed</th>{statuses.map((s) => <td key={s}>{row?.[s] ?? 0}</td>)}<td>{total}</td><td>{total * k}</td></tr>;
          })}
          <tr className="sum"><th>Seeds</th>{statuses.map((s) => <td key={s}>{t.seeds[s]}</td>)}<td>{t.totalNeedles}</td><td>{t.totalImplantSeeds}</td></tr>
        </tbody>
      </table>
      <div className="qa-box">QA loose seeds (non-sterile, separate): <b>{t.qaSeeds}</b> · Total sources <b>{t.totalSources}</b> {t.reconciles ? '✓ reconciles' : '✗ does not reconcile'}</div>
      <h3>Physical needles (tap for details / status)</h3>
      <div className="chips wide">
        {Object.values(state.needles).sort((a, b) => Number(a.id) - Number(b.id)).map((n) => (
          <button key={n.id} className={`chip ns-${n.status}`} onClick={() => onNeedle(n.id)}>
            <span className="chip-id">{n.id}</span><span className="chip-st">{n.seedCount}s · {STATUS_KO[n.status]}</span>
          </button>
        ))}
      </div>
      <h3>새 케이스</h3>
      <p className="muted small">Pre-plan 위치·seed 수와 Extra 주문은 새 케이스 등록에서 입력합니다.</p>
      <button className="primary" onClick={onNewCase}>＋ 새 케이스 등록…</button>
    </div>
  );
}

function ReviewScreen({ state, onCreate, onReview }: { state: CaseState; onCreate: (d: SlotDraft[], label: string, reason: string) => void; onReview: () => void }) {
  const v = activeVersion(state);
  const versions = state.planVersions;
  const [fromId, setFromId] = useState(v.parentVersionId ?? v.id);
  const diff = diffVersions(state, fromId, v.id);
  const [rows, setRows] = useState(() => activeSlots(state).sort((a, b) => a.displayNumber - b.displayNumber).map((s) => ({ hole: s.hole, seedCount: s.seedCount, retractionMm: s.offsetsMm?.[0] ?? 0, del: false })));
  const [label, setLabel] = useState(`OR v${versions.length}`);
  const [reason, setReason] = useState('');
  const drafts: SlotDraft[] = rows.filter((r) => !r.del && r.hole).map((r) => ({ hole: r.hole.trim(), seedCount: Number(r.seedCount), retractionMm: Number(r.retractionMm) }));
  const upd = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const changed = diff.filter((d) => d.change !== 'UNCHANGED');
  return (
    <div className="screen">
      <h2>Review Changes</h2>
      <div className="row-flex">
        <span>Active: <b>{v.label}</b> <span className={`badge st-${v.status}`}>{v.status}</span> {v.reviewedBy && <span className="muted">reviewed by {v.reviewedBy.join(' & ')}</span>}</span>
        {(v.status === 'DRAFT' || v.status === 'IMPORTED') && <button className="primary" onClick={onReview}>Mark REVIEWED (2 people)…</button>}
      </div>
      <h3>Plan diff</h3>
      <label>Compare from <select value={fromId} onChange={(e) => setFromId(e.target.value)}>{versions.map((x) => <option key={x.id} value={x.id}>{x.label} ({x.status})</option>)}</select> → {v.label}</label>
      {changed.length === 0 ? <p className="muted">No differences.</p> : (
        <table className="tbl">
          <thead><tr><th>Hole</th><th>Change</th><th>Before (#, seeds, needle)</th><th>After (#, seeds, needle)</th></tr></thead>
          <tbody>{changed.map((d) => (
            <tr key={d.hole + d.change} className={`ch-${d.change}`}>
              <td>{d.hole}</td><td>{d.change}</td>
              <td>{d.before ? `${d.before.displayNumber} · ${d.before.seedCount}s · ${d.before.assignedPhysicalId ? '#' + d.before.assignedPhysicalId : '—'}` : '—'}</td>
              <td>{d.after ? `${d.after.displayNumber} · ${d.after.seedCount}s · ${d.after.assignedPhysicalId ? '#' + d.after.assignedPhysicalId : '—'}` : '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <h3>Enter revised OR plan (new immutable version)</h3>
      <p className="muted small">Draft documentation only — transcribe from a fresh TPS export after the plan was revised and approved in VariSeed. Matching to the current version is by hole (case-sensitive), not by plan number. Spacing is assumed 10 mm (synthetic).</p>
      <table className="tbl edit">
        <thead><tr><th>Hole</th><th>Seeds</th><th>Retraction mm</th><th>Delete</th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={i} className={r.del ? 'del' : ''}>
            <td><input value={r.hole} onChange={(e) => upd(i, { hole: e.target.value })} size={5} /></td>
            <td><input type="number" min={1} max={6} value={r.seedCount} onChange={(e) => upd(i, { seedCount: Number(e.target.value) })} /></td>
            <td><input type="number" step={5} value={r.retractionMm} onChange={(e) => upd(i, { retractionMm: Number(e.target.value) })} /></td>
            <td><input type="checkbox" checked={r.del} onChange={(e) => upd(i, { del: e.target.checked })} aria-label={`Delete ${r.hole}`} /></td>
          </tr>
        ))}</tbody>
      </table>
      <button onClick={() => setRows((rs) => [...rs, { hole: '', seedCount: 1, retractionMm: 0, del: false }])}>+ Add hole</button>
      <div className="two">
        <label className="field">Version label <input value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        <label className="field">Reason / TPS export reference (required) <input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      </div>
      <button className="primary" onClick={() => onCreate(drafts, label, reason)}>Create {label}</button>
    </div>
  );
}

function ImplantLog({ state, onText }: { state: CaseState; onText: (title: string, text: string) => void }) {
  const t = totals(state);
  const implants = state.audit.filter((e) => e.action === 'IMPLANT');
  const exportJson = JSON.stringify({ exportedAt: new Date().toISOString(), notForClinicalUse: true, ...state, undoStack: undefined, redoStack: undefined, totals: t }, null, 2);
  const csv = allocationCsv(state);
  return (
    <div className="screen">
      <h2>Implant Log</h2>
      <table className="tbl">
        <thead><tr><th>Time</th><th>Needle</th><th>Slot</th><th>Hole</th><th>Seeds</th><th>Plan</th><th>Verified by</th></tr></thead>
        <tbody>
          {implants.length === 0 && <tr><td colSpan={7} className="muted">No implants recorded.</td></tr>}
          {implants.map((e) => {
            const a = e.after as { needle: string; slot: number; hole: string; seedCount: number; planVersion: string; verifiers: string[] };
            return <tr key={e.id}><td>{new Date(e.at).toLocaleTimeString()}</td><td><b>#{a.needle}</b></td><td>{a.slot}</td><td>{a.hole}</td><td>{a.seedCount}</td><td>{a.planVersion}</td><td>{a.verifiers.join(' & ')}</td></tr>;
          })}
        </tbody>
      </table>
      <div className="qa-box">
        Implant seeds received {state.receivedImplantSeeds} = available {t.seeds.AVAILABLE} + assigned {t.seeds.RESERVED} + implanted {t.seeds.IMPLANTED} + quarantined {t.seeds.QUARANTINED} + damaged {t.seeds.DAMAGED} + discarded {t.seeds.DISCARDED} → <b>{t.totalImplantSeeds}</b> {t.reconciles ? '✓' : '✗'} · QA loose {t.qaSeeds} · total {t.totalSources}
      </div>
      <div className="sp-actions">
        {!EMBED && <button onClick={() => download(`${state.caseCode}-allocation.csv`, csv, 'text/csv') || onText('Allocation CSV', csv)}>Download allocation CSV</button>}
        {!EMBED && <button onClick={() => download(`${state.caseCode}-case.json`, exportJson, 'application/json') || onText('Case JSON', exportJson)}>Download case + audit JSON</button>}
        <button onClick={() => onText('Allocation CSV (select all → copy)', csv)}>Show allocation CSV</button>
        <button onClick={() => onText('Case + audit JSON (select all → copy)', exportJson)}>Show case + audit JSON</button>
        {!EMBED && <button onClick={() => window.print()}>Print</button>}
      </div>
    </div>
  );
}

function AuditScreen({ state, onReplay }: { state: CaseState; onReplay: () => void }) {
  const versions = Object.fromEntries(state.planVersions.map((v) => [v.id, v.label]));
  return (
    <div className="screen">
      <div className="row-flex"><h2>Audit log</h2><span className="tb-spacer" /><button className="primary" onClick={onReplay}>▶ 단계별 재현</button></div>
      <p className="muted small">케이스 등록(pre-plan) 이후 모든 변경을 시간 역순으로 기록합니다. 지우지 않고 추가만 하며, Undo도 UNDO 기록으로 남습니다. Before/After는 화면번호 · 니들번호 · seed 수 · 홀 위치로 요약해 보여 주고, 원본 기록(JSON)은 저장본·내보낸 파일에 그대로 있으며 각 줄의 <b>원본</b>을 누르면 볼 수 있습니다.</p>
      <table className="tbl audit">
        <thead><tr><th>시간</th><th>작업</th><th>Before</th><th>After</th><th>사유 · 작업자</th></tr></thead>
        <tbody>{[...state.audit].reverse().map((e) => (
          <tr key={e.id} className={`ac-${e.action}`}>
            <td>{new Date(e.at).toLocaleTimeString()}</td><td><b>{e.action}</b></td>
            <td>{auditText(e.action, e.before)}</td><td>{auditText(e.action, e.after)}</td>
            <td>{e.reason}{e.reason ? ' · ' : ''}<span className="muted">{e.actor}</span>
              <details className="audit-raw"><summary>원본</summary><code>{JSON.stringify({ plan: versions[e.planVersionId], before: e.before, after: e.after })}</code></details>
            </td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

