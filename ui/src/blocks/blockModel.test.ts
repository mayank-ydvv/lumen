import { describe, expect, it } from 'vitest';
import type { ShellEvent } from '../ipc/pty';
import { BlockModel, MAX_BLOCKS, blockState, startLine, type LineMarker } from './blockModel';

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

type Kind = ShellEvent['kind'];
const ev = (kind: Kind): ShellEvent => ({ offset: 0, kind });
const A: Kind = { kind: 'promptStart' };
const B: Kind = { kind: 'inputStart' };
const C = (command: string | null): Kind => ({ kind: 'commandStart', command, truncated: false });
const D = (exit: number | null): Kind => ({ kind: 'commandEnd', exit });

/** Feeds events with the cursor at `line`, `x`. */
function feed(model: BlockModel<Mark>, line: number, x: number, ...kinds: Kind[]) {
  for (const k of kinds) model.apply(ev(k), () => ({ marker: new Mark(line), x }), 1000 + line);
}

describe('BlockModel', () => {
  it('builds a block from prompt, input, command and end marks', () => {
    const m = new BlockModel<Mark>();
    feed(m, 0, 0, { kind: 'cwd', path: '/repo' }, A);
    feed(m, 0, 2, B);
    feed(m, 1, 0, C('ls'));
    expect(blockState(nth(m.blocks, 0))).toBe('running');
    expect(m.running?.command).toBe('ls');
    feed(m, 3, 0, D(0), A);
    const block = nth(m.blocks, 0);
    expect(block).toMatchObject({
      command: 'ls',
      cwd: '/repo',
      exit: 0,
      startedAt: 1001,
      endedAt: 1003,
    });
    expect(blockState(block)).toBe('ok');
    expect(startLine(block)).toBe(0);
    expect(block.output.line).toBe(1);
    expect(block.end).toMatchObject({ marker: { line: 3 }, x: 0 });
    expect(m.running).toBeUndefined();
  });

  it('marks failures and unknown exits', () => {
    const m = new BlockModel<Mark>();
    feed(m, 0, 0, A, B, C('false'), D(1));
    feed(m, 1, 0, A, B, C('exec zsh'));
    feed(m, 2, 0, A); // the end mark never came
    expect(m.blocks.map(blockState)).toEqual(['failed', 'unknown']);
  });

  it('re-run is offered only at an empty prompt', () => {
    const m = new BlockModel<Mark>();
    expect(m.atEmptyPrompt(0, 2)).toBe(false);
    feed(m, 0, 0, A);
    feed(m, 0, 2, B);
    expect(m.atEmptyPrompt(0, 2)).toBe(true);
    expect(m.atEmptyPrompt(0, 5)).toBe(false); // something typed
    m.noteTyped('ls');
    expect(m.atEmptyPrompt(0, 2)).toBe(false); // typed, then the cursor went back (Home)
    m.noteTyped('\r');
    feed(m, 1, 0, A);
    feed(m, 1, 2, B);
    expect(m.atEmptyPrompt(1, 2)).toBe(true); // a new prompt starts clean
    feed(m, 0, 0, A);
    feed(m, 0, 2, B);
    feed(m, 1, 0, C('sleep 5'));
    expect(m.atEmptyPrompt(0, 2)).toBe(false); // running
  });

  it('a command without its prompt marks still makes a block', () => {
    const m = new BlockModel<Mark>();
    feed(m, 4, 0, C('make'), D(2));
    expect(m.blocks[0]).toMatchObject({ prompt: null, input: null, exit: 2 });
    expect(startLine(nth(m.blocks, 0))).toBe(4);
  });

  it('drops blocks scrolled out of the buffer and beyond the cap, disposing markers', () => {
    const m = new BlockModel<Mark>();
    feed(m, 0, 0, A, B, C('old'), D(0));
    const old = nth(m.blocks, 0);
    // Trimmed by xterm, end included (with its end still in the buffer it is kept).
    for (const mark of [old.prompt, old.input?.marker, old.output, old.end?.marker])
      mark?.dispose();
    feed(m, 1, 0, A, B, C('new'), D(0));
    expect(m.blocks.map((b) => b.command)).toEqual(['new']);
    for (let i = 0; i < MAX_BLOCKS + 5; i++) feed(m, i, 0, C(`c${String(i)}`), D(0));
    expect(m.blocks).toHaveLength(MAX_BLOCKS);
    const markers = new Set(m.blocks.flatMap((b) => [b.output, b.end?.marker]));
    expect(markers.size).toBe(2 * MAX_BLOCKS); // no marker is shared between blocks
    m.dispose();
    expect(m.blocks).toHaveLength(0);
  });

  it('an end mark with nothing running is ignored', () => {
    const m = new BlockModel<Mark>();
    feed(m, 0, 0, D(0), A);
    expect(m.blocks).toHaveLength(0);
    expect(m.seenMark).toBe(true);
  });

  it('tells a new prompt from the same one drawn again', () => {
    const m = new BlockModel<Mark>();
    feed(m, 0, 2, A, B);
    expect(m.promptId).toBe(1);
    m.noteTyped('ls');
    m.noteTyped('\x01'); // Ctrl+A: the cursor is back at the start
    feed(m, 0, 2, A, B); // resized: bash and fish repeat both marks
    expect(m.promptId).toBe(1);
    expect(m.atEmptyPrompt(0, 2)).toBe(false);

    m.noteTyped('\x03');
    feed(m, 1, 2, A, B);
    expect(m.promptId).toBe(2);
    expect(m.atEmptyPrompt(1, 2)).toBe(true);
    m.noteTyped('\f');
    feed(m, 0, 2, B);
    expect(m.atEmptyPrompt(0, 2)).toBe(true);

    // Lines inside a paste don't end the line; the Enter after it does.
    m.noteTyped('\x1b[200~a\rb\x1b[201~');
    feed(m, 0, 2, A, B);
    expect(m.promptId).toBe(2);
    m.noteTyped('\r');
    feed(m, 2, 2, A, B);
    expect(m.promptId).toBe(3);
  });

  it('counts the prompts since a command ended', () => {
    const m = new BlockModel<Mark>();
    feed(m, 0, 2, A, B, C('false'), D(1));
    expect(m.promptsSinceEnd).toBe(0);
    feed(m, 1, 2, A, B);
    expect(m.promptsSinceEnd).toBe(1);
    m.noteTyped('\r');
    feed(m, 2, 2, A, B);
    expect(m.promptsSinceEnd).toBe(2);
  });

  it('names a block after all the lines the input box sent (bash reports only the first)', () => {
    const m = new BlockModel<Mark>();
    const run = (sent: string, reported: string | null) => {
      feed(m, 0, 0, A);
      feed(m, 0, 2, B);
      m.noteSubmitted(sent);
      feed(m, 1, 0, { kind: 'commandStart', command: reported, truncated: false });
      feed(m, 2, 0, { kind: 'commandEnd', exit: 0 });
      return m.blocks.at(-1)?.command;
    };
    expect(run('echo one\necho two', 'echo one')).toBe('echo one\necho two');
    expect(run('ls', 'ls')).toBe('ls');
    expect(run(' secret\nx', null)).toBeNull();
    expect(run('echo onetwo\nx', 'echo one')).toBe('echo one');
  });

  it('keeps an empty prompt empty after Ctrl+C from the input box', () => {
    const m = new BlockModel<Mark>();
    feed(m, 0, 0, A);
    feed(m, 0, 2, B);
    m.noteCancelled();
    expect(m.atEmptyPrompt(0, 2)).toBe(true); // fish draws no new prompt
    feed(m, 1, 0, A);
    feed(m, 1, 2, B);
    expect(m.promptId).toBe(2);
  });
});
