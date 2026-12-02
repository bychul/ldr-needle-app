import { useRef, useState } from 'react';
import type { CaseState } from '../domain/types';
import { caseDate, caseKey, deleteSaved, exportJson, listSaved, parseCaseFile, saveCase, type SavedCase } from '../library';
import { download } from '../download';
import { Modal } from './Modal';

const progress = (s: CaseState) => {
  const act = s.slots.filter((x) => x.planVersionId === s.activeVersionId);
  const done = act.filter((x) => x.implanted).length;
  return s.phase === 'IMPLANT' ? `시술 ${done}/${act.length} 이식` : `계획 · ${act.length} needles`;
};
const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export const hasPatient = (s: CaseState) => !!(s.patient && (s.patient.name || s.patient.id));
export const caseFileName = (s: CaseState) => `ldr-case-${s.caseCode}-${caseDate(s) || 'nodate'}.json`;

/** ⋮ → 케이스 불러오기: cases saved on this device, plus file import/export to move a case between devices. */
export function CaseLibrary({ current, onLoad, onClose }: { current: CaseState; onLoad: (s: CaseState) => void; onClose: () => void }) {
  const [items, setItems] = useState<SavedCase[]>(listSaved);
  const [confirmDel, setConfirmDel] = useState<SavedCase>();
  const [msg, setMsg] = useState<string>();
  const [confirmExp, setConfirmExp] = useState<SavedCase>();
  const doExport = (s: CaseState) => { if (!download(caseFileName(s), exportJson(s), 'application/json')) setMsg('⚠ 이 화면에서는 파일을 저장할 수 없습니다.'); };
  const fileRef = useRef<HTMLInputElement>(null);
  const curKey = caseKey(current);
  const refresh = () => setItems(listSaved());

  const importFile = async (f: File) => {
    const r = parseCaseFile(await f.text());
    if (typeof r === 'string') { setMsg(`⚠ ${r}`); return; }
    if (!saveCase(r)) { setMsg('⚠ 기기 저장 공간이 부족해 저장하지 못했습니다.'); return; }
    refresh();
    setMsg(`케이스 ${r.caseCode}를 목록에 추가했습니다. 불러오기를 누르면 열립니다.`);
  };

  return (
    <div className="library">
      <div className="lib-head">
        <h3>저장된 케이스 <span className="muted small">(이 기기)</span></h3>
        <span className="tb-spacer" />
        <button onClick={() => { if (saveCase(current)) { refresh(); setMsg(`현재 케이스 ${current.caseCode} 저장됨`); } else setMsg('⚠ 저장 공간이 부족합니다.'); }}>💾 현재 케이스 저장</button>
        <button onClick={() => fileRef.current?.click()}>📥 파일에서 가져오기</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
      </div>
      {msg && <div className="lib-msg" role="status">{msg}</div>}
      {items.length === 0 ? <div className="muted">저장된 케이스가 없습니다. ⋮ → 💾 케이스 저장으로 저장하세요.</div> : (
        <div className="lib-list">
          {items.map((c) => (
            <div key={c.key} className={`lib-row ${c.key === curKey ? 'cur' : ''}`}>
              <div className="lib-main">
                <b className="lib-code">{c.caseCode}</b>{c.state.patient && (c.state.patient.name || c.state.patient.id) ? <span className="lib-patient"> {c.state.patient.name}{c.state.patient.id ? ` (${c.state.patient.id})` : ''}</span> : null} <span className="muted">{caseDate(c.state)}</span>
                <div className="muted small">{progress(c.state)} · 저장 {when(c.savedAt)}{c.key === curKey ? ' · 현재 열린 케이스' : ''}</div>
              </div>
              <div className="lib-actions">
                <button className="primary" disabled={c.key === curKey} onClick={() => onLoad(c.state)}>불러오기</button>
                <button onClick={() => (hasPatient(c.state) ? setConfirmExp(c) : doExport(c.state))} aria-label={`Export ${c.caseCode}`}>📤 파일</button>
                <button className="danger" onClick={() => setConfirmDel(c)} aria-label={`Delete ${c.caseCode}`}>삭제</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="muted small">불러오거나 새 케이스를 시작하면 지금 열린 케이스는 자동으로 먼저 저장됩니다. 다른 기기로 옮길 때는 📤 파일로 내보낸 뒤 그 기기에서 📥 가져오기. 내보낸 파일에는 환자 이름·ID가 들어가니 보관·전달에 주의하세요. Undo 기록은 저장되지 않습니다.</div>
      <div><button onClick={onClose}>◀ 그리드로</button></div>
      {confirmExp && (
        <Modal title="환자 정보가 포함된 파일" tone="warn" onClose={() => setConfirmExp(undefined)}
          actions={<><button onClick={() => setConfirmExp(undefined)}>취소</button><button className="primary" onClick={() => { doExport(confirmExp.state); setConfirmExp(undefined); }}>내보내기</button></>}>
          이 파일에는 환자 이름·ID가 들어갑니다. 병원 규정에 맞는 곳에만 저장·전달하세요. 파일 이름에는 케이스 코드만 씁니다.
        </Modal>
      )}
      {confirmDel && (
        <Modal title={`케이스 ${confirmDel.caseCode} 삭제`} tone="danger" onClose={() => setConfirmDel(undefined)}
          actions={<><button onClick={() => setConfirmDel(undefined)}>취소</button><button className="danger" onClick={() => { deleteSaved(confirmDel.key); setConfirmDel(undefined); refresh(); }}>삭제</button></>}>
          이 기기의 저장 목록에서 삭제합니다. 되돌릴 수 없습니다.{confirmDel.key === curKey ? ' (지금 열린 화면은 그대로 남습니다.)' : ''}
        </Modal>
      )}
    </div>
  );
}
