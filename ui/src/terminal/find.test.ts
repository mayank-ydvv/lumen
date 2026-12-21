import { describe, expect, it } from 'vitest';
import { THEMES } from '../themes';
import { DEFAULT_FIND, findDecorations, mixHex, queryError, resultLabel } from './find';

describe('find helpers', () => {
  it('mixes hex colours', () => {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#102030', '#102030', 0.3)).toBe('#102030');
    expect(mixHex('rgba(0,0,0,1)', '#ffffff', 0.5)).toBe('rgba(0,0,0,1)');
  });

  it('gives every theme #rrggbb match colours, as the addon requires', () => {
    for (const theme of THEMES) {
      const d = findDecorations(theme);
      expect(d.matchBackground).toMatch(/^#[0-9a-f]{6}$/i);
      expect(d.activeMatchBackground).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('flags broken regexes only in regex mode', () => {
    expect(queryError('a(b', DEFAULT_FIND)).toBeUndefined();
    expect(queryError('a(b', { ...DEFAULT_FIND, regex: true })).toBeDefined();
    expect(queryError('a(b)', { ...DEFAULT_FIND, regex: true })).toBeUndefined();
  });

  it('labels results', () => {
    expect(resultLabel('', { index: 0, count: 3 })).toBe('');
    expect(resultLabel('x', { index: -1, count: 0 })).toBe('No results');
    expect(resultLabel('x', { index: 2, count: 12 })).toBe('3 of 12');
    expect(resultLabel('x', { index: 0, count: 1000 })).toBe('1 of 1000+');
  });
});
