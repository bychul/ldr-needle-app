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
