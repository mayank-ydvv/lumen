import { describe, expect, it } from 'vitest';
import { cdCommand, findLinks, folderOf } from './links';

const texts = (line: string) => findLinks(line).map((l) => `${l.kind}:${l.text}`);

describe('findLinks', () => {
  it('finds URLs and trims sentence punctuation and unbalanced brackets', () => {
    expect(texts('see https://example.com/a?b=1.')).toEqual(['url:https://example.com/a?b=1']);
    expect(texts('(docs at https://x.dev/guide)')).toEqual(['url:https://x.dev/guide']);
    expect(texts('https://en.wikipedia.org/wiki/Foo_(bar)')).toEqual([
      'url:https://en.wikipedia.org/wiki/Foo_(bar)',
    ]);
    expect(texts('"http://localhost:3000/",')).toEqual(['url:http://localhost:3000/']);
    expect(texts('https:// nothing')).toEqual([]);
  });

  it('does not report the path part of a URL as a path', () => {
    expect(texts('open https://github.com/org/repo/blob/main/src/a.ts now')).toEqual([
      'url:https://github.com/org/repo/blob/main/src/a.ts',
    ]);
  });

  it('finds absolute, home, relative and Windows paths with positions', () => {
    const links = findLinks(
      'error at src/main.rs:12:5 and ~/notes.md, /usr/bin/env, C:\\Users\\me',
    );
    expect(links.map((l) => [l.path, l.line, l.col])).toEqual([
      ['src/main.rs', 12, 5],
      ['~/notes.md', undefined, undefined],
      ['/usr/bin/env', undefined, undefined],
      ['C:\\Users\\me', undefined, undefined],
    ]);
    expect(links[0]?.text).toBe('src/main.rs:12:5');
  });

  it('finds bare file names only when a line number follows', () => {
    expect(texts('main.rs:40 failed')).toEqual(['path:main.rs:40']);
    expect(texts('version 1.2.3 of main.rs')).toEqual([]);
  });

  it('keeps .. but drops a sentence-ending dot, and skips number-only tokens', () => {
    expect(texts('go to ../.. or ./build.')).toEqual(['path:../..', 'path:./build']);
    expect(texts('ratio 1/2 on 2026/12/21')).toEqual([]);
  });

  it('reports offsets that slice back to the text', () => {
    const line = 'x https://a.io y ./b z';
    for (const l of findLinks(line)) expect(line.slice(l.start, l.end)).toBe(l.text);
  });
});

describe('cdCommand', () => {
  it('leaves a plain path as it is', () => {
    expect(cdCommand('zsh', '/Users/ada/my-app_2.0')).toBe('cd /Users/ada/my-app_2.0');
    expect(cdCommand('fish', '/tmp')).toBe('cd /tmp');
    expect(cdCommand('zsh', '/tmp/$HOME')).toBe(`cd -- '/tmp/$HOME'`);
    expect(cdCommand('zsh', '/tmp/~x')).toBe(`cd -- '/tmp/~x'`);
  });

  const nasty = `/tmp/a'b $(rm -rf ~) \`x\` "q" ; & | > %PATH% !x`;

  it('single-quotes for POSIX shells so nothing expands', () => {
    expect(cdCommand('zsh', '/tmp/my dir')).toBe(`cd -- '/tmp/my dir'`);
    expect(cdCommand('bash', nasty)).toBe(
      `cd -- '/tmp/a'\\''b $(rm -rf ~) \`x\` "q" ; & | > %PATH% !x'`,
    );
    expect(cdCommand('sh', '-rf')).toBe(`cd -- '-rf'`);
  });

  it('escapes backslash and quote for fish', () => {
    expect(cdCommand('fish', `/a\\b'c`)).toBe(`cd '/a\\\\b\\'c'`);
  });

  it('doubles every single-quote form for PowerShell', () => {
    expect(cdCommand('pwsh', `C:\\it's\u2019 $(x)`)).toBe(
      `Set-Location -LiteralPath 'C:\\it''s\u2019\u2019 $(x)'`,
    );
  });

  it('quotes for cmd but refuses what cmd would still expand', () => {
    expect(cdCommand('cmd', 'C:\\Program Files & co')).toBe('cd /d "C:\\Program Files & co"');
    expect(cdCommand('cmd', 'C:\\%PATH%')).toBeNull();
    expect(cdCommand('cmd', 'C:\\a"b')).toBeNull();
    expect(cdCommand('cmd', 'C:\\wow!')).toBeNull();
  });

  it('refuses control characters and unknown shells', () => {
    for (const shell of ['zsh', 'fish', 'pwsh', 'cmd']) {
      expect(cdCommand(shell, '/tmp/x\ny')).toBeNull();
      expect(cdCommand(shell, '/tmp/x\u001b[31m')).toBeNull();
      expect(cdCommand(shell, '/tmp/x\u009b')).toBeNull();
    }
    expect(cdCommand('nu', '/tmp')).toBeNull();
    expect(cdCommand('tcsh', '/tmp')).toBeNull();
    expect(cdCommand('wsl', '/tmp')).toBeNull();
  });
});

describe('folderOf', () => {
  it('returns the folder itself or the file’s parent', () => {
    expect(folderOf('/a/b', true)).toBe('/a/b');
    expect(folderOf('/a/b/c.txt', false)).toBe('/a/b');
    expect(folderOf('/c.txt', false)).toBe('/');
    expect(folderOf('C:\\x.txt', false)).toBe('C:\\');
    expect(folderOf('C:\\a\\x.txt', false)).toBe('C:\\a');
  });
});
