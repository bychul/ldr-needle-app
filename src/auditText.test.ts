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

describe('anchor changes in a move', () => {
  it('names the new side, or that the mark was cleared', () => {
    const s = ok(toggleAnchor(buildDemoCase(), 'b1.5'));
    const id = activeSlots(s).find((x) => x.hole === 'b1.5')!.id;
    const line = (hole: string) => { const e = ok(movePosition(s, id, hole)).audit.at(-1)!; return auditText(e.action, e.after); };
    expect(line('f2.0')).toContain('⚓Rt → ⚓Lt f2.0');
    expect(line('A1.5')).toContain('⚓Rt A1.5');
    expect(line('D1.0')).toContain('⚓Rt 앵커 해제');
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
    expect(f[1].derived).toBe(true);
    expect(f[2].snap!.s.filter((x) => x[4] === 1)).toHaveLength(1);
  });
});

describe('replay rebuilt from Before/After (records without snapshots)', () => {
  it('matches the recorded snapshots step by step', async () => {
    const { replayFrames } = await import('./domain/replay');
    const { swapAllocations, redo } = await import('./domain/actions');
    let s = buildDemoCase();
    const sl = () => activeSlots(s).sort((a, b) => a.displayNumber - b.displayNumber);
    const a0 = sl()[13], b0 = sl().find((x) => x.id !== a0.id && x.seedCount === a0.seedCount && x.displayNumber > 14)!;
    s = ok(swapAllocations(s, a0.id, b0.id));
    s = ok(removePosition(s, sl()[0].id));
    const free = Object.values(s.needles).find((n) => n.status === 'AVAILABLE')!;
    s = ok(addSlotWithNeedle(s, 'A1.0', free.id));
    s = ok(movePosition(s, sl()[2].id, 'G5.5'));
    s = ok(toggleAnchor(s, sl()[3].hole));
    s = ok(undo(s));
    s = ok(redo(s));
    s = ok(setPhase(s, 'IMPLANT'));
    s = ok(markImplantedQuick(s, sl()[0].id));
    s = ok(markImplantedQuick(s, sl()[1].id));
    s = ok(undo(s));
    const truth = replayFrames(s).map((f) => f.snap!);
    const old = { ...s, audit: s.audit.map(({ snap: _snap, ...e }) => e) };
    const rebuilt = replayFrames(old);
    const norm = (p: typeof truth[0]) => JSON.stringify({ p: p.p, a: [...p.a].sort(), s: p.s.map((x) => x.slice(0, 5)).sort((a, b) => Number(a[0]) - Number(b[0])) });
    rebuilt.forEach((f, i) => expect([f.event.action, norm(f.snap!)]).toEqual([s.audit[i].action, norm(truth[i])]));
    expect(rebuilt.slice(1, -1).every((f) => f.derived)).toBe(true);
  });
});
