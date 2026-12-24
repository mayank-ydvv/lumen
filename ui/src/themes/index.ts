import {
  HIGH_CONTRAST_DARK,
  HIGH_CONTRAST_LIGHT,
  LUMEN_DARK,
  LUMEN_LIGHT,
  NOTEBOOK,
  NOTEBOOK_NIGHT,
} from './builtin';
import { AMBER, ECLIPSE, FOREST, MIDNIGHT, MINIMAL, MINIMAL_LIGHT, PHOSPHOR, SUN } from './moods';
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

export const DEFAULT_THEME = MINIMAL;

/** Every bundled theme, in gallery order. */
export const THEMES: readonly Theme[] = [
  MINIMAL,
  MINIMAL_LIGHT,
  SUN,
  ECLIPSE,
  MIDNIGHT,
  FOREST,
  AMBER,
  PHOSPHOR,
  NOTEBOOK,
  NOTEBOOK_NIGHT,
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

let added: readonly Theme[] = [];

/** Sets the themes that come from plugins. */
export function setPluginThemes(themes: readonly Theme[]): void {
  added = themes;
}

/** Bundled themes, then those of plugins. */
export const allThemes = (): readonly Theme[] => [...THEMES, ...added];

export function themeById(id: string): Theme {
  return allThemes().find((t) => t.id === id) ?? DEFAULT_THEME;
}
