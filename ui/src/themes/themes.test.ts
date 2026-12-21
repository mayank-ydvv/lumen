import { describe, expect, it } from 'vitest';
import { THEMES, themeById } from '.';

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('themes', () => {
  it('has unique ids and at least eight themes', () => {
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    expect(THEMES.length).toBeGreaterThanOrEqual(8);
  });

  it.each(THEMES.map((t) => [t.name, t] as const))('%s is readable', (_, theme) => {
    const { background, foreground } = theme.terminal;
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(theme.accent, background)).toBeGreaterThanOrEqual(3);
    expect(luminance(background) < 0.2).toBe(theme.kind === 'dark');
  });

  it('falls back to the default theme for an unknown id', () => {
    expect(themeById('nope').id).toBe('lumen-dark');
  });
});
