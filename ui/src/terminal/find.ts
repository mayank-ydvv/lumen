/** Pure helpers for find-in-pane: options, match colours, query checks. */
import type { Theme } from '../themes/types';

export interface FindOptions {
  caseSensitive: boolean;
  regex: boolean;
  wholeWord: boolean;
}

export const DEFAULT_FIND: FindOptions = { caseSensitive: false, regex: false, wholeWord: false };

/** Result counts from the search addon; `index` is -1 when there is no current match. */
export interface FindResults {
  index: number;
  count: number;
}

const HEX = /^#([0-9a-f]{6})$/i;

/** Mixes two `#rrggbb` colours, `t` of the way from `a` to `b`. Falls back to `a`. */
export function mixHex(a: string, b: string, t: number): string {
  const ma = HEX.exec(a)?.[1];
  const mb = HEX.exec(b)?.[1];
  if (ma === undefined || mb === undefined) return a;
  const channel = (i: number) => {
    const x = parseInt(ma.slice(i, i + 2), 16);
    const y = parseInt(mb.slice(i, i + 2), 16);
    return Math.round(x + (y - x) * t)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(2)}${channel(4)}`;
}

/** Match highlights in the theme's accent: a soft fill for every match, strong for the current. */
export function findDecorations(theme: Theme) {
  const bg = theme.terminal.background;
  const { accent } = theme;
  return {
    matchBackground: mixHex(bg, accent, 0.28),
    matchOverviewRuler: accent,
    activeMatchBackground: mixHex(bg, accent, 0.6),
    activeMatchBorder: accent,
    activeMatchColorOverviewRuler: accent,
  };
}

/** Whether a query can be searched: a regex query must compile. */
export function queryError(query: string, options: FindOptions): string | undefined {
  if (!options.regex || query === '') return undefined;
  try {
    new RegExp(query);
    return undefined;
  } catch {
    return 'Invalid regex';
  }
}

/** "3 of 12", "No results", or nothing for an empty query. */
export function resultLabel(query: string, results: FindResults | undefined): string {
  if (query === '' || results === undefined) return '';
  if (results.count === 0) return 'No results';
  // The addon stops counting at 1,000 matches.
  const total = results.count >= 1000 ? '1000+' : String(results.count);
  return results.index < 0 ? total : `${String(results.index + 1)} of ${total}`;
}
