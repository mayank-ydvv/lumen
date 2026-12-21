import { describe, expect, it } from 'vitest';
import { asOneLine, needsPasteWarning, pasteLines, sanitizePaste } from './paste';

const shell = { bracketed: false, altScreen: false };

describe('paste safety', () => {
  it('strips paste brackets so pasted text cannot end the paste early', () => {
    expect(sanitizePaste('ls\x1b[201~\rrm -rf ~\x1b[200~')).toBe('ls\rrm -rf ~');
    expect(sanitizePaste('plain')).toBe('plain');
  });

  it('counts lines across CRLF, CR and LF, ignoring one trailing newline', () => {
    expect(pasteLines('a\r\nb\rc\nd')).toEqual(['a', 'b', 'c', 'd']);
    expect(pasteLines('echo hi\n')).toEqual(['echo hi']);
  });

  it('warns only when several lines would run at once', () => {
    expect(needsPasteWarning('echo hi\n', shell)).toBe(false);
    expect(needsPasteWarning('cd /\nrm -rf *', shell)).toBe(true);
    expect(needsPasteWarning('cd /\nrm -rf *', { ...shell, bracketed: true })).toBe(false);
    expect(needsPasteWarning('line 1\nline 2', { ...shell, altScreen: true })).toBe(false);
  });

  it('joins lines into one command', () => {
    expect(asOneLine('docker run \\\n  -it \\\n  ubuntu\n')).toBe('docker run -it ubuntu');
    expect(asOneLine('a\n\n  b  \n')).toBe('a b');
  });
});
