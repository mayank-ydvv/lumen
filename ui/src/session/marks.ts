/**
 * Where a pane's commands are in its saved output, so that the page's numbers and headings
 * come back after a restart. The pane may have another width by then, so a place is counted
 * in whole lines (as printed, before wrapping) and columns into such a line.
 */
import type { IBuffer, IMarker, Terminal } from '@xterm/xterm';
import type { At, Block, LineMarker } from '../blocks/blockModel';

/** Line, and columns into it. */
type Place = readonly [line: number, column: number];

export interface SavedBlock {
  id: number;
  command: string | null;
  truncated: boolean;
  cwd: string | null;
  startedAt: number;
  endedAt: number | null;
  exit: number | null;
  prompt: Place;
  input: Place;
  output: Place;
  /** `null`: it was still running. */
  end: Place | null;
}

/** Longer commands come back without their heading. */
const MAX_COMMAND = 4000;

/** Rows `first`…`last` of the buffer: the printed line each belongs to, and which of its rows
 * it is. O(rows). */
function printedLines(buffer: IBuffer, first: number, last: number): Place[] {
  const rows: Place[] = [];
  let line = -1;
  let part = 0;
  for (let y = first; y <= last; y++) {
    if (line >= 0 && buffer.getLine(y)?.isWrapped === true) part++;
    else {
      line++;
      part = 0;
    }
    rows.push([line, part]);
  }
  return rows;
}

/** The commands whose lines are all in rows `first`…`last`, the part that is saved.
 * O(rows + blocks). */
export function saveBlocks(
  blocks: readonly Block<LineMarker>[],
  buffer: IBuffer,
  cols: number,
  first: number,
  last: number,
): SavedBlock[] {
  // One more: a command's end is on the line after its output.
  const rows = printedLines(buffer, first, last + 1);
  const place = (marker: LineMarker | null | undefined, x: number): Place | null => {
    if (!marker || marker.isDisposed) return null;
    const row = rows[marker.line - first];
    return row ? [row[0], row[1] * cols + x] : null;
  };
  return blocks.flatMap((b) => {
    const prompt = place(b.prompt, b.promptX);
    const input = place(b.input?.marker, b.input?.x ?? 0);
    const output = place(b.output, 0);
    const end = place(b.end?.marker, b.end?.x ?? 0);
    if (!prompt || !input || !output || !b.placed || (b.end && !end)) return [];
    if (b.command !== null && b.command.length > MAX_COMMAND) return [];
    const { id, command, truncated, cwd, startedAt, endedAt, exit } = b;
    return [{ id, command, truncated, cwd, startedAt, endedAt, exit, prompt, input, output, end }];
  });
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isPlace = (v: unknown): v is Place => Array.isArray(v) && v.length === 2 && v.every(isCount);
const orNull = <T>(v: unknown, is: (v: unknown) => v is T): v is T | null => v === null || is(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isWhole = (v: unknown): v is number => Number.isSafeInteger(v);

function isSavedBlock(v: unknown): v is SavedBlock {
  return (
    isObject(v) &&
    isCount(v.id) &&
    orNull(v.command, isText) &&
    typeof v.truncated === 'boolean' &&
    orNull(v.cwd, isText) &&
    isWhole(v.startedAt) &&
    orNull(v.endedAt, isWhole) &&
    orNull(v.exit, isWhole) &&
    isPlace(v.prompt) &&
    isPlace(v.input) &&
    isPlace(v.output) &&
    orNull(v.end, isPlace)
  );
}

/** Reads a pane's commands from saved JSON; nothing if any of it isn't as written. O(n). */
export function parseBlocks(v: unknown): SavedBlock[] {
  if (!Array.isArray(v) || !v.every(isSavedBlock)) return [];
  const inOrder = v.every((b, i) => i === 0 || b.id > (v[i - 1]?.id ?? 0));
  return inOrder ? v : [];
}

/** Finds the saved commands again once their output was written to an empty terminal; the
 * cursor is on the line below it. O(rows + blocks). */
export function placeBlocks(saved: readonly SavedBlock[], term: Terminal): Block<IMarker>[] {
  const buffer = term.buffer.normal;
  const cursor = buffer.baseY + buffer.cursorY;
  const starts: number[] = [];
  printedLines(buffer, 0, cursor).forEach(([line, part], y) => {
    if (part === 0) starts[line] = y;
  });
  const at = ([line, column]: Place): At<IMarker> | null => {
    const y = (starts[line] ?? Infinity) + Math.floor(column / term.cols);
    if (y > cursor) return null;
    return { marker: term.registerMarker(y - cursor), x: column % term.cols };
  };
  return saved.flatMap((b) => {
    const [prompt, input, output] = [at(b.prompt), at(b.input), at(b.output)];
    const end = at(b.end ?? [starts.length - 1, 0]);
    if (!prompt || !input || !output || !end) {
      for (const mark of [prompt, input, output, end]) mark?.marker.dispose();
      return [];
    }
    return [
      {
        ...b,
        prompt: prompt.marker,
        promptX: prompt.x,
        input,
        output: output.marker,
        placed: true,
        end,
      },
    ];
  });
}
