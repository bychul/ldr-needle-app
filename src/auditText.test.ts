import { describe, expect, it } from 'vitest';
import { buildDemoCase } from './domain/demo';
import { activeSlots, addSlotWithNeedle, markImplantedQuick, movePosition, removePosition, setPhase, toggleAnchor, undo } from './domain/actions';
import type { CaseState } from './domain/types';
import type { Result } from './domain/types';
import { auditText } from './auditText';

const ok = (r: Result): CaseState => { if (!r.ok) throw new Error(r.error.message); return r.state; };

describe('readable audit summaries', () => {
  it('summarises common OR edits without JSON', () => {
    let s = buildDemoCase();
    const sl = () => activeSlots(s).sort((a, b) => a.displayNumber - b.displayNumber);
    s = ok(removePosition(s, sl()[0].id));
    const free = Object.values(s.needles).find((n) => n.status === 'AVAILABLE')!;
    s = ok(addSlotWithNeedle(s, 'A1.0', free.id));
    s = ok(movePosition(s, sl()[2].id, 'G5.5'));
    s = ok(toggleAnchor(s, sl()[3].hole));
    s = ok(setPhase(s, 'IMPLANT'));
    s = ok(markImplantedQuick(s, sl()[0].id));
    s = ok(undo(s));
    const lines = s.audit.map((e) => `${e.action}: ${auditText(e.action, e.before)} → ${auditText(e.action, e.after)}`);
    for (const l of lines) expect(l).not.toMatch(/[{}"]/);
    expect(lines.join('\n')).toMatch(/화면 \d+ · #\d+ · \d seeds/);
    console.log(lines.join('\n'));
  });
});

describe('replay of records made before snapshots', () => {
  it('shows needle numbers on the rebuilt pre-plan and the current state on the last step', async () => {
    const { replayFrames } = await import('./domain/replay');
    let s = buildDemoCase();
    s = ok(setPhase(s, 'IMPLANT'));
    s = ok(markImplantedQuick(s, activeSlots(s).sort((a, b) => a.displayNumber - b.displayNumber)[0].id));
    const old = { ...s, audit: s.audit.map(({ snap: _snap, ...e }) => e) }; // as stored by older builds
    const f = replayFrames(old);
    expect(f[0].snap!.s.every((x) => x[2] === String(x[0]))).toBe(true);
    expect(f[1].snap).toBeUndefined();
    expect(f[2].snap!.s.filter((x) => x[4] === 1)).toHaveLength(1);
  });
});
