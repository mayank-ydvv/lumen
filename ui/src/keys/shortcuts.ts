import type { Os } from '../platform';

export type Action =
  | { type: 'newTab' }
  | { type: 'closeTab' }
  | { type: 'nextTab' }
  | { type: 'prevTab' }
  | { type: 'selectTab'; index: number };

/** The parts of a KeyboardEvent the shortcut table needs. */
export interface KeyInput {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * App shortcuts. macOS uses Cmd, which shells never see. Windows and Linux use
 * Ctrl+Shift so plain Ctrl keys (Ctrl+W deletes a word, Ctrl+T transposes) still reach
 * the shell, matching Windows Terminal and GNOME Terminal. O(1).
 */
export function matchShortcut(e: KeyInput, os: Os): Action | undefined {
  const mod = os === 'macos' ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey && !e.metaKey;
  if (e.altKey) return undefined;

  // Ctrl+Tab / Ctrl+Shift+Tab cycle tabs on every OS.
  if (e.ctrlKey && !e.metaKey && e.key === 'Tab') {
    return { type: e.shiftKey ? 'prevTab' : 'nextTab' };
  }
  if (!mod) return undefined;

  const letter = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : '';
  if (letter === 't' && (os !== 'macos' || !e.shiftKey)) return { type: 'newTab' };
  if (letter === 'w' && (os !== 'macos' || !e.shiftKey)) return { type: 'closeTab' };
  if (os === 'macos' && e.shiftKey && e.key === ']') return { type: 'nextTab' };
  if (os === 'macos' && e.shiftKey && e.key === '[') return { type: 'prevTab' };

  const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
  if (digit && (os === 'macos' ? !e.shiftKey : true)) {
    const n = Number(digit);
    return { type: 'selectTab', index: n === 9 ? -1 : n - 1 };
  }
  return undefined;
}
