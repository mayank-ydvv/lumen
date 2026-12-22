import { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { MOVES, typedLines } from './typedLine';

/** Shows `screen` in a 20-column terminal with the prompt `$ ` and reads the command back. */
async function read(screen: string, moved = false): Promise<string[]> {
  const term = new Terminal({ cols: 20, rows: 6, allowProposedApi: true });
  await new Promise<void>((done) => {
    term.write(`old output\r\n$ ${screen}`, done);
  });
  return typedLines(term.buffer.active, 20, { line: 1, x: 2 }, moved);
}

describe('typedLines', () => {
  it('reads up to the cursor, across wrapped lines', async () => {
    expect(await read('ls -la')).toEqual(['ls -la']);
    expect(await read('rm -rf /some/long/path/here x')).toEqual(['rm -rf /some/long/path/here x']);
    expect(await read('')).toEqual([]);
  });

  it('leaves out a grey suggestion after the cursor', async () => {
    expect(await read('rm -rf /tmp/x\x1b[5D')).toEqual(['rm -rf /']);
  });

  it('reads the whole line too when the cursor moved, without a right-side prompt', async () => {
    expect(await read('rm -rf /\x1b[8D', true)).toEqual(['', 'rm -rf /']);
    expect(await read('rm x      ~/dir\x1b[11D', true)).toEqual(['rm x', 'rm x      ~/dir']);
    expect(await read('rm x         ~/di\x1b[13D', true)).toEqual(['rm x', 'rm x']);
  });

  it('drops the prompts of further lines', async () => {
    expect(await read('rm \\\r\n> -rf /')).toEqual(['rm \\\n-rf /']);
    expect(await read('a &&\r\ncmdand> b')).toEqual(['a &&\nb']);
    expect(await read('for x\r\nfor do> echo hi > f')).toEqual(['for x\necho hi > f']);
  });
});

it('knows the keys that move the cursor', () => {
  for (const key of ['\x1b[D', '\x01', '\x12', '\x1bb']) expect(MOVES.test(key)).toBe(true);
  for (const key of ['a', '\r', '\t', '\x7f', 'é']) expect(MOVES.test(key)).toBe(false);
});
