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
  | { type: 'toggleZoom' }
  | { type: 'openSettings' }
  | { type: 'find' }
  | { type: 'toggleBroadcast' }
  | { type: 'searchAll' }
  | { type: 'history' }
  | { type: 'workflows' }
  | { type: 'saveWorkflow' }
  | { type: 'palette' }
  | { type: 'editInShell' }
  | { type: 'explainCommand' }
  | { type: 'buildCommand' }
  | { type: 'agentPanel' }
  | { type: 'gitPanel' }
  | { type: 'scriptsPanel' }
  | { type: 'dockerPanel' }
  | { type: 'lessons' }
  | { type: 'askAi' }
  | { type: 'askAiFailure' }
  | { type: 'toggleInputBox' }
  | { type: 'nextRegion' }
  | { type: 'tour' }
  | { type: 'sshServers' };

export type Preset = 'lumen' | 'vscode' | 'iterm';

interface ActionInfo {
  label: string;
  group: 'Tabs' | 'Panes' | 'Terminal' | 'App';
  action: Action;
}

const tab = (n: number): ActionInfo => ({
  label: n === 9 ? 'Go to last tab' : `Go to tab ${String(n)}`,
  group: 'Tabs',
  action: { type: 'selectTab', index: n === 9 ? -1 : n - 1 },
});
const focus = (dir: Direction, label: string): ActionInfo => ({
  label: `Focus pane ${label}`,
  group: 'Panes',
  action: { type: 'focusPane', dir },
});

/** Every bindable action, keyed by the stable id stored in settings. */
export const ACTIONS = {
  newTab: { label: 'New tab', group: 'Tabs', action: { type: 'newTab' } },
  nextTab: { label: 'Next tab', group: 'Tabs', action: { type: 'nextTab' } },
  prevTab: { label: 'Previous tab', group: 'Tabs', action: { type: 'prevTab' } },
  selectTab1: tab(1),
  selectTab2: tab(2),
  selectTab3: tab(3),
  selectTab4: tab(4),
  selectTab5: tab(5),
  selectTab6: tab(6),
  selectTab7: tab(7),
  selectTab8: tab(8),
  selectTab9: tab(9),
  splitRight: { label: 'Split right', group: 'Panes', action: { type: 'splitRight' } },
  splitDown: { label: 'Split down', group: 'Panes', action: { type: 'splitDown' } },
  closePane: { label: 'Close pane', group: 'Panes', action: { type: 'closePane' } },
  toggleZoom: { label: 'Zoom pane', group: 'Panes', action: { type: 'toggleZoom' } },
  focusLeft: focus('left', 'left'),
  focusRight: focus('right', 'right'),
  focusUp: focus('up', 'above'),
  focusDown: focus('down', 'below'),
  toggleBroadcast: {
    label: 'Broadcast input to all panes',
    group: 'Panes',
    action: { type: 'toggleBroadcast' },
  },
  find: { label: 'Find in pane', group: 'Terminal', action: { type: 'find' } },
  searchAll: { label: 'Search all tabs', group: 'Terminal', action: { type: 'searchAll' } },
  history: { label: 'Command history', group: 'Terminal', action: { type: 'history' } },
  workflows: { label: 'Workflows…', group: 'Terminal', action: { type: 'workflows' } },
  saveWorkflow: {
    label: 'Save the last command as a workflow',
    group: 'Terminal',
    action: { type: 'saveWorkflow' },
  },
  askAi: { label: 'Ask AI for a command…', group: 'Terminal', action: { type: 'askAi' } },
  askAiFailure: {
    label: 'Ask AI why the last command failed',
    group: 'Terminal',
    action: { type: 'askAiFailure' },
  },
  agentPanel: {
    label: 'Agent panel (runs Claude Code)',
    group: 'Terminal',
    action: { type: 'agentPanel' },
  },
  gitPanel: { label: 'Git panel', group: 'Terminal', action: { type: 'gitPanel' } },
  scriptsPanel: { label: 'Project scripts', group: 'Terminal', action: { type: 'scriptsPanel' } },
  dockerPanel: { label: 'Docker panel', group: 'Terminal', action: { type: 'dockerPanel' } },
  lessons: { label: 'Lessons', group: 'Terminal', action: { type: 'lessons' } },
  buildCommand: {
    label: 'Command builder…',
    group: 'Terminal',
    action: { type: 'buildCommand' },
  },
  explainCommand: {
    label: 'Explain this command',
    group: 'Terminal',
    action: { type: 'explainCommand' },
  },
  editInShell: {
    label: 'Edit in the shell',
    group: 'Terminal',
    action: { type: 'editInShell' },
  },
  toggleInputBox: {
    label: 'Turn the input box on or off',
    group: 'Terminal',
    action: { type: 'toggleInputBox' },
  },
  sshServers: { label: 'SSH servers…', group: 'Tabs', action: { type: 'sshServers' } },
  nextRegion: {
    label: 'Move the keyboard to the next part of the window',
    group: 'App',
    action: { type: 'nextRegion' },
  },
  tour: { label: 'Welcome tour', group: 'App', action: { type: 'tour' } },
  palette: { label: 'Command palette', group: 'App', action: { type: 'palette' } },
  openSettings: { label: 'Open settings', group: 'App', action: { type: 'openSettings' } },
} satisfies Record<string, ActionInfo>;

export type ActionId = keyof typeof ACTIONS;
export const ACTION_IDS = Object.keys(ACTIONS) as ActionId[];

export function isActionId(id: string): id is ActionId {
  return Object.hasOwn(ACTIONS, id);
}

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

const MODIFIER_CODES = /^(Shift|Control|Alt|Meta|OS|Fn|CapsLock)/;

/** True for a press of a modifier key alone, which is never a whole chord. */
export function isModifierOnly(e: KeyInput): boolean {
  return MODIFIER_CODES.test(e.code);
}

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

const MAC_SYMBOLS: Record<string, string> = {
  Ctrl: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Cmd: '⌘',
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
  Enter: '↩',
  Tab: '⇥',
};

/** How a chord is shown: `⌥⌘←` on macOS, `Ctrl+Shift+Left` elsewhere. */
export function formatChord(chord: string, os: Os): string {
  if (os !== 'macos') return chord.replace('Cmd', 'Win');
  return chord
    .split('+')
    .map((p) => MAC_SYMBOLS[p] ?? p)
    .join('');
}

type Bindings = Partial<Record<ActionId, string[]>>;

/** Lumen's defaults: iTerm2-style Cmd chords on macOS; Ctrl+Shift elsewhere, so plain
 * Ctrl keys (Ctrl+W deletes a word, Ctrl+D sends EOF) still reach the shell. */
function lumenBindings(os: Os): Bindings {
  const mac = os === 'macos';
  const m = mac ? 'Cmd' : 'Ctrl+Shift';
  const b: Bindings = {
    newTab: [`${m}+T`],
    closePane: [`${m}+W`],
    nextTab: mac ? ['Ctrl+Tab', 'Shift+Cmd+]'] : ['Ctrl+Tab'],
    prevTab: mac ? ['Ctrl+Shift+Tab', 'Shift+Cmd+['] : ['Ctrl+Shift+Tab'],
    splitRight: [`${m}+D`],
    splitDown: [mac ? 'Shift+Cmd+D' : 'Ctrl+Shift+E'],
    toggleZoom: [mac ? 'Shift+Cmd+Enter' : 'Ctrl+Shift+Enter'],
    focusLeft: [mac ? 'Alt+Cmd+Left' : 'Ctrl+Shift+Left'],
    focusRight: [mac ? 'Alt+Cmd+Right' : 'Ctrl+Shift+Right'],
    focusUp: [mac ? 'Alt+Cmd+Up' : 'Ctrl+Shift+Up'],
    focusDown: [mac ? 'Alt+Cmd+Down' : 'Ctrl+Shift+Down'],
    find: [`${m}+F`],
    searchAll: [mac ? 'Shift+Cmd+F' : 'Ctrl+Alt+Shift+F'],
    // Ctrl+R stays with the shell's own history search.
    history: [mac ? 'Shift+Cmd+H' : 'Ctrl+Shift+H'],
    // iTerm2's binding; elsewhere B for "broadcast".
    toggleBroadcast: [mac ? 'Alt+Cmd+I' : 'Ctrl+Shift+B'],
    // Ctrl+K stays with the shell (it deletes to the end of the line).
    palette: [mac ? 'Cmd+K' : 'Ctrl+Shift+P'],
    explainCommand: [mac ? 'Shift+Cmd+E' : 'Ctrl+Shift+X'],
    editInShell: [mac ? 'Ctrl+Cmd+E' : 'Ctrl+Alt+E'],
    // Plain F6 stays with programs such as htop and mc.
    nextRegion: [mac ? 'Cmd+F6' : 'Ctrl+F6'],
    openSettings: [mac ? 'Cmd+,' : 'Ctrl+,'],
  };
  for (let n = 1; n <= 9; n++) {
    b[`selectTab${String(n)}` as ActionId] = [`${mac ? 'Cmd' : 'Alt'}+${String(n)}`];
  }
  return b;
}

/** Differences from Lumen's defaults for each preset. */
function presetChanges(preset: Preset, os: Os): Bindings {
  const mac = os === 'macos';
  switch (preset) {
    case 'lumen':
      return {};
    case 'vscode':
      // VS Code's integrated terminal: Ctrl+Shift+` new, Cmd+\ / Ctrl+Shift+5 split,
      // Alt(+Cmd)+arrows between panes, Ctrl+PageUp/Down between terminals.
      return {
        newTab: ['Ctrl+Shift+`'],
        splitRight: [mac ? 'Cmd+\\' : 'Ctrl+Shift+5'],
        splitDown: [mac ? 'Shift+Cmd+\\' : 'Ctrl+Alt+Shift+5'],
        focusLeft: [mac ? 'Alt+Cmd+Left' : 'Alt+Left'],
        focusRight: [mac ? 'Alt+Cmd+Right' : 'Alt+Right'],
        focusUp: [mac ? 'Alt+Cmd+Up' : 'Alt+Up'],
        focusDown: [mac ? 'Alt+Cmd+Down' : 'Alt+Down'],
        nextTab: mac ? ['Shift+Cmd+]'] : ['Ctrl+PageDown'],
        prevTab: mac ? ['Shift+Cmd+['] : ['Ctrl+PageUp'],
      };
    case 'iterm':
      // iTerm2's bindings are Lumen's macOS ones; elsewhere Cmd becomes Ctrl+Shift.
      return mac
        ? {}
        : {
            splitDown: ['Ctrl+Alt+Shift+D'],
            focusLeft: ['Ctrl+Alt+Shift+Left'],
            focusRight: ['Ctrl+Alt+Shift+Right'],
            focusUp: ['Ctrl+Alt+Shift+Up'],
            focusDown: ['Ctrl+Alt+Shift+Down'],
          };
  }
}

/** One user change: bind `action` to exactly `chord`, or unbind it (`null`). */
export interface Override {
  action: string;
  chord: string | null;
}

/** Effective chords per action: preset, then the user's overrides in order. A chord
 * an override claims is taken from whichever action had it. O(a + o·a) for a actions. */
export function resolveBindings(
  preset: Preset,
  os: Os,
  overrides: readonly Override[] = [],
): Record<ActionId, string[]> {
  const base = { ...lumenBindings(os), ...presetChanges(preset, os) };
  const out = Object.fromEntries(ACTION_IDS.map((id) => [id, [...(base[id] ?? [])]])) as Record<
    ActionId,
    string[]
  >;
  for (const { action, chord } of overrides) {
    if (!isActionId(action)) continue; // an action removed in a newer Lumen
    if (chord !== null) {
      for (const id of ACTION_IDS) out[id] = out[id].filter((c) => c !== chord);
    }
    out[action] = chord === null ? [] : [chord];
  }
  return out;
}

export type Keymap = ReadonlyMap<string, ActionId>;

export function buildKeymap(preset: Preset, os: Os, overrides: readonly Override[] = []): Keymap {
  const map = new Map<string, ActionId>();
  for (const [id, chords] of Object.entries(resolveBindings(preset, os, overrides))) {
    for (const chord of chords) map.set(chord, id as ActionId);
  }
  return map;
}

/** Lumen's own keymap for an OS. */
export function defaultKeymap(os: Os): Keymap {
  return buildKeymap('lumen', os);
}

/** The action bound to a key press, if any. O(1). */
export function matchKey(e: KeyInput, keymap: Keymap): Action | undefined {
  const id = keymap.get(chordOf(e));
  return id && ACTIONS[id].action;
}

/** Adds or replaces the override for `action`, keeping one entry per action. */
export function setOverride(overrides: readonly Override[], next: Override): Override[] {
  return [...overrides.filter((o) => o.action !== next.action), next];
}
