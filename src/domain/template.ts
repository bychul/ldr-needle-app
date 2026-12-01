// B-K template geometry (synthetic). Uppercase columns at whole cm, lowercase at half cm.
// Labels are case-sensitive: 'C' (-1.0 cm) and 'c' (-0.5 cm) are different holes.
export const COLUMNS = ['A', 'a', 'B', 'b', 'C', 'c', 'D', 'd', 'E', 'e', 'F', 'f', 'G'] as const;
export const ROWS = [1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0, 5.5, 6.0, 6.5, 7.0] as const;

export function columnX(col: string): number | undefined {
  const i = (COLUMNS as readonly string[]).indexOf(col);
  return i < 0 ? undefined : -3 + i * 0.5; // cm, D = 0
}

/** Parse hole label like 'C2.5'. Returns undefined if not on the template. */
export function parseHole(hole: string): { col: string; row: number; x: number; y: number } | undefined {
  const m = /^([A-Ga-g])(\d(?:\.\d)?)$/.exec(hole);
  if (!m) return undefined;
  const x = columnX(m[1]);
  const row = Number(m[2]);
  if (x === undefined || !(ROWS as readonly number[]).includes(row)) return undefined;
  return { col: m[1], row, x, y: row };
}
