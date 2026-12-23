import { describe, expect, it } from 'vitest';
import { BlockModel, type LineMarker } from './blockModel';
import { blockSpan, promptRows, spanAt, visibleSpans } from './blockLayout';

/** The `i`th item, failing the test if there is none. */
function nth<T>(items: readonly T[], i: number): T {
  const item = items[i];
  if (item === undefined) throw new Error(`no item ${String(i)}`);
  return item;
}

class Mark implements LineMarker {
  isDisposed = false;
  constructor(public line: number) {}
  dispose() {
    this.isDisposed = true;
    this.line = -1;
  }
}

/** Blocks of `size` lines each: prompt at `i * size`, output from the next line, end mark at
 * column 0 of the following block's prompt line (output ended with a newline). */
function model(count: number, size: number, runningLast = false) {
  const m = new BlockModel<Mark>();
  const at =
    (line: number, x = 0) =>
    () => ({ marker: new Mark(line), x });
  for (let i = 0; i < count; i++) {
    const top = i * size;
    m.apply({ offset: 0, kind: { kind: 'promptStart' } }, at(top), 0);
    m.apply({ offset: 0, kind: { kind: 'inputStart' } }, at(top, 2), 0);
    m.apply(
      { offset: 0, kind: { kind: 'commandStart', command: `c${String(i)}`, truncated: false } },
      at(top + 1),
      0,
    );
    if (!(runningLast && i === count - 1)) {
      m.apply({ offset: 0, kind: { kind: 'commandEnd', exit: i % 2 } }, at(top + size), 0);
    }
  }
  return m;
}

describe('visibleSpans', () => {
  it('returns only blocks crossing the viewport, including one starting above it', () => {
    const m = model(1000, 5);
    const spans = visibleSpans(m.blocks, 2502, 10, 5000);
    expect(spans.map((s) => [s.id, s.top, s.bottom])).toEqual([
      [501, 2500, 2504],
      [502, 2505, 2509],
      [503, 2510, 2514],
    ]);
    expect(spans.map((s) => s.state)).toEqual(['ok', 'failed', 'ok']);
    expect(spans[0]?.commandLine).toBe(2500);
  });

  it('a running block reaches the cursor', () => {
    const m = model(3, 5, true);
    const spans = visibleSpans(m.blocks, 0, 40, 30);
    expect(spans.at(-1)).toMatchObject({ id: 3, state: 'running', top: 10, bottom: 30 });
  });

  it('skips blocks whose lines were trimmed or cleared', () => {
    const m = model(4, 5);
    for (const b of m.blocks.slice(0, 2)) {
      b.prompt?.dispose();
      b.input?.marker.dispose();
      b.output.dispose();
      b.end?.marker.dispose();
    }
    expect(visibleSpans(m.blocks, 0, 100, 50).map((s) => s.id)).toEqual([3, 4]);
    expect(blockSpan(nth(m.blocks, 0), 50)).toBeNull();
  });

  // Regression: `cat` of a big file lost its bar and sticky header once its first line
  // left the scrollback.
  it('keeps a block whose start was trimmed, from the top of the buffer', () => {
    const m = model(3, 5, true);
    for (const b of m.blocks) {
      b.prompt?.dispose();
      b.input?.marker.dispose();
      b.output.dispose();
    }
    nth(m.blocks, 0).end?.marker.dispose();
    nth(m.blocks, 1).end?.marker.dispose();
    const running = visibleSpans(m.blocks, 9000, 40, 9039);
    expect(running).toMatchObject([{ id: 3, state: 'running', top: 0, bottom: 9039 }]);

    const at = (line: number) => () => ({ marker: new Mark(line), x: 0 });
    m.apply({ offset: 0, kind: { kind: 'commandEnd', exit: 0 } }, at(9039), 0);
    m.apply(
      { offset: 0, kind: { kind: 'commandStart', command: 'next', truncated: false } },
      at(9040),
      0,
    );
    // The next command drops the two that are gone, not the one still on screen.
    expect(m.blocks.map((b) => b.id)).toEqual([3, 4]);
    expect(blockSpan(nth(m.blocks, 0), 9050)).toMatchObject({ top: 0, bottom: 9038 });
  });

  it('output without a final newline keeps its last line', () => {
    const m = new BlockModel<Mark>();
    m.apply(
      { offset: 0, kind: { kind: 'commandStart', command: 'printf x', truncated: false } },
      () => ({ marker: new Mark(7), x: 0 }),
      0,
    );
    m.apply(
      { offset: 0, kind: { kind: 'commandEnd', exit: 0 } },
      () => ({ marker: new Mark(7), x: 1 }),
      0,
    );
    expect(blockSpan(nth(m.blocks, 0), 9)).toMatchObject({ top: 7, bottom: 7 });
    expect(spanAt(visibleSpans(m.blocks, 0, 20, 9), 7)?.id).toBe(1);
    expect(spanAt(visibleSpans(m.blocks, 0, 20, 9), 8)).toBeUndefined();
  });
});

describe('the lines a heading covers', () => {
  const at = (line: number, x = 0) => ({ marker: new Mark(line), x });
  const prompt = (start: number | null, startX: number, input: number) => ({
    start: start === null ? null : new Mark(start),
    startX,
    input: at(input, 3),
  });

  it('are those of the prompt and the command', () => {
    expect(promptRows(prompt(4, 0, 6), 7)).toEqual({ top: 4, rows: 3 });
    const [span] = visibleSpans(model(2, 5).blocks, 0, 40, 30);
    expect(span?.head).toEqual({ top: 0, rows: 1 });
  });

  it('leave out a line that ends the output before it', () => {
    expect(promptRows(prompt(4, 7, 6), 7)).toEqual({ top: 5, rows: 2 });
    expect(promptRows(prompt(4, 7, 4), 5)).toBeNull();
  });

  it('start at the input when only that is left, and are none when nothing is', () => {
    expect(promptRows(prompt(null, 0, 6), 7)).toEqual({ top: 6, rows: 1 });
    const gone = prompt(4, 0, 6);
    gone.start?.dispose();
    gone.input.marker.dispose();
    expect(promptRows(gone, 7)).toBeNull();
  });
});
