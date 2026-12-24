import { describe, expect, it } from 'vitest';
import { THEMES, themeById } from '.';
import { surfaces, textColors } from '../design/applyTheme';
import { contrast, luminance } from '../design/color';

describe('themes', () => {
  it('are these, in this order', () => {
    const ids = THEMES.map((t) => t.id);
    expect(ids).toEqual(['minimal', 'minimal-light', 'sun', 'eclipse', 'midnight']);
  });

  it.each(THEMES.map((t) => [t.name, t] as const))('%s is readable', (_, theme) => {
    const { background, foreground } = theme.terminal;
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(theme.accent, background)).toBeGreaterThanOrEqual(3);
    expect(luminance(background) < 0.2).toBe(theme.kind === 'dark');
  });

  it.each(THEMES.flatMap(({ id }) => [[id, false] as const, [id, true] as const]))(
    '%s, high contrast %s: window text is readable',
    (id, highContrast) => {
      const theme = themeById(id, { ownThemes: [], highContrast });
      const colors = textColors(theme);
      for (const [name, color] of Object.entries(colors)) {
        for (const surface of surfaces(theme, colors.accent)) {
          const least = highContrast ? 7 : 4.5;
          expect(contrast(color as string, surface), name).toBeGreaterThanOrEqual(least);
        }
      }
    },
  );

  it('falls back to the standard theme for an unknown id', () => {
    expect(themeById('nope', { ownThemes: [], highContrast: false }).id).toBe('minimal');
  });
});
