/** The logo as a picture made of letters, for the start page. */

/** Letters in one ink: an index into the theme's inks, or `null` for empty space. */
export interface Run {
  text: string;
  ink: number | null;
}
export type Face = 'sun' | 'eclipse';

export const COLS = 74;
export const ROWS = 37;
/** A letter is this much taller than wide, so that circles are round. */
const RATIO = 1.93;

type Cell = [letter: string, ink: number] | null;

/** Distance from a point to a line between two points. */
function toLine(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2);
  const t = Math.max(0, Math.min(1, along));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
}

/** The logo's five rings: distance, turned by, letter. */
const RINGS = [
  [63, 0, 'o'],
  [74, 0.5, 'o'],
  [85, 0, '+'],
  [95, 0.5, ':'],
  [105, 0, '.'],
] as const;
const DOTS = 28;

/** The winking face; its features are gaps. */
function sunFace(x: number, y: number): Cell {
  const r = Math.hypot(x, y);
  if (r > 52) return null;
  const eyes = Math.min(
    toLine(x, y, -30, -22, -12, -8),
    toLine(x, y, -30, 7, -12, -8),
    toLine(x, y, 26, -17, 26, 2),
  );
  const smile = Math.abs(Math.hypot(x - 3, y - 4) - 27) < 4.4 && y > 21;
  if (eyes < 6.2 || smile) return null;
  return [r > 47 ? '+' : r > 41 ? 'o' : 's', 0];
}

/** The sun covered: a glowing rim with rays, eyes and a grin in the dark. */
function eclipseFace(x: number, y: number): Cell {
  const r = Math.hypot(x, y);
  const eyes =
    Math.min(toLine(x, y, -29, -21, -11, -8), toLine(x, y, -29, 5, -11, -8)) < 4.6 ||
    (x > 18 && x < 30 && y < 2 && y > -11 - (x - 18) * 0.9);
  const grin = Math.hypot(x, y + 6) < 41 && Math.hypot(x, y + 25) > 49 && y > 11;
  if (eyes || grin) return ['#', 0];
  if (r < 51) return null;
  if (r < 56) return ['#', 0];
  if (r < 61) return ['s', 1];
  if (r > 66 + 32 * Math.abs(Math.cos(Math.atan2(x, -y) * 7)) ** 1.6) return null;
  const far = (r - 61) / 37;
  return far < 0.22 ? ['o', 2] : far < 0.45 ? ['+', 3] : [far < 0.72 ? ':' : '.', 4];
}

function draw(face: Face): Run[][] {
  const unit = (face === 'sun' ? 96 : 100) / (ROWS / 2); // the logo's units in a row
  const cx = (COLS - 1) / 2;
  const cy = (ROWS - 1) / 2;
  const inside = face === 'sun' ? sunFace : eclipseFace;
  const cells = Array.from({ length: ROWS }, (_, row) =>
    Array.from({ length: COLS }, (_, col) =>
      inside(((col - cx) * unit) / RATIO, (row - cy) * unit),
    ),
  );
  if (face === 'sun') {
    RINGS.forEach(([far, turn, letter], ink) => {
      for (let k = 0; k < DOTS; k++) {
        const angle = ((k + turn) * 2 * Math.PI) / DOTS;
        const row = cells[Math.round(cy - (far * Math.cos(angle)) / unit)];
        const col = Math.round(cx + (far * Math.sin(angle) * RATIO) / unit);
        if (row?.[col] === null) row[col] = [letter, ink];
      }
    });
  }
  return cells.map((row) => {
    const runs: Run[] = [];
    for (const cell of row) {
      const [text, ink] = cell ?? [' ', null];
      const last = runs.at(-1);
      if (last?.ink === ink) last.text += text;
      else runs.push({ text, ink });
    }
    return runs;
  });
}

const drawn = new Map<Face, Run[][]>();

/** The lines of the picture; drawn once. O(rows × columns). */
export function letters(face: Face): readonly (readonly Run[])[] {
  let lines = drawn.get(face);
  if (!lines) drawn.set(face, (lines = draw(face)));
  return lines;
}
