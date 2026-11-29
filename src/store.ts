import { useCallback, useEffect, useState } from 'react';
import { buildDemoCase, type ExtraOrder } from './domain/demo';
import type { CaseState, Result } from './domain/types';

const KEY = 'ldr-needle-app:case:v2';

function load(): CaseState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as CaseState;
      if (s && s.schema === 1 && s.needles && Array.isArray(s.audit) && Array.isArray(s.extras)) return s;
    }
  } catch {
    /* storage unavailable (private mode / sandbox) — fall back to fresh demo */
  }
  return buildDemoCase();
}

export function useCaseStore() {
  const [state, setState] = useState<CaseState>(load);
  const [persisted, setPersisted] = useState(true);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      setPersisted(true);
    } catch {
      setPersisted(false);
    }
  }, [state]);
  /** Apply a pure domain result; returns the error (if any) so the UI can show it. */
  const apply = useCallback((r: Result) => {
    if (r.ok) setState(r.state);
    return r;
  }, []);
  const reset = useCallback((extras?: ExtraOrder[]) => setState(buildDemoCase({ extras })), []);
  return { state, setState, apply, reset, persisted };
}
