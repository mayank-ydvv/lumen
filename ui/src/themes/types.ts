import type { ITheme } from '@xterm/xterm';

/** A terminal colour scheme plus the inputs the UI chrome derives from it. */
export interface Theme {
  id: string;
  name: string;
  kind: 'dark' | 'light';
  /** Focus rings, activity dots and the cursor. Must reach 3:1 against `background`. */
  accent: string;
  /** All window text reaches 7:1, edges are stronger, and program colours are adjusted. */
  highContrast?: true;
  /** Program colours are adjusted until they reach this contrast. */
  programContrast?: number;
  /** The title bar's colour; without it, a shade darker than the terminal. */
  chrome?: string;
  /** The window's red and green are the terminal's own. */
  ownSignals?: true;
  terminal: ITheme & { background: string; foreground: string };
}
