import { useRef, useState } from 'react';
import type { CaseState } from '../domain/types';
import { STAGES, caseDate, caseFileName, caseKey, deleteSaved, exportJson, fileStage, listSaved, parseCaseFile, saveCase, savedKey, stageLabel, stageOf, type SaveStage, type SavedCase } from '../library';
import { download } from '../download';
import { Modal } from './Modal';
import { caseFolderName, shareOrDownload, type FolderState, type SyncResult } from '../folder';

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

/** ⋮ → 케이스 불러오기: cases saved on this device, plus file import/export to move a case between devices. */
type Sync = () => Promise<SyncResult | false>;
type FolderProps = { folder: FolderState; onChooseFolder: Sync; onReconnect: Sync; onForgetFolder: () => Promise<void>; onWriteAll: Sync };
export function CaseLibrary({ current, onLoad, onClose, folder, onChooseFolder, onReconnect, onForgetFolder, onWriteAll }: { current: CaseState; onLoad: (s: CaseState) => void; onClose: () => void } & FolderProps) {
  const [items, setItems] = useState<SavedCase[]>(grouped);
  const [confirmDel, setConfirmDel] = useState<SavedCase>();
  const [msg, setMsg] = useState<string>();
  const [openOffer, setOpenOffer] = useState<SavedCase>(); // just-imported case: offer to open it
  const [confirmExp, setConfirmExp] = useState<SavedCase>();
  const [confirmLoad, setConfirmLoad] = useState<SavedCase>();
  // Copies of the same case at a later stage than the one being opened: editing the opened copy overwrites them.
  const laterCopies = (c: SavedCase) => items.filter((x) => caseKey(x.state) === caseKey(c.state) && STAGES.indexOf(x.stage) > STAGES.indexOf(c.stage) && STAGES.indexOf(x.stage) >= STAGES.indexOf('pre'));
  const load = (c: SavedCase) => (laterCopies(c).length ? setConfirmLoad(c) : onLoad(c.state));
  const doExport = (c: SavedCase) => void shareOrDownload(caseFileName(c.state, c.stage), exportJson(c.state, c.stage), download).then((ok) => { if (!ok) setMsg('⚠ 이 화면에서는 파일을 저장할 수 없습니다.'); });
  const fileRef = useRef<HTMLInputElement>(null);
  // The open copy: the one whose content matches the open case (e.g. an opened Pre-plan copy), else the copy it saves into.
  const same = JSON.stringify({ ...current, undoStack: [], redoStack: [] });
  const matches = items.filter((c) => JSON.stringify(c.state) === same).map((c) => c.key);
  const curKey = matches.includes(savedKey(current)) || !matches.length ? savedKey(current) : matches[0];
  const refresh = () => setItems(grouped());

  // Several files at once (e.g. a case's Pre-plan, 시술전 and 시술완료). Then offer to open the latest copy.
  const importFiles = async (fs: File[]) => {
    const ok: { s: CaseState; st: SaveStage }[] = [];
    const bad: string[] = [];
    for (const f of fs) {
      const text = await f.text().catch(() => '');
      const r = parseCaseFile(text);
      if (typeof r === 'string') { bad.push(`${f.name}: ${r}`); continue; }
      const st = fileStage(text, r);
      if (!saveCase(r, new Date(), st)) { bad.push(`${f.name}: 기기 저장 공간이 부족합니다.`); continue; }
      ok.push({ s: r, st });
    }
    const list = grouped();
    setItems(list);
    const last = ok.length ? ok.reduce((a, b) => (STAGES.indexOf(b.st) > STAGES.indexOf(a.st) ? b : a)) : undefined;
    const offer = last && ok.every((x) => caseKey(x.s) === caseKey(last.s)) ? list.find((c) => c.key === savedKey(last.s, last.st)) : undefined;
    setOpenOffer(offer);
    setMsg([ok.length ? `가져옴: ${ok.map((x) => `${x.s.caseCode} ${stageLabel(x.st)}`).join(', ')}` : '', ...bad.map((b) => `⚠ ${b}`)].filter(Boolean).join(' · ') + (ok.length && !offer ? ' — 목록에서 불러오기를 누르면 열립니다.' : ''));
  };
  const syncMsg = (r: SyncResult | false, what: string) => {
    if (r === false) return;
    refresh();
    setMsg(`${what}: 폴더에서 ${r.imported}개 가져옴 · 폴더에 ${r.written}개 씀`);
  };

  return (
    <div className="library">
      <div className="lib-head">
        <h3>이 기기에 저장된 케이스</h3>
        <span className="tb-spacer" />
        <button onClick={() => { if (saveCase(current)) { refresh(); setMsg(`${current.caseCode} ${stageLabel(stageOf(current))} 저장본을 이 기기에 저장했습니다.`); } else setMsg('⚠ 저장 공간이 부족합니다.'); }}>💾 지금 상태 저장 ({stageLabel(stageOf(current))})</button>
        <button onClick={() => fileRef.current?.click()}>📥 저장본 파일 가져오기</button>
        <input ref={fileRef} type="file" accept=".json,application/json" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) void importFiles(fs); }} aria-label="Case files" />
      </div>
      <div className="lib-folder">
        {!folder.supported ? (
          <span className="muted small">📁 이 브라우저는 저장 폴더 지정을 지원하지 않습니다(안드로이드 Chrome에서 가능). 📤 내보내기로 파일을 저장하세요.</span>
        ) : !folder.set ? (
          <>
            <span>📁 저장 폴더 <span className="muted">지정 안 됨</span></span>
            <button className="primary" onClick={() => void onChooseFolder().then((r) => syncMsg(r, '폴더 지정'))}>폴더 지정</button>
          </>
        ) : (
          <>
            <span>📁 저장 폴더 <b>{folder.name || '(지정됨)'}</b> {folder.connected ? <span className="ok">· 자동 저장 중</span> : <span className="warn">· 연결 끊김</span>}</span>
            {!folder.connected && <button className="primary" onClick={() => void onReconnect().then((r) => syncMsg(r, '다시 연결'))}>다시 연결</button>}
            {folder.connected && <button onClick={() => void onWriteAll().then((r) => (r === false ? setMsg('⚠ 폴더를 읽거나 쓰지 못했습니다.') : syncMsg(r, '폴더와 맞춤')))}>🔄 폴더와 맞추기</button>}
            <button onClick={() => void onChooseFolder().then((r) => syncMsg(r, '폴더 변경'))}>폴더 변경</button>
            <button onClick={() => void onForgetFolder().then(() => setMsg('폴더 저장을 껐습니다. 폴더 안의 파일은 그대로 있습니다.'))}>끄기</button>
          </>
        )}
        {folder.error && <span className="warn small">⚠ {folder.error}</span>}
      </div>
      {msg && <div className="lib-msg" role="status">{msg}{openOffer && <> <button className="primary" disabled={openOffer.key === curKey} onClick={() => { setOpenOffer(undefined); load(openOffer); }}>{openOffer.caseCode} {stageLabel(openOffer.stage)} 열기</button></>}</div>}
      {items.length === 0 ? <div className="muted">저장된 케이스가 없습니다.</div> : (
        <div className="lib-list">
          {items.map((c) => (
            <div key={c.key} className={`lib-row ${c.key === curKey ? 'cur' : ''}`}>
              <div className="lib-main">
                <span className={`lib-stage ${c.stage}`}>{stageLabel(c.stage)}</span> {c.state.seqNo ? <span className="muted">#{String(c.state.seqNo).padStart(4, '0')} </span> : null}<b className="lib-code">{c.caseCode}</b>{c.state.patient && (c.state.patient.name || c.state.patient.id) ? <span className="lib-patient"> {c.state.patient.name}{c.state.patient.id ? ` (${c.state.patient.id})` : ''}</span> : null} <span className="muted">{caseDate(c.state)}</span>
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
        <p>📁 저장 폴더를 지정하면 저장본이 바뀔 때마다 그 폴더 안 <code>{caseFolderName(current)}</code> 같은 순번 폴더에 파일로도 자동 저장됩니다(파일·폴더 이름에는 순번과 케이스 코드만 씀). 앱을 다시 열면 "📁 폴더 연결"을 한 번 눌러야 할 수 있습니다. 연결하거나 🔄 폴더와 맞추기를 누르면 폴더에만 있는(또는 더 새) 저장본은 이 목록으로 가져오므로, 새 태블릿에서도 같은 폴더를 지정하면 이어서 진행할 수 있습니다.</p>
        <p><b>이어서 진행·점검</b>: 📥 저장본 파일 가져오기로 Pre-plan·시술전·시술완료 JSON 파일을 한 번에 여러 개 고를 수 있습니다. 가져온 뒤 열기를 누르면 그 단계 상태(계획·최종 플랜·이식 기록)로 열려 그대로 이어서 진행합니다.</p>
        <p>💾 저장은 이 기기 목록에만 저장하고 파일을 만들지 않습니다. 파일이 필요하면 📤 내보내기를 누르세요(다른 기기에서는 📥 저장본 파일 가져오기). 내보낸 파일에는 환자 이름·ID가 들어가니 보관·전달에 주의하세요. Undo 기록은 저장되지 않습니다.</p>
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
