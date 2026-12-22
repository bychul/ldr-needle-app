// VariSeed plan PDF → anonymized "AMC-xxxx.pdf" for seed source ordering, plus "AMC-xxxx.txt"
// (Source Location Export format) for ＋ 새 케이스 등록 in the app.
// Everything happens on this device: the file is read, rewritten and checked in the browser.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { analyze, anonymize, caseCodeFromFileName, verify, type Analysis, type Check, type PdfJsLike } from './redact';
import { sourceLocationFromPdf } from './sourceLocation';
import { parseSourceLocationTxt } from '../domain/csv';
import './anonymize.css';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

interface Txt { text: string; fileName: string; checks: Check[]; warnings: string[]; needles: number; seeds: number }
interface Out { bytes: Uint8Array; checks: Check[]; previews: string[]; replaced: number; fileName: string; txt: Txt | null; txtError: string }

/** Source Location .txt from the whole original PDF, checked with the app's own importer. */
async function makeTxt(bytes: Uint8Array, o: { name: string; pid: string; code: string }): Promise<Txt> {
  const r = await sourceLocationFromPdf(bytes, o.code);
  const p = parseSourceLocationTxt(r.txt);
  const flat = (s: string) => s.replace(/[\s,.\-_]+/g, '').toUpperCase();
  const hay = flat(r.txt);
  const words = new Set(r.txt.toUpperCase().split(/[^A-Z0-9가-힣]+/));
  const leaks = [
    ...[o.name, o.pid].filter((x) => flat(x).length >= 2 && hay.includes(flat(x))),
    ...o.name.toUpperCase().split(/[^A-Z0-9가-힣]+/).filter((w) => w.length >= 2 && words.has(w)),
  ];
  const checks: Check[] = [
    { ok: !leaks.length, label: '이름·등록번호가 들어 있지 않음', detail: leaks.length ? `발견: ${leaks.join(', ')}` : undefined },
    { ok: !p.errors.length, label: '앱의 새 케이스 가져오기로 읽힘', detail: p.errors.length ? p.errors.slice(0, 3).join(' / ') : `니들 ${p.holes.length}개` },
    { ok: Number.isNaN(r.headerSources) || r.headerSources === r.totalSeeds, label: 'seed 수가 PDF의 Sources와 같음', detail: `${r.totalSeeds} / ${Number.isNaN(r.headerSources) ? '?' : r.headerSources}` },
  ];
  return { text: r.txt, fileName: `${o.code.trim()}.txt`, checks, warnings: r.warnings, needles: r.needles.length, seeds: r.totalSeeds };
}

async function renderPages(bytes: Uint8Array): Promise<string[]> {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const urls: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1.5 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width; canvas.height = viewport.height;
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
    urls.push(canvas.toDataURL('image/png'));
  }
  await task.destroy();
  return urls;
}

function App() {
  const [src, setSrc] = useState<{ bytes: Uint8Array; fileName: string } | null>(null);
  const [info, setInfo] = useState<Analysis | null>(null);
  const [name, setName] = useState('');
  const [pid, setPid] = useState('');
  const [code, setCode] = useState('');
  const [keep, setKeep] = useState(0);
  const [out, setOut] = useState<Out | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (bytes: Uint8Array, o: { name: string; pid: string; code: string; keep: number }) => {
    setBusy(true); setError(''); setOut(null);
    try {
      const r = await anonymize(bytes, { name: o.name, pid: o.pid, code: o.code, keepCount: o.keep });
      const checks = await verify(pdfjs as unknown as PdfJsLike, r.bytes, { name: o.name, pid: o.pid, code: o.code, pages: r.pages });
      const previews = await renderPages(r.bytes);
      let txt: Txt | null = null, txtError = '';
      try { txt = await makeTxt(bytes, o); } catch (e) { txtError = e instanceof Error ? e.message : String(e); }
      setOut({ bytes: r.bytes, checks, previews, replaced: r.replaced, fileName: `${o.code.trim()}.pdf`, txt, txtError });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError(''); setOut(null); setInfo(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const a = await analyze(bytes);
      const c = caseCodeFromFileName(file.name);
      const k = a.keepCount || 1;
      setSrc({ bytes, fileName: file.name }); setInfo(a);
      setName(a.name); setPid(a.pid); setCode(c); setKeep(k);
      if (!a.keepCount) setError('Needle Loading Report 쪽을 찾지 못했습니다. 남길 쪽 수를 직접 정해 주세요.');
      else if (!a.name || !a.pid) setError('이름 또는 등록번호를 자동으로 찾지 못했습니다. 직접 입력한 뒤 변환해 주세요.');
      else if (!c) setError('파일 이름에서 번호를 찾지 못했습니다. 케이스 번호를 입력한 뒤 변환해 주세요.');
      else { setBusy(false); await run(bytes, { name: a.name, pid: a.pid, code: c, keep: k }); return; }
    } catch (e) {
      setError(`PDF를 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    }
    setBusy(false);
  };

  const allOk = !!out && out.checks.every((c) => c.ok);
  const txtOk = !!out?.txt && out.txt.checks.every((c) => c.ok);
  const blob = () => new Blob([out!.bytes.slice().buffer], { type: 'application/pdf' });
  const txtBlob = () => new Blob([out!.txt!.text], { type: 'text/plain' });
  const download = (b: Blob, fileName: string) => {
    const url = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = url; a.download = fileName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const save = () => download(blob(), out!.fileName);
  const saveTxt = () => download(txtBlob(), out!.txt!.fileName);
  const shareFiles = () => (out ? [
    ...(allOk ? [new File([blob()], out.fileName, { type: 'application/pdf' })] : []),
    ...(txtOk ? [new File([txtBlob()], out.txt!.fileName, { type: 'text/plain' })] : []),
  ] : []);
  const canShare = (() => { try { const f = shareFiles(); return f.length > 0 && !!navigator.canShare?.({ files: f }); } catch { return false; } })();
  const share = () => { const f = shareFiles(); if (f.length) navigator.share({ files: f, title: out!.fileName }).catch(() => {}); };

  return (
    <div className="an">
      <header>
        <a href="./" className="back">← 니들 앱</a>
        <h1>VariSeed PDF 익명화 <span className="muted">소스 주문용</span></h1>
      </header>
      <p className="muted small">
        VariSeed plan PDF에서 환자 이름과 등록번호를 케이스 번호로 바꾸고, 첫 쪽부터 Needle Loading Report까지만 남깁니다.
        같은 PDF로 앱의 ＋ 새 케이스 등록에 쓰는 Source Location 파일(.txt)도 만듭니다.
        파일은 이 기기 안에서만 처리되고 어디로도 전송되지 않습니다.
      </p>

      <label className="pick">
        <input type="file" accept="application/pdf,.pdf" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
        <span>📄 PDF 선택{src ? ` (${src.fileName})` : ''}</span>
      </label>

      {info && src && (
        <section className="card">
          <div className="grid">
            <label>지울 이름<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>지울 등록번호<input value={pid} onChange={(e) => setPid(e.target.value)} inputMode="numeric" /></label>
            <label>바꿀 케이스 번호<input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="AMC-0075" /></label>
            <label>남길 쪽<select value={keep} onChange={(e) => setKeep(Number(e.target.value))}>
              {info.titles.map((t, k) => <option key={k} value={k + 1}>1–{k + 1}쪽 (끝: {t.replace(/^VariSeed:\s*/, '').replace(/\s*\[Page \d+\]$/, '') || '제목 없음'})</option>)}
            </select></label>
          </div>
          <ol className="pages">
            {info.titles.map((t, k) => <li key={k} className={k < keep ? 'keep' : 'drop'}>{t || `${k + 1}쪽`}</li>)}
          </ol>
          <button className="primary" disabled={busy || !code.trim() || (!name.trim() && !pid.trim())} onClick={() => run(src.bytes, { name, pid, code, keep })}>
            {busy ? '처리 중…' : out ? '다시 변환' : '변환'}
          </button>
        </section>
      )}

      {busy && !info && <p className="muted">PDF 읽는 중…</p>}
      {error && <p className="err">{error}</p>}

      {out && (
        <section className="card">
          <h2>{allOk ? '✅ 검사 통과' : '⛔ 검사 실패: 저장할 수 없습니다'}</h2>
          <p className="muted small">결과 PDF를 다시 열어 글자를 추출한 뒤 확인했습니다. 바꾼 곳 {out.replaced}개.</p>
          <ul className="checks">
            {out.checks.map((c, k) => <li key={k} className={c.ok ? 'ok' : 'bad'}>{c.ok ? '✓' : '✗'} {c.label}{c.detail ? ` (${c.detail})` : ''}</li>)}
          </ul>
          <h2 className="sub">{out.txt ? (txtOk ? '✅' : '⛔') : '⛔'} Source Location 파일 {out.txt ? `(니들 ${out.txt.needles}개 · seed ${out.txt.seeds}개)` : ''}</h2>
          {out.txtError && <p className="err">만들지 못했습니다: {out.txtError}</p>}
          {out.txt && (
            <ul className="checks">
              {out.txt.checks.map((c, k) => <li key={k} className={c.ok ? 'ok' : 'bad'}>{c.ok ? '✓' : '✗'} {c.label}{c.detail ? ` (${c.detail})` : ''}</li>)}
              {out.txt.warnings.map((w, k) => <li key={`w${k}`} className="warn">⚠ {w}</li>)}
            </ul>
          )}
          <div className="actions">
            <button className="primary" disabled={!allOk} onClick={save}>💾 {out.fileName} 저장</button>
            {out.txt && <button className="primary" disabled={!txtOk} onClick={saveTxt}>💾 {out.txt.fileName} 저장</button>}
            {canShare && <button onClick={share}>📤 공유</button>}
          </div>
          <div className="previews">
            {out.previews.map((u, k) => <img key={k} src={u} alt={`${k + 1}쪽 미리보기`} />)}
          </div>
        </section>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
