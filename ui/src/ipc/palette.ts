import { commands, type PaletteMatch } from './bindings';

export type { PaletteMatch };

/** Ranks entries against what was typed, best first, with the matched characters. */
export const rankPalette = (query: string, items: string[]): Promise<PaletteMatch[]> =>
  commands.paletteRank(query, items);
