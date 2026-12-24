import type { Theme } from '../themes/types';
import { legible, mix, over } from './color';

/** How much darker the window chrome is than the terminal, per theme kind. */
const SHADE = { dark: 0.22, light: 0.05 } as const;

/** WCAG AA for text, and AAA for the high-contrast themes. */
const AA = 4.5;
const AAA = 7;

export interface TextColors {
  text: string;
  /** Commands and names that stand out. */
  bright: string;
  muted: string;
  faint: string;
  accent: string;
  danger: string;
  ok: string;
  warn: string;
}

/** How much of the accent a selected row or a notice shows (`--color-accent-soft`). */
const SOFT = 0.2;

const chromeColor = (theme: Theme): string =>
  theme.chrome ?? mix(theme.terminal.background, '#000000', SHADE[theme.kind]);

/** The surfaces text is drawn on: chrome, terminal, raised, hovered, and a selected row in the
 * terminal's or the raised colour (`tokens.css`). */
export function surfaces(theme: Theme, accent: string): string[] {
  const { background: bg, foreground: fg } = theme.terminal;
  const raised = mix(bg, fg, 0.07);
  return [
    chromeColor(theme),
    bg,
    raised,
    mix(bg, fg, 0.11),
    over(accent, bg, SOFT),
    over(accent, raised, SOFT),
  ];
}

/** The window's text colours for a theme, readable on every surface even when the theme's own
 * colours are not (Solarized's text is made for its terminal background alone). */
export function textColors(theme: Theme): TextColors {
  const { background: bg, foreground: fg } = theme.terminal;
  const min = theme.highContrast ? AAA : AA;
  // The accent also tints the row it is read on, so a few rounds settle both.
  let accent = theme.accent;
  for (let round = 0; round < 8; round++) {
    const next = legible(accent, surfaces(theme, accent), min);
    if (next === accent) break;
    accent = next;
  }
  const on = surfaces(theme, accent);
  const read = (color: string) => legible(color, on, min);
  return {
    text: read(fg),
    bright: read(theme.bright ?? fg),
    muted: read(mix(fg, bg, 0.32)),
    faint: read(mix(fg, bg, 0.55)),
    accent,
    danger: read((theme.ownSignals && theme.terminal.red) ?? '#f0717d'),
    ok: read((theme.ownSignals && theme.terminal.green) ?? '#6fcf97'),
    warn: read('#f2b25c'),
  };
}

/** Behind a word that matters, like a highlighter pen. */
const markColor = (theme: Theme): string =>
  theme.kind === 'light' ? '#ffe58a' : mix(theme.terminal.background, '#facc15', 0.28);

/** Points the design tokens at `theme`. O(1); every surface updates through CSS. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  const { style } = root;
  style.setProperty('--t-bg', theme.terminal.background);
  style.setProperty('--t-mark', markColor(theme));
  style.setProperty('--t-fg', theme.terminal.foreground);
  style.setProperty('--t-shade', `${String(SHADE[theme.kind] * 100)}%`);
  if (theme.chrome === undefined) style.removeProperty('--t-chrome');
  else style.setProperty('--t-chrome', theme.chrome);
  for (const [name, color] of Object.entries(textColors(theme))) {
    style.setProperty(`--t-${name}`, color as string);
  }
  style.colorScheme = theme.kind;
  root.dataset.themeKind = theme.kind;
  root.dataset.contrast = theme.highContrast ? 'high' : 'normal';
}
