import {
  DEFAULT_THEME,
  HIGH_CONTRAST_DARK,
  HIGH_CONTRAST_LIGHT,
  LUMEN_DARK,
  LUMEN_LIGHT,
} from './builtin';
import {
  CATPPUCCIN_MOCHA,
  DRACULA,
  GRUVBOX_DARK,
  NORD,
  SOLARIZED_DARK,
  SOLARIZED_LIGHT,
} from './community';
import type { Theme } from './types';

export type { Theme };
export { DEFAULT_THEME };

/** Every bundled theme, in gallery order. */
export const THEMES: readonly Theme[] = [
  LUMEN_DARK,
  LUMEN_LIGHT,
  CATPPUCCIN_MOCHA,
  DRACULA,
  NORD,
  GRUVBOX_DARK,
  SOLARIZED_DARK,
  SOLARIZED_LIGHT,
  HIGH_CONTRAST_DARK,
  HIGH_CONTRAST_LIGHT,
];

export function themeById(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? DEFAULT_THEME;
}
