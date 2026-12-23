import { SerializeAddon } from '@xterm/addon-serialize';
import { Terminal, type IMarker } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { BlockModel } from '../blocks/blockModel';
import { blockSpan } from '../blocks/blockLayout';
import type { ShellEvent } from '../ipc/pty';
import { parseBlocks, placeBlocks, saveBlocks } from './marks';

const terminal = (cols: number, scrollback = 1000) =>
  new Terminal({ cols, rows: 6, scrollback, allowProposedApi: true });
const write = (term: Terminal, text: string) =>
  new Promise<void>((done) => {
    term.write(text, done);
  });

/** A pane in which `commands` ran, each with its output, as the shell and its hooks print it. */
async function pane(cols: number, commands: [string, string, number][]) {
  const term = terminal(cols);
  const model = new BlockModel<IMarker>();
  let now = 0;
  const mark = (kind: ShellEvent['kind']) => {
    const at = () => ({ marker: term.registerMarker(0), x: term.buffer.active.cursorX });
    model.apply({ offset: 0, kind }, at, (now += 100));
  };
  for (const [command, output, exit] of commands) {
    mark({ kind: 'promptStart' });
    await write(term, '\r\n\r\n% ');
    mark({ kind: 'inputStart' });
    await write(term, `${command}\r\n`);
    mark({ kind: 'commandStart', command, truncated: false });
    await write(term, output);
    mark({ kind: 'commandEnd', exit });
  }
  return { term, model };
}

/** What each command's heading covers and what is below it. */
function shown(term: Terminal, model: BlockModel<IMarker>) {
  const buffer = term.buffer.normal;
  const text = (from: number, to: number) => {
    let all = '';
    for (let y = from; y < to; y++) {
      const line = buffer.getLine(y);
      all += (line?.isWrapped === true ? '' : '|') + (line?.translateToString(true) ?? '');
    }
    return all;
  };
  return model.blocks.map((b) => {
    const span = blockSpan(b, buffer.baseY + buffer.cursorY);
    if (!span?.head) throw new Error('no heading');
    const below = span.head.top + span.head.rows;
    return [
      ...[b.id, b.command, span.state, b.endedAt === null ? null : b.endedAt - b.startedAt],
      ...[text(span.head.top, below), text(below, span.bottom + 1)],
    ];
  });
}

async function restart(from: Awaited<ReturnType<typeof pane>>, cols: number) {
  const { term, model } = from;
  const serializer = new SerializeAddon();
  term.loadAddon(serializer);
  const last = term.buffer.normal.baseY + term.buffer.normal.cursorY - 1;
  const saved = saveBlocks(model.blocks, term.buffer.normal, term.cols, 0, last);
  const next = terminal(cols);
  await write(next, `${serializer.serialize({ range: { start: 0, end: last } })}\x1b[0m\r\n`);
  const again = new BlockModel<IMarker>();
  again.restore(placeBlocks(parseBlocks(JSON.parse(JSON.stringify(saved))), next));
  return { term: next, model: again };
}

const COMMANDS: [string, string, number][] = [
  ['ls', 'one\r\ntwo\r\n', 0],
  ['cd /tmp', '', 0],
  ['echo a long command that needs more than one row', `${'word '.repeat(20)}\r\nend\r\n`, 0],
  ['false', '', 1],
  ['npm test', '\x1b[31mred\x1b[0m\r\n\r\nlast\r\n', 2],
];

describe('commands after a restart', () => {
  it.each([40, 24, 90])('are where they were, in a pane of %i columns', async (cols) => {
    const before = await pane(40, COMMANDS);
    const after = await restart(before, cols);
    expect(shown(after.term, after.model)).toEqual(shown(before.term, before.model));
    expect(after.model.nextNumber).toBe(6);
    // And once more.
    const third = await restart(after, 40);
    expect(shown(third.term, third.model)).toEqual(shown(before.term, before.model));
  });

  it('one that was still running is over, without a result', async () => {
    const before = await pane(40, [['ls', 'one\r\n', 0]]);
    const block = before.model.blocks[0];
    if (block) Object.assign(block, { end: null, endedAt: null, exit: null });
    const { model } = await restart(before, 40);
    expect(model.running).toBeUndefined();
    expect(model.blocks[0]).toMatchObject({ command: 'ls', exit: null, endedAt: null });
  });

  it('only those whose lines are all saved come back', async () => {
    const { term, model } = await pane(40, COMMANDS);
    const buffer = term.buffer.normal;
    const saved = saveBlocks(model.blocks, buffer, 40, 1, buffer.baseY + buffer.cursorY - 1);
    expect(saved.map((b) => b.id)).toEqual([2, 3, 4, 5]);
  });

  it('nothing that isn’t as written is read', async () => {
    const { term, model } = await pane(40, COMMANDS);
    const buffer = term.buffer.normal;
    const saved = saveBlocks(model.blocks, buffer, 40, 0, buffer.baseY + buffer.cursorY - 1);
    expect(parseBlocks(saved)).toHaveLength(5);
    expect(parseBlocks([...saved].reverse())).toEqual([]);
    expect(parseBlocks([{ ...saved[0], prompt: [-1, 0] }])).toEqual([]);
    expect(parseBlocks([{ ...saved[0], command: 7 }])).toEqual([]);
    expect(parseBlocks({ length: 1 })).toEqual([]);
    expect(parseBlocks(undefined)).toEqual([]);
  });
});
