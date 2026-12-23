// Readable one-line summaries of audit Before/After values for the Audit log screen.
// The stored audit events are unchanged (full JSON stays in saved copies and exported files).
type O = Record<string, unknown>;
const isObj = (x: unknown): x is O => !!x && typeof x === 'object' && !Array.isArray(x);

/** 화면 3 · #5 · 2 seeds · c2.5 */
function needleLine(o: O): string {
  const parts: string[] = [];
  if (typeof o.slot === 'number') parts.push(`화면 ${o.slot}`);
  if ('needle' in o) parts.push(o.needle == null ? '니들 없음' : `#${String(o.needle)}`);
  const seeds = o.seedCount ?? o.seeds;
  if (typeof seeds === 'number') parts.push(`${seeds} seeds`);
  if (typeof o.hole === 'string') parts.push(o.hole);
  if (isObj(o.seedChange) || (typeof o.seedChange === 'string' && o.seedChange)) parts.push('seed 수 변경');
  return parts.join(' · ');
}

const sideText = (side: unknown) => (side === 'L' ? 'Rt' : 'Lt');

const renumbered = (r: unknown) => {
  if (!isObj(r)) return '';
  const e = Object.entries(r);
  if (!e.length) return '';
  const list = e.slice(0, 3).map(([hole, ch]) => `${hole} ${String(ch)}`).join(', ');
  return e.length > 3 ? `화면번호 ${e.length}개 변경 (${list}, …)` : `화면번호 변경: ${list}`;
};

export function auditText(action: string, x: unknown): string {
  if (x == null) return '—';
  if (!isObj(x)) return String(x);
  // SWAP / MOVE: { "3": {needle, seeds}, "7": {...} }
  const keys = Object.keys(x);
  if (keys.length && keys.every((k) => /^\d+$/.test(k))) return keys.map((k) => `화면 ${k}: ${needleLine(x[k] as O)}`).join(' / ');
  if (action.startsWith('CASE_CREATED')) {
    const pre = Array.isArray(x.prePlan) ? x.prePlan as { seeds?: number }[] : [];
    return `pre-plan ${pre.length} needles · ${pre.reduce((a, p) => a + (p.seeds ?? 0), 0)} seeds · 총 ${String(x.needles ?? '?')} needles`;
  }
  if ('phase' in x) {
    const ph = x.phase === 'IMPLANT' ? '② 시술' : '① 계획';
    const anchors = Array.isArray(x.anchors) && x.anchors.length ? ` · 앵커 ${(x.anchors as { side?: string; hole?: string }[]).map((a) => `${a.side === 'L' ? 'Rt' : 'Lt'} ${a.hole}`).join(', ')}` : '';
    return ph + anchors;
  }
  if ('side' in x) return `${x.side === 'L' ? 'Rt' : 'Lt'} 앵커 ${x.hole == null ? (action === 'ANCHOR_CLEAR' ? '해제' : '없음') : String(x.hole)}`;
  if ('undoneEventId' in x || 'redoneEventId' in x) return String(x.action ?? '');
  if ('restored' in x) return '되돌림';
  if ('reapplied' in x) return '다시 적용';
  const out: string[] = [];
  if ('removed' in x && x.slot === undefined && x.removed) out.push(`${String(x.removed)} 위치 삭제`);
  const line = needleLine(x);
  if (line) out.push(line);
  if (isObj(x.fromSlot)) out.push(`(원래 ${needleLine(x.fromSlot)})`);
  if (typeof x.status === 'string' && !('slot' in x && x.status === 'RESERVED')) out.push(x.status === 'IMPLANTED' ? '이식됨' : x.status);
  if (Array.isArray(x.topUp)) out.push(`보충(${(x.topUp as unknown[]).map((n) => `#${String(n)}`).join(', ')} 위)`);
  if (isObj(x.anchorChange) && isObj(x.anchorChange.from)) {
    const { from, to } = x.anchorChange as { from: O; to: unknown };
    out.push(isObj(to) ? `⚓${sideText(from.side)}${to.side === from.side ? '' : ` → ⚓${sideText(to.side)}`} ${String(to.hole)}` : `⚓${sideText(from.side)} 앵커 해제`);
  }
  const rn = renumbered(x.renumbered);
  if (rn) out.push(rn);
  if (out.length) return out.join(' · ');
  const s = JSON.stringify(x);
  return s.length > 120 ? s.slice(0, 120) + '…' : s;
}
