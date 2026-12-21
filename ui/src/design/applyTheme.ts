import type { Theme } from '../themes/types';

/** How much darker the window chrome is than the terminal, per theme kind. */
const SHADE = { dark: '22%', light: '5%' } as const;

/** Points the design tokens at `theme`. O(1); every surface updates through CSS. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  const { style } = root;
  style.setProperty('--t-bg', theme.terminal.background);
  style.setProperty('--t-fg', theme.terminal.foreground);
  style.setProperty('--t-accent', theme.accent);
  style.setProperty('--t-shade', SHADE[theme.kind]);
  style.colorScheme = theme.kind;
  root.dataset.themeKind = theme.kind;
}
