// Optional on-device folder (File System Access API): the user picks a folder once, and every saved copy of a case is
// also written there as <순번>_<케이스코드>/<file>.json. Supported where window.showDirectoryPicker exists
// (Chrome/Edge desktop, Chrome on Android); not on iPad/Safari, where export uses the share sheet instead.
import { useCallback, useEffect, useState } from 'react';
import type { CaseState } from './domain/types';
import { caseFileName, exportJson, listSaved, type SaveStage } from './library';

type Perm = 'granted' | 'denied' | 'prompt';
type DirHandle = {
  name: string;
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

export const seqLabel = (s: CaseState) => (s.seqNo ? String(s.seqNo).padStart(4, '0') : '');
/** Folder for one case: "0003_OR-2026-001" (no patient name in folder or file names). */
export const caseFolderName = (s: CaseState) => [seqLabel(s), s.caseCode].filter(Boolean).join('_');

async function writeOne(root: DirHandle, s: CaseState, stage: SaveStage) {
  const dir = await root.getDirectoryHandle(caseFolderName(s), { create: true });
  const fh = await dir.getFileHandle(caseFileName(s, stage), { create: true });
  const w = await fh.createWritable();
  await w.write(exportJson(s, stage));
  await w.close();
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

  const writeAll = useCallback(async (h: DirHandle) => {
    for (const c of listSaved()) await writeOne(h, c.state, c.stage);
  }, []);

  const fail = (e: unknown) => setSt((x) => ({ ...x, connected: false, error: e instanceof Error ? e.message : String(e) }));

  /** Pick (or change) the folder, then write every saved copy into it. Must run from a tap. */
  const choose = useCallback(async () => {
    try {
      const h = await (window as PickerWindow).showDirectoryPicker!({ id: 'ldr-cases', mode: 'readwrite' });
      await storeHandle(h);
      setRoot(h);
      setSt({ supported: true, set: true, name: h.name, connected: true });
      await writeAll(h);
      return true;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false; // user cancelled
      fail(e);
      return false;
    }
  }, [writeAll]);

  /** After the app restarts the browser may ask again for permission (one tap); then catch up on all copies. */
  const reconnect = useCallback(async () => {
    if (!root) return choose();
    try {
      const p = root.requestPermission ? await root.requestPermission({ mode: 'readwrite' }) : 'granted';
      if (p !== 'granted') return false;
      setSt((x) => ({ ...x, connected: true, error: undefined }));
      await writeAll(root);
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }, [root, choose, writeAll]);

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

  return { folder: st, choose, reconnect, forget, write, writeAllNow: () => (root && st.connected ? writeAll(root).then(() => true, (e) => (fail(e), false)) : Promise.resolve(false)) };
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
