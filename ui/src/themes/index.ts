import { DEFAULT_THEME, LUMEN_DARK, LUMEN_LIGHT } from './builtin';
import type { Theme } from './types';

export type { Theme };
export { DEFAULT_THEME };

/** Every bundled theme, in gallery order. */
export const THEMES: readonly Theme[] = [LUMEN_DARK, LUMEN_LIGHT];

export function themeById(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? DEFAULT_THEME;
}
