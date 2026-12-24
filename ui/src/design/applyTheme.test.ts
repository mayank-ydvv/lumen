import { describe, expect, it } from 'vitest';
import { MIDNIGHT, MINIMAL_LIGHT } from '../themes/bundled';
import { applyTheme } from './applyTheme';

describe('applyTheme', () => {
  it('sets the token inputs and colour scheme', () => {
    const el = document.createElement('div');
    applyTheme(MINIMAL_LIGHT, el);
    expect(el.style.getPropertyValue('--t-bg')).toBe('#f7f7f5');
    expect(el.style.getPropertyValue('--t-accent')).toMatch(/^#[0-9a-f]{6}$/);
    expect(el.dataset.contrast).toBe('normal');
    expect(el.style.getPropertyValue('--t-shade')).toBe('5%');
    expect(el.dataset.themeKind).toBe('light');
    applyTheme(MIDNIGHT, el);
    expect(el.style.getPropertyValue('--t-shade')).toBe('22%');
    expect(el.style.getPropertyValue('--t-accent')).toBe(MIDNIGHT.accent);
  });
});
