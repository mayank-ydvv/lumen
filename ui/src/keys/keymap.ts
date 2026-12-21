import type { Direction } from '../layout/tree';
import type { Os } from '../platform';

export type Action =
  | { type: 'newTab' }
  | { type: 'closePane' }
  | { type: 'nextTab' }
  | { type: 'prevTab' }
  | { type: 'selectTab'; index: number }
  | { type: 'splitRight' }
  | { type: 'splitDown' }
  | { type: 'focusPane'; dir: Direction }
  | { type: 'toggleZoom' };

/** The parts of a KeyboardEvent a chord is made of. */
export interface KeyInput {
  /** Character produced, used for letters so non-QWERTY layouts bind by label. */
  key: string;
  /** Physical key, used for everything else (digits, punctuation, arrows). */
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

const NAMED: Record<string, string> = {
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backslash: '\\',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
};

/** Physical key name: `KeyD` → `D`, `Digit1` → `1`, `BracketRight` → `]`. */
function keyName(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return NAMED[code] ?? code;
}

/**
 * Canonical chord string, modifiers in a fixed order: `Ctrl+Alt+Shift+Cmd+Key`.
 * Letters come from `key` so Cmd+W is the key labelled W on AZERTY or Dvorak too;
 * anything else (and letters that Alt turned into symbols on macOS) from the physical `code`.
 */
export function chordOf(e: KeyInput): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Cmd');
  parts.push(/^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : keyName(e.code));
  return parts.join('+');
}

export type Keymap = ReadonlyMap<string, Action>;

const DIRS: [string, Direction][] = [
  ['Left', 'left'],
  ['Right', 'right'],
  ['Up', 'up'],
  ['Down', 'down'],
];

function selectTabs(mod: string): [string, Action][] {
  return Array.from({ length: 9 }, (_, i) => [
    `${mod}+${String(i + 1)}`,
    { type: 'selectTab', index: i === 8 ? -1 : i },
  ]);
}

/**
 * Default bindings. macOS uses Cmd, which shells never see (iTerm2-style splits).
 * Windows and Linux use Ctrl+Shift, so plain Ctrl keys (Ctrl+W deletes a word,
 * Ctrl+D sends EOF) still reach the shell, matching Windows Terminal / GNOME Terminal.
 */
export function defaultKeymap(os: Os): Keymap {
  const common: [string, Action][] = [
    ['Ctrl+Tab', { type: 'nextTab' }],
    ['Ctrl+Shift+Tab', { type: 'prevTab' }],
  ];
  const mac: [string, Action][] = [
    ['Cmd+T', { type: 'newTab' }],
    ['Cmd+W', { type: 'closePane' }],
    ['Shift+Cmd+]', { type: 'nextTab' }],
    ['Shift+Cmd+[', { type: 'prevTab' }],
    ...selectTabs('Cmd'),
    ['Cmd+D', { type: 'splitRight' }],
    ['Shift+Cmd+D', { type: 'splitDown' }],
    ...DIRS.map(([k, dir]): [string, Action] => [`Alt+Cmd+${k}`, { type: 'focusPane', dir }]),
    ['Shift+Cmd+Enter', { type: 'toggleZoom' }],
  ];
  const other: [string, Action][] = [
    ['Ctrl+Shift+T', { type: 'newTab' }],
    ['Ctrl+Shift+W', { type: 'closePane' }],
    ...selectTabs('Alt'),
    ['Ctrl+Shift+D', { type: 'splitRight' }],
    ['Ctrl+Shift+E', { type: 'splitDown' }],
    ...DIRS.map(([k, dir]): [string, Action] => [`Ctrl+Shift+${k}`, { type: 'focusPane', dir }]),
    ['Ctrl+Shift+Enter', { type: 'toggleZoom' }],
  ];
  return new Map([...common, ...(os === 'macos' ? mac : other)]);
}

/** The action bound to a key press, if any. O(1). */
export function matchKey(e: KeyInput, keymap: Keymap): Action | undefined {
  return keymap.get(chordOf(e));
}
