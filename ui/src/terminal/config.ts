import type { ITerminalOptions, ITheme } from '@xterm/xterm';

/** Lines kept above the viewport. xterm stores them in a fixed-size ring buffer. */
export const SCROLLBACK_LINES = 10_000;

/** Milliseconds to wait after the last container resize before resizing the PTY. */
export const RESIZE_DEBOUNCE_MS = 50;

export const FONT_FAMILY = [
  'Menlo',
  '"SF Mono"',
  'Consolas',
  '"DejaVu Sans Mono"',
  '"Liberation Mono"',
  'monospace',
].join(', ');

/** Lumen Dark: the default theme until the theme gallery lands (Phase 1B). */
export const LUMEN_DARK: ITheme = {
  background: '#14161f',
  foreground: '#e8eaf2',
  cursor: '#f5c451',
  cursorAccent: '#14161f',
  selectionBackground: '#3a3f55',
  black: '#1d2030',
  red: '#f0717d',
  green: '#8bd49c',
  yellow: '#f5c451',
  blue: '#7aa7f7',
  magenta: '#c49cf2',
  cyan: '#6fd3e0',
  white: '#c9cdda',
  brightBlack: '#5c6178',
  brightRed: '#ff8f99',
  brightGreen: '#a6e6b4',
  brightYellow: '#ffd77a',
  brightBlue: '#9bbcff',
  brightMagenta: '#d8b8ff',
  brightCyan: '#94e6f0',
  brightWhite: '#ffffff',
};

const isWindows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

export const TERMINAL_OPTIONS: ITerminalOptions = {
  allowProposedApi: true, // needed for the Unicode 11 width tables (emoji, CJK)
  scrollback: SCROLLBACK_LINES,
  fontFamily: FONT_FAMILY,
  fontSize: 14,
  cursorBlink: true,
  theme: LUMEN_DARK,
  ...(isWindows ? { windowsPty: { backend: 'conpty' } } : {}),
};
