/** Which blocks cross the viewport, and the lines each covers. Pure. */

import { blockState, startLine, type Block, type BlockState, type LineMarker } from './blockModel';

/** A block's lines in the buffer (absolute, inclusive). */
export interface Span {
  id: number;
  state: BlockState;
  exit: number | null;
  top: number;
  bottom: number;
  /** The line holding the command (where the exit badge goes). */
  commandLine: number;
  /** The lines of its prompt and command, which a heading can cover. */
  head: Rows | null;
}

/** Lines of the buffer: the first, and how many. */
export interface Rows {
  top: number;
  rows: number;
}

const lineOf = (marker: LineMarker | null | undefined): number | null =>
  marker && !marker.isDisposed && marker.line >= 0 ? marker.line : null;

/** The lines from where a prompt starts up to (not including) `end`; `null` when its start is
 * gone. A prompt that starts behind output leaves that line alone. O(1). */
export function promptRows(
  prompt: { start: LineMarker | null; startX: number; input: { marker: LineMarker } | null },
  end: number,
): Rows | null {
  const start = lineOf(prompt.start);
  const top = start === null ? lineOf(prompt.input?.marker) : start + (prompt.startX > 0 ? 1 : 0);
  return top === null || end <= top ? null : { top, rows: end - top };
}

/** The lines a block covers, or `null` once it has left the buffer. A running block reaches
 * the cursor; a finished one ends on the line before its end mark when output ended with a
 * newline (that line is the next prompt's). O(1). */
export function blockSpan(block: Block<LineMarker>, cursorLine: number): Span | null {
  const top = startLine(block);
  if (top < 0) return null;
  const { end } = block;
  let bottom = cursorLine;
  if (end) {
    if (end.marker.isDisposed || end.marker.line < 0) return null;
    bottom = end.x === 0 ? end.marker.line - 1 : end.marker.line;
  }
  const output = lineOf(block.output);
  const head =
    output === null
      ? null
      : promptRows({ start: block.prompt, startX: block.promptX, input: block.input }, output);
  return {
    id: block.id,
    state: blockState(block),
    exit: block.exit,
    top,
    bottom: Math.max(top, bottom),
    commandLine: lineOf(block.input?.marker) ?? top,
    head,
  };
}

/**
 * The spans of blocks that cross lines `viewportY` … `viewportY + rows - 1`, oldest first.
 * Blocks are in buffer order, so a binary search finds the last one starting in view and
 * the walk back stops at the first ending above it: O(log n + visible).
 */
export function visibleSpans(
  blocks: readonly Block<LineMarker>[],
  viewportY: number,
  rows: number,
  cursorLine: number,
): Span[] {
  const last = viewportY + rows - 1;
  let lo = 0;
  let hi = blocks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const block = blocks[mid];
    if (block && startLine(block) <= last) lo = mid + 1;
    else hi = mid;
  }
  const out: Span[] = [];
  for (let i = lo - 1; i >= 0; i--) {
    const block = blocks[i];
    const span = block && blockSpan(block, cursorLine);
    if (!span || span.bottom < viewportY) break;
    out.push(span);
  }
  return out.reverse();
}

/** The span holding buffer line `line`, if any. */
export function spanAt(spans: readonly Span[], line: number): Span | undefined {
  return spans.find((s) => s.top <= line && line <= s.bottom);
}
