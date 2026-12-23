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
  terminal: ITheme & { background: string; foreground: string };
}
