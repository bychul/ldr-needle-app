import { useRef, useState } from 'react';
import type { CaseState } from '../domain/types';
import { STAGES, caseDate, caseKey, deleteSaved, exportJson, fileStage, listSaved, parseCaseFile, saveCase, savedKey, stageLabel, stageOf, type SaveStage, type SavedCase } from '../library';
import { download } from '../download';
import { Modal } from './Modal';

const progress = (s: CaseState) => {
  const act = s.slots.filter((x) => x.planVersionId === s.activeVersionId);
  const done = act.filter((x) => x.implanted).length;
  if (s.phase !== 'IMPLANT') return `계획 · ${act.length} needles`;
  return done === 0 ? `최종 플랜 · ${act.length} needles` : `${done}/${act.length} 이식${done < act.length ? ' (진행 중)' : ''}`;
};
const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
/** Saved copies grouped per case (most recently saved case first), in stage order Pre-plan → 시술전 → 시술완료. */
function grouped(): SavedCase[] {
  const all = listSaved(); // newest first
  const order = [...new Set(all.map((c) => caseKey(c.state)))];
  return all.slice().sort((a, b) => order.indexOf(caseKey(a.state)) - order.indexOf(caseKey(b.state)) || STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage));
}
export const hasPatient = (s: CaseState) => !!(s.patient && (s.patient.name || s.patient.id));
export const caseFileName = (s: CaseState, stage: SaveStage) => `ldr-case-${s.caseCode}-${caseDate(s) || 'nodate'}-${stage}.json`;

/** ⋮ → 케이스 불러오기: cases saved on this device, plus file import/export to move a case between devices. */
export function CaseLibrary({ current, onLoad, onClose }: { current: CaseState; onLoad: (s: CaseState) => void; onClose: () => void }) {
  const [items, setItems] = useState<SavedCase[]>(grouped);
  const [confirmDel, setConfirmDel] = useState<SavedCase>();
  const [msg, setMsg] = useState<string>();
  const [confirmExp, setConfirmExp] = useState<SavedCase>();
  const [confirmLoad, setConfirmLoad] = useState<SavedCase>();
  // Copies of the same case at a later stage than the one being opened: editing the opened copy overwrites them.
  const laterCopies = (c: SavedCase) => items.filter((x) => caseKey(x.state) === caseKey(c.state) && STAGES.indexOf(x.stage) > STAGES.indexOf(c.stage) && STAGES.indexOf(x.stage) >= STAGES.indexOf('pre'));
  const load = (c: SavedCase) => (laterCopies(c).length ? setConfirmLoad(c) : onLoad(c.state));
  const doExport = (c: SavedCase) => { if (!download(caseFileName(c.state, c.stage), exportJson(c.state, c.stage), 'application/json')) setMsg('⚠ 이 화면에서는 파일을 저장할 수 없습니다.'); };
  const fileRef = useRef<HTMLInputElement>(null);
  // The open copy: the one whose content matches the open case (e.g. an opened Pre-plan copy), else the copy it saves into.
  const same = JSON.stringify({ ...current, undoStack: [], redoStack: [] });
  const matches = items.filter((c) => JSON.stringify(c.state) === same).map((c) => c.key);
  const curKey = matches.includes(savedKey(current)) || !matches.length ? savedKey(current) : matches[0];
  const refresh = () => setItems(grouped());

  const importFile = async (f: File) => {
    const text = await f.text();
    const r = parseCaseFile(text);
    if (typeof r === 'string') { setMsg(`⚠ ${r}`); return; }
    const st = fileStage(text, r);
    if (!saveCase(r, new Date(), st)) { setMsg('⚠ 기기 저장 공간이 부족해 저장하지 못했습니다.'); return; }
    refresh();
    setMsg(`케이스 ${r.caseCode} (${stageLabel(st)})를 목록에 추가했습니다. 불러오기를 누르면 열립니다.`);
  };

  return (
    <div className="library">
      <div className="lib-head">
        <h3>이 기기에 저장된 케이스</h3>
        <span className="tb-spacer" />
        <button onClick={() => { if (saveCase(current)) { refresh(); setMsg(`${current.caseCode} ${stageLabel(stageOf(current))} 저장본을 이 기기에 저장했습니다.`); } else setMsg('⚠ 저장 공간이 부족합니다.'); }}>💾 지금 상태 저장 ({stageLabel(stageOf(current))})</button>
        <button onClick={() => fileRef.current?.click()}>📥 파일에서 가져오기</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
      </div>
      {msg && <div className="lib-msg" role="status">{msg}</div>}
      {items.length === 0 ? <div className="muted">저장된 케이스가 없습니다.</div> : (
        <div className="lib-list">
          {items.map((c) => (
            <div key={c.key} className={`lib-row ${c.key === curKey ? 'cur' : ''}`}>
              <div className="lib-main">
                <span className={`lib-stage ${c.stage}`}>{stageLabel(c.stage)}</span> <b className="lib-code">{c.caseCode}</b>{c.state.patient && (c.state.patient.name || c.state.patient.id) ? <span className="lib-patient"> {c.state.patient.name}{c.state.patient.id ? ` (${c.state.patient.id})` : ''}</span> : null} <span className="muted">{caseDate(c.state)}</span>
                <div className="muted small">{progress(c.state)} · 저장 {when(c.savedAt)}{c.key === curKey ? ' · 현재 열린 케이스' : ''}</div>
              </div>
              <div className="lib-actions">
                <button className="primary" disabled={c.key === curKey} onClick={() => load(c)}>불러오기</button>
                <button onClick={() => (hasPatient(c.state) ? setConfirmExp(c) : doExport(c))} aria-label={`Export ${c.caseCode} ${c.stage}`}>📤 내보내기</button>
                <button className="danger" onClick={() => setConfirmDel(c)} aria-label={`Delete ${c.caseCode} ${c.stage}`}>삭제</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="muted small lib-help">
        <p>작업 중인 케이스는 자동으로 이 기기에 저장됩니다. 케이스마다 세 저장본이 따로 남습니다. <b>Pre-plan</b>은 케이스를 등록한 때의 상태(VariSeed pre-plan, OR 조정 전)로 고정되고, <b>시술전</b>은 첫 니들을 이식하기 전의 마지막 상태(최종 플랜), <b>시술완료</b>는 이식을 시작한 뒤의 최신 상태입니다.</p>
        <p>💾 저장은 이 기기 목록에만 저장하고 파일을 만들지 않습니다. 파일이 필요하면 📤 내보내기를 누르세요(다른 기기에서는 📥 파일에서 가져오기). 내보낸 파일에는 환자 이름·ID가 들어가니 보관·전달에 주의하세요. Undo 기록은 저장되지 않습니다.</p>
      </div>
      <div><button onClick={onClose}>◀ 그리드로</button></div>
      {confirmExp && (
        <Modal title="환자 정보가 포함된 파일" tone="warn" onClose={() => setConfirmExp(undefined)}
          actions={<><button onClick={() => setConfirmExp(undefined)}>취소</button><button className="primary" onClick={() => { doExport(confirmExp); setConfirmExp(undefined); }}>내보내기</button></>}>
          이 파일에는 환자 이름·ID가 들어갑니다. 병원 규정에 맞는 곳에만 저장·전달하세요. 파일 이름에는 케이스 코드만 씁니다.
        </Modal>
      )}
      {confirmLoad && (
        <Modal title={`${confirmLoad.caseCode} ${stageLabel(confirmLoad.stage)} 저장본 열기`} tone="warn" onClose={() => setConfirmLoad(undefined)}
          actions={<><button onClick={() => setConfirmLoad(undefined)}>취소</button><button className="primary" onClick={() => { onLoad(confirmLoad.state); setConfirmLoad(undefined); }}>열기</button></>}>
          {confirmLoad.stage === 'preplan'
            ? 'Pre-plan 저장본은 그대로 남습니다. 다만 열어서 고치면 시술전 저장본이(이식을 기록하면 시술완료 저장본도) 이 내용으로 바뀝니다. 확인만 할 때는 수정하지 마세요.'
            : '이 케이스에는 시술완료 저장본이 있습니다. 시술전 저장본을 열고 Implanted를 기록하면 시술완료 저장본이 이 내용으로 바뀝니다. 확인만 할 때는 이식 기록을 하지 마세요.'}
        </Modal>
      )}
      {confirmDel && (
        <Modal title={`${confirmDel.caseCode} ${stageLabel(confirmDel.stage)} 저장본 삭제`} tone="danger" onClose={() => setConfirmDel(undefined)}
          actions={<><button onClick={() => setConfirmDel(undefined)}>취소</button><button className="danger" onClick={() => { deleteSaved(confirmDel.key); setConfirmDel(undefined); refresh(); }}>삭제</button></>}>
          이 기기의 저장 목록에서 삭제합니다. 되돌릴 수 없습니다.{confirmDel.key === curKey ? ' (지금 열린 화면은 그대로 남습니다.)' : ''}
        </Modal>
      )}
    </div>
  );
}
