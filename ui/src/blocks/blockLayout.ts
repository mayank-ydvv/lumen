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
  const input = block.input?.marker;
  return {
    id: block.id,
    state: blockState(block),
    exit: block.exit,
    top,
    bottom: Math.max(top, bottom),
    commandLine: input && !input.isDisposed && input.line >= 0 ? input.line : top,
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
