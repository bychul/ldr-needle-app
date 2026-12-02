import { useRef, useState } from 'react';
import type { CaseState } from '../domain/types';
import { caseDate, caseKey, deleteSaved, exportJson, listSaved, parseCaseFile, saveCase, savedKey, stageLabel, stageOf, type SavedCase } from '../library';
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
export const hasPatient = (s: CaseState) => !!(s.patient && (s.patient.name || s.patient.id));
export const caseFileName = (s: CaseState) => `ldr-case-${s.caseCode}-${caseDate(s) || 'nodate'}-${stageOf(s)}.json`;

/** ⋮ → 케이스 불러오기: cases saved on this device, plus file import/export to move a case between devices. */
export function CaseLibrary({ current, onLoad, onClose }: { current: CaseState; onLoad: (s: CaseState) => void; onClose: () => void }) {
  const [items, setItems] = useState<SavedCase[]>(listSaved);
  const [confirmDel, setConfirmDel] = useState<SavedCase>();
  const [msg, setMsg] = useState<string>();
  const [confirmExp, setConfirmExp] = useState<SavedCase>();
  const [confirmLoad, setConfirmLoad] = useState<SavedCase>();
  // Opening a 시술전 copy while a 시술완료 copy exists: recording implants there would overwrite the 시술완료 copy.
  const load = (c: SavedCase) => (c.stage === 'pre' && items.some((x) => x.stage === 'post' && caseKey(x.state) === caseKey(c.state)) ? setConfirmLoad(c) : onLoad(c.state));
  const doExport = (s: CaseState) => { if (!download(caseFileName(s), exportJson(s), 'application/json')) setMsg('⚠ 이 화면에서는 파일을 저장할 수 없습니다.'); };
  const fileRef = useRef<HTMLInputElement>(null);
  const curKey = savedKey(current);
  const refresh = () => setItems(listSaved());

  const importFile = async (f: File) => {
    const r = parseCaseFile(await f.text());
    if (typeof r === 'string') { setMsg(`⚠ ${r}`); return; }
    if (!saveCase(r)) { setMsg('⚠ 기기 저장 공간이 부족해 저장하지 못했습니다.'); return; }
    refresh();
    setMsg(`케이스 ${r.caseCode} (${stageLabel(stageOf(r))})를 목록에 추가했습니다. 불러오기를 누르면 열립니다.`);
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
                <button onClick={() => (hasPatient(c.state) ? setConfirmExp(c) : doExport(c.state))} aria-label={`Export ${c.caseCode} ${c.stage}`}>📤 내보내기</button>
                <button className="danger" onClick={() => setConfirmDel(c)} aria-label={`Delete ${c.caseCode} ${c.stage}`}>삭제</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="muted small lib-help">
        <p>작업 중인 케이스는 자동으로 이 기기에 저장됩니다. 케이스마다 두 저장본이 따로 남습니다. <b>시술전</b>은 첫 니들을 이식하기 전의 마지막 상태(최종 플랜), <b>시술완료</b>는 이식을 시작한 뒤의 최신 상태입니다.</p>
        <p>💾 저장은 이 기기 목록에만 저장하고 파일을 만들지 않습니다. 파일이 필요하면 📤 내보내기를 누르세요(다른 기기에서는 📥 파일에서 가져오기). 내보낸 파일에는 환자 이름·ID가 들어가니 보관·전달에 주의하세요. Undo 기록은 저장되지 않습니다.</p>
      </div>
      <div><button onClick={onClose}>◀ 그리드로</button></div>
      {confirmExp && (
        <Modal title="환자 정보가 포함된 파일" tone="warn" onClose={() => setConfirmExp(undefined)}
          actions={<><button onClick={() => setConfirmExp(undefined)}>취소</button><button className="primary" onClick={() => { doExport(confirmExp.state); setConfirmExp(undefined); }}>내보내기</button></>}>
          이 파일에는 환자 이름·ID가 들어갑니다. 병원 규정에 맞는 곳에만 저장·전달하세요. 파일 이름에는 케이스 코드만 씁니다.
        </Modal>
      )}
      {confirmLoad && (
        <Modal title={`${confirmLoad.caseCode} 시술전 저장본 열기`} tone="warn" onClose={() => setConfirmLoad(undefined)}
          actions={<><button onClick={() => setConfirmLoad(undefined)}>취소</button><button className="primary" onClick={() => { onLoad(confirmLoad.state); setConfirmLoad(undefined); }}>열기</button></>}>
          이 케이스에는 시술완료 저장본이 있습니다. 시술전 저장본을 열고 Implanted를 기록하면 시술완료 저장본이 이 내용으로 바뀝니다. 확인만 할 때는 이식 기록을 하지 마세요.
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
