import type { ITerminalOptions } from '@xterm/xterm';
import type { Settings } from '../ipc';
import type { Theme } from '../themes/types';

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

/** The user's font first (if any), then the bundled one and per-OS fallbacks. */
export function fontStack(family: string): string {
  const name = family.trim().replaceAll('"', '');
  return name ? `"${name}", ${FONT_FAMILY}` : FONT_FAMILY;
}

const isWindows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

/** The options a settings change may touch; applied live to open terminals. */
export function lookOptions(theme: Theme, settings: Settings): ITerminalOptions {
  return {
    theme: theme.terminal,
    fontFamily: fontStack(settings.fontFamily),
    fontSize: settings.fontSize,
    lineHeight: settings.lineHeight,
    cursorStyle: settings.cursorStyle,
    cursorBlink: settings.cursorBlink && !settings.reduceMotion,
    screenReaderMode: settings.screenReader,
    // Programs choose their own colours; some themes make them readable.
    minimumContrastRatio: theme.highContrast ? 7 : (theme.programContrast ?? 1),
    scrollback: settings.scrollback, // xterm keeps it in a fixed-size ring buffer
  };
}

/** xterm options for a new terminal. */
export function terminalOptions(theme: Theme, settings: Settings): ITerminalOptions {
  return {
    ...lookOptions(theme, settings),
    allowProposedApi: true, // needed for the Unicode 11 width tables (emoji, CJK)
    letterSpacing: 0,
    cursorWidth: 2,
    cursorInactiveStyle: 'outline',
    drawBoldTextInBrightColors: false,
    ...(isWindows ? { windowsPty: { backend: 'conpty' } } : {}),
  };
}
