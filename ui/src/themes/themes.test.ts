import { describe, expect, it } from 'vitest';
import { THEMES, themeById } from '.';
import { surfaces, textColors } from '../design/applyTheme';
import { contrast, luminance } from '../design/color';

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

  it.each(THEMES.map((t) => [t.name, t] as const))('%s: window text is readable', (_, theme) => {
    const min = theme.highContrast ? 7 : 4.5;
    const colors = textColors(theme);
    for (const [name, color] of Object.entries(colors)) {
      for (const surface of surfaces(theme, colors.accent)) {
        expect(contrast(color as string, surface), name).toBeGreaterThanOrEqual(min);
      }
    }
  });

  it.each(THEMES.filter((t) => t.highContrast).map((t) => [t.name, t] as const))(
    '%s: every program colour reaches 7:1',
    (_, theme) => {
      const { background, cursorAccent, selectionBackground, ...inks } = theme.terminal;
      expect(cursorAccent).toBe(background);
      expect(
        contrast(theme.terminal.foreground, selectionBackground ?? background),
      ).toBeGreaterThanOrEqual(7);
      for (const [name, color] of Object.entries(inks)) {
        expect(contrast(color as string, background), name).toBeGreaterThanOrEqual(7);
      }
    },
  );

  it('falls back to the default theme for an unknown id', () => {
    expect(themeById('nope').id).toBe('lumen-dark');
  });
});
