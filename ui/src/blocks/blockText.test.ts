import { describe, expect, it } from 'vitest';
import { formatDuration, linesText, shareMarkdown, typedCommand, type TextLine } from './blockText';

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
  it('types single lines as they are', () => {
    expect(typedCommand('git status', false)).toBe('git status');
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
