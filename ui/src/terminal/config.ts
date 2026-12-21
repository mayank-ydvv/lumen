import type { ITerminalOptions } from '@xterm/xterm';
import type { Theme } from '../themes/types';

/** Lines kept above the viewport. xterm stores them in a fixed-size ring buffer. */
export const SCROLLBACK_LINES = 10_000;

/** Milliseconds to wait after the last container resize before resizing the PTY. */
export const RESIZE_DEBOUNCE_MS = 50;

/** Bundled JetBrains Mono first, so the terminal looks the same on every OS. */
export const FONT_FAMILY = [
  '"JetBrains Mono Variable"',
  '"SF Mono"',
  'Menlo',
  'Consolas',
  '"DejaVu Sans Mono"',
  '"Liberation Mono"',
  'monospace',
].join(', ');

export const FONT_SIZE = 13.5;

const isWindows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

/** xterm options for a theme. */
export function terminalOptions(theme: Theme): ITerminalOptions {
  return {
    allowProposedApi: true, // needed for the Unicode 11 width tables (emoji, CJK)
    scrollback: SCROLLBACK_LINES,
    fontFamily: FONT_FAMILY,
    fontSize: FONT_SIZE,
    lineHeight: 1.2,
    letterSpacing: 0,
    cursorBlink: true,
    cursorStyle: 'bar',
    cursorWidth: 2,
    cursorInactiveStyle: 'outline',
    drawBoldTextInBrightColors: false,
    minimumContrastRatio: 1,
    theme: theme.terminal,
    ...(isWindows ? { windowsPty: { backend: 'conpty' } } : {}),
  };
}
