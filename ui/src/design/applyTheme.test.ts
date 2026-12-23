import { describe, expect, it } from 'vitest';
import { LUMEN_DARK, LUMEN_LIGHT } from '../themes/builtin';
import { applyTheme } from './applyTheme';

describe('applyTheme', () => {
  it('sets the token inputs and colour scheme', () => {
    const el = document.createElement('div');
    applyTheme(LUMEN_LIGHT, el);
    expect(el.style.getPropertyValue('--t-bg')).toBe('#fbfaf7');
    expect(el.style.getPropertyValue('--t-accent')).toMatch(/^#[0-9a-f]{6}$/);
    expect(el.dataset.contrast).toBe('normal');
    expect(el.style.getPropertyValue('--t-shade')).toBe('5%');
    expect(el.dataset.themeKind).toBe('light');
    applyTheme(LUMEN_DARK, el);
    expect(el.style.getPropertyValue('--t-shade')).toBe('22%');
    expect(el.style.getPropertyValue('--t-accent')).toBe(LUMEN_DARK.accent);
  });
});
