import { describe, expect, it } from 'vitest';
import {
  formatDuration,
  isTyping,
  linesText,
  promptText,
  shareMarkdown,
  typedCommand,
  type TextLine,
} from './blockText';

describe('formatDuration', () => {
  it('reads naturally at each scale', () => {
    expect([850, 4200, 42_000, 65_000, 7_380_000].map(formatDuration)).toEqual([
      '850ms',
      '4.2s',
      '42s',
      '1m 05s',
      '2h 03m',
    ]);
  });
});

const buffer =
  (rows: [string, boolean][]) =>
  (y: number): TextLine | undefined => {
    const row = rows[y];
    return row && { isWrapped: row[1], translateToString: () => row[0] };
  };

describe('linesText', () => {
  it('joins wrapped lines and drops trailing blank lines', () => {
    const get = buffer([
      ['$ ls', false],
      ['a-very-long-na', false],
      ['me.txt', true],
      ['b.txt', false],
      ['', false],
    ]);
    expect(linesText(get, 1, 4)).toBe('a-very-long-name.txt\nb.txt');
    expect(linesText(get, -3, 0)).toBe('$ ls');
    expect(linesText(get, 3, 99)).toBe('b.txt');
  });
});

describe('promptText', () => {
  const lines = (rows: [string, boolean][]) => (y: number) => {
    const row = rows[y];
    return (
      row && {
        isWrapped: row[1],
        translateToString: (trim?: boolean, from = 0, to?: number) =>
          trim === true ? row[0].trimEnd() : row[0].slice(from, to),
      }
    );
  };

  it("is the shell's prompt without the empty lines and a right side", () => {
    const get = lines([
      ['', false],
      ['', false],
      ['me@my-mac ~ %            14:05', false],
    ]);
    expect(promptText(get, 0, { line: 2, x: 14 })).toBe('me@my-mac ~ %');
  });

  it('puts several lines on one, and a wrapped line together again', () => {
    const get = lines([
      ['~/shop  main', false],
      ['❯ ', false],
      ['me@my-m', false],
      ['ac % ', true],
    ]);
    expect(promptText(get, 0, { line: 1, x: 2 })).toBe('~/shop main ❯');
    expect(promptText(get, 2, { line: 3, x: 5 })).toBe('me@my-mac %');
  });

  it('is empty for an empty prompt', () => {
    expect(promptText(lines([['', false]]), 0, { line: 0, x: 0 })).toBe('');
  });
});

describe('isTyping', () => {
  it("tells keys from the terminal's own replies", () => {
    expect(['a', '\x1b[H', '\x01', '\r', 'ls\r'].every(isTyping)).toBe(true);
    expect(
      ['\x1b[12;5R', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[0n', '\x1b[I', '\x1b[<0;3;4M'].some(
        isTyping,
      ),
    ).toBe(false);
  });
});

describe('shareMarkdown', () => {
  it('fences longer than any backtick run and notes a failure', () => {
    expect(shareMarkdown('ls', 'a\nb', 0)).toBe('```console\n$ ls\na\nb\n```');
    expect(shareMarkdown('cat x.md', 'has ```` inside', 1)).toBe(
      '`````console\n$ cat x.md\nhas ```` inside\n`````\n\nExited with code 1.',
    );
    expect(shareMarkdown(null, 'out', null)).toBe('```console\nout\n```');
  });
});

describe('typedCommand', () => {
  it('types plain lines as they are, or as one paste when the shell brackets pastes', () => {
    expect(typedCommand('git status', false)).toBe('git status');
    expect(typedCommand('git status', true)).toBe('\x1b[200~git status\x1b[201~');
  });
  it('never sends a tab unbracketed (it would complete a word)', () => {
    expect(typedCommand('printf "a\tb"', false)).toBeNull();
    expect(typedCommand('printf "a\tb"', true)).toBe('\x1b[200~printf "a\tb"\x1b[201~');
  });
  it('types leading spaces before the paste, so the command stays private in fish', () => {
    expect(typedCommand('  secret x', true)).toBe('  \x1b[200~secret x\x1b[201~');
    expect(typedCommand(' secret', false)).toBe(' secret');
  });
  it('sends several lines only as one bracketed paste', () => {
    expect(typedCommand('for f in *; do\necho $f\ndone', true)).toBe(
      '\x1b[200~for f in *; do\recho $f\rdone\x1b[201~',
    );
    expect(typedCommand('echo a\necho b', false)).toBeNull();
  });
  it('refuses control characters', () => {
    expect(typedCommand('ls\x1b[201~; rm -rf ~', true)).toBeNull();
    expect(typedCommand('ls\x03', true)).toBeNull();
    expect(typedCommand('echo \u009b31m', true)).toBeNull();
  });
});
