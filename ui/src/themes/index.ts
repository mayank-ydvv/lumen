import type { OwnTheme } from '../ipc';
import { MINIMAL } from './bundled';
import { ownTheme, THEMES } from './own';
import type { Theme } from './types';

export { THEMES };
export type { Theme };

let added: readonly Theme[] = [];

/** Sets the themes that come from plugins. */
export function setPluginThemes(themes: readonly Theme[]): void {
  added = themes;
}

/** The person's own themes after the bundled ones, then those of plugins. */
export const allThemes = (own: readonly OwnTheme[]): readonly Theme[] => [
  ...THEMES,
  ...own.map(ownTheme),
  ...added,
];

const raised = new WeakMap<Theme, Theme>();

/** The same theme with all text at 7:1 or more. */
function withHighContrast(theme: Theme): Theme {
  let high = raised.get(theme);
  if (!high) raised.set(theme, (high = { ...theme, highContrast: true }));
  return high;
}

/** What to choose a theme by, from the settings. */
export interface Among {
  ownThemes: readonly OwnTheme[];
  highContrast: boolean;
}

/** The theme with this id, the standard one if there is none. */
export function themeById(id: string, { ownThemes, highContrast }: Among): Theme {
  const theme = allThemes(ownThemes).find((t) => t.id === id) ?? MINIMAL;
  return highContrast ? withHighContrast(theme) : theme;
}
