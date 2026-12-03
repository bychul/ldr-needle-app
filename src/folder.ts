// Optional on-device folder (File System Access API): the user picks a folder once, and every saved copy of a case is
// also written there as <케이스코드>/<file>.json. Supported where window.showDirectoryPicker exists
// (Chrome/Edge desktop, Chrome on Android); not on iPad/Safari, where export uses the share sheet instead.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CaseState } from './domain/types';
import { caseFileName, exportJson, fileStage, listSaved, parseCaseFile, saveCase, savedKey, type SaveStage } from './library';

type Perm = 'granted' | 'denied' | 'prompt';
type FileEntry = { kind: 'file'; name: string; getFile(): Promise<File> };
type DirHandle = {
  kind?: 'directory';
  name: string;
  values?(): AsyncIterable<DirHandle | FileEntry>;
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, o?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(d: string): Promise<void>; close(): Promise<void> }> }>;
  queryPermission?(o: { mode: 'readwrite' }): Promise<Perm>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<Perm>;
};
type PickerWindow = Window & { showDirectoryPicker?: (o?: { id?: string; mode?: 'readwrite'; startIn?: string }) => Promise<DirHandle> };

export const folderSupported = () => typeof window !== 'undefined' && typeof (window as PickerWindow).showDirectoryPicker === 'function';

// ---- tiny IndexedDB key/value store (directory handles can be stored there, not in localStorage) ----
const DB = 'ldr-needle-app', STORE = 'kv', KEY = 'caseFolder';
function idb<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => resolve(undefined);
      open.onsuccess = () => {
        const tx = open.result.transaction(STORE, mode);
        const r = f(tx.objectStore(STORE));
        r.onsuccess = () => resolve(r.result as T);
        r.onerror = () => resolve(undefined);
      };
    } catch {
      resolve(undefined);
    }
  });
}
const loadHandle = () => idb<DirHandle>('readonly', (s) => s.get(KEY));
const storeHandle = (h: DirHandle) => idb('readwrite', (s) => s.put(h, KEY));
const clearHandle = () => idb('readwrite', (s) => s.delete(KEY));

const perm = async (h: DirHandle): Promise<Perm> => (h.queryPermission ? h.queryPermission({ mode: 'readwrite' }) : 'granted');


/** Folder for one case: "0003_OR-2026-001" (no patient name in folder or file names). */
// Older builds named folders 0003_<caseCode>; those are still read when syncing (any subfolder is scanned).
export const caseFolderName = (s: CaseState) => s.caseCode;

async function writeOne(root: DirHandle, s: CaseState, stage: SaveStage) {
  const dir = await root.getDirectoryHandle(caseFolderName(s), { create: true });
  const fh = await dir.getFileHandle(caseFileName(s, stage), { create: true });
  const w = await fh.createWritable();
  await w.write(exportJson(s, stage));
  await w.close();
}

/** Every case file in the folder's case subfolders (0003_CODE/*.json). Unreadable files are skipped. */
async function readFolder(root: DirHandle): Promise<{ state: CaseState; stage: SaveStage; at: string }[]> {
  const out: { state: CaseState; stage: SaveStage; at: string }[] = [];
  if (!root.values) return out;
  for await (const d of root.values()) {
    if (d.kind !== 'directory' || !d.values) continue;
    for await (const f of d.values()) {
      if (f.kind !== 'file' || !/\.json$/i.test(f.name)) continue;
      try {
        const text = await (f as FileEntry).getFile().then((x) => x.text());
        const s = parseCaseFile(text);
        if (typeof s === 'string') continue;
        const at = (JSON.parse(text) as { exportedAt?: string }).exportedAt ?? '';
        out.push({ state: s, stage: fileStage(text, s), at });
      } catch { /* not a case file */ }
    }
  }
  return out;
}

export type SyncResult = { imported: number; written: number };

/**
 * Two-way sync between the device list and the folder: a copy only in the folder, or newer there, is taken into the
 * list (e.g. a new tablet or cleared browser); every list copy that is missing or older in the folder is written.
 */
async function syncFolder(root: DirHandle): Promise<SyncResult> {
  const files = await readFolder(root);
  const lib = new Map(listSaved().map((c) => [c.key, c]));
  const inFolder = new Map<string, string>();
  let imported = 0, written = 0;
  for (const f of files) {
    const key = savedKey(f.state, f.stage);
    const mine = lib.get(key);
    const same = mine && JSON.stringify(mine.state) === JSON.stringify(f.state);
    if (!same && (!mine || f.at > mine.savedAt)) {
      if (saveCase(f.state, f.at ? new Date(f.at) : new Date(), f.stage)) imported++;
      inFolder.set(key, '\uffff'); // now equal: nothing to write back
    } else if (!inFolder.has(key) || f.at > inFolder.get(key)!) inFolder.set(key, same ? '\uffff' : f.at);
  }
  for (const c of listSaved()) {
    const at = inFolder.get(c.key);
    if (at === undefined || c.savedAt > at) { await writeOne(root, c.state, c.stage); written++; }
  }
  return { imported, written };
}

export type FolderState = { supported: boolean; set: boolean; name?: string; connected: boolean; error?: string };

/** Folder status + actions for the UI. `write` is a no-op unless a folder is connected. */
export function useCaseFolder() {
  const [st, setSt] = useState<FolderState>({ supported: folderSupported(), set: false, connected: false });
  const [root, setRoot] = useState<DirHandle>();

  useEffect(() => {
    if (!folderSupported()) return;
    void loadHandle().then(async (h) => {
      if (!h) return;
      setRoot(h);
      setSt((x) => ({ ...x, set: true, name: h.name, connected: false }));
      if ((await perm(h).catch(() => 'prompt')) === 'granted') setSt((x) => ({ ...x, connected: true }));
    });
  }, []);

  const writeAll = useCallback((h: DirHandle) => syncFolder(h), []);

  const fail = (e: unknown) => setSt((x) => ({ ...x, connected: false, error: e instanceof Error ? e.message : String(e) }));

  /** Pick (or change) the folder, then write every saved copy into it. Must run from a tap. */
  const choose = useCallback(async () => {
    try {
      const h = await (window as PickerWindow).showDirectoryPicker!({ id: 'ldr-cases', mode: 'readwrite' });
      await storeHandle(h);
      setRoot(h);
      setSt({ supported: true, set: true, name: h.name, connected: true });
      return await writeAll(h);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false; // user cancelled
      fail(e);
      return false;
    }
  }, [writeAll]);

  /** After the app restarts the browser may ask again for permission (one tap); then catch up on all copies. */
  const pending = useRef<Promise<SyncResult | false>>(undefined);
  const reconnect = useCallback(async () => {
    if (!root) return choose();
    if (pending.current) return pending.current;
    const run = reconnectNow();
    pending.current = run;
    void run.finally(() => { pending.current = undefined; });
    return run;
  }, [root, choose]); // eslint-disable-line react-hooks/exhaustive-deps

  async function reconnectNow(): Promise<SyncResult | false> {
    if (!root) return false;
    try {
      const p = root.requestPermission ? await root.requestPermission({ mode: 'readwrite' }) : 'granted';
      if (p !== 'granted') return false;
      setSt((x) => ({ ...x, connected: true, error: undefined }));
      return await writeAll(root);
    } catch (e) {
      fail(e);
      return false;
    }
  }

  // No separate tap: while a folder is set but not connected, the first tap anywhere in the app asks the browser
  // again (requestPermission needs a tap). Chrome may then offer "방문할 때마다 허용" (Allow on every visit), and an
  // app installed to the home screen keeps the permission. Tried once per app start, so a refusal never nags.
  const tried = useRef(false);
  useEffect(() => {
    if (!root || !st.set || st.connected || tried.current) return;
    const onTap = (e: Event) => {
      if (tried.current) return;
      tried.current = true;
      off();
      // Folder buttons (📁 폴더 연결, 다시 연결, 폴더 지정/변경) do their own call.
      if (e.target instanceof Element && e.target.closest('[data-folder-btn]')) return;
      void reconnect();
    };
    const off = () => { window.removeEventListener('click', onTap, true); window.removeEventListener('keydown', onTap, true); };
    window.addEventListener('click', onTap, true);
    window.addEventListener('keydown', onTap, true);
    return off;
  }, [root, st.set, st.connected, reconnect]);

  // Chrome can drop the permission while the app sits in the background; recheck silently when it comes back.
  useEffect(() => {
    if (!root) return;
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      void perm(root).catch(() => 'prompt' as Perm).then((p) => setSt((x) => (x.connected === (p === 'granted') ? x : { ...x, connected: p === 'granted' })));
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [root]);

  const forget = useCallback(async () => {
    await clearHandle();
    setRoot(undefined);
    setSt({ supported: folderSupported(), set: false, connected: false });
  }, []);

  const write = useCallback(
    async (s: CaseState, stages: SaveStage[]) => {
      if (!root || !st.connected || !stages.length) return;
      try {
        for (const stage of stages) await writeOne(root, s, stage);
      } catch (e) {
        fail(e);
      }
    },
    [root, st.connected],
  );

  return { folder: st, choose, reconnect, forget, write, writeAllNow: (): Promise<SyncResult | false> => (root && st.connected ? writeAll(root).catch((e) => (fail(e), false as const)) : Promise.resolve(false as const)) };
}

/** Export without a folder: share sheet where available (iPad → "파일에 저장"), else a normal download. */
export async function shareOrDownload(name: string, text: string, download: (n: string, t: string, m: string) => boolean): Promise<boolean> {
  try {
    const file = new File([text], name, { type: 'application/json' });
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    if (!folderSupported() && nav.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      return true;
    }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return true; // closed the share sheet
  }
  return download(name, text, 'application/json');
}
