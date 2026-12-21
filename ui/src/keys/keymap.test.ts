import { describe, expect, it } from 'vitest';
import {
  ACTION_IDS,
  buildKeymap,
  chordOf,
  defaultKeymap,
  formatChord,
  matchKey,
  resolveBindings,
  setOverride,
  type KeyInput,
} from './keymap';

function key(code: string, mods: Partial<KeyInput> = {}): KeyInput {
  const letter = /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase();
  return {
    key: letter ?? '',
    code,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  };
}

const mac = defaultKeymap('macos');
const linux = defaultKeymap('linux');

describe('chordOf', () => {
  it('orders modifiers and names physical keys', () => {
    expect(chordOf(key('KeyD', { metaKey: true, shiftKey: true }))).toBe('Shift+Cmd+D');
    expect(chordOf(key('BracketRight', { metaKey: true, shiftKey: true }))).toBe('Shift+Cmd+]');
    expect(chordOf(key('ArrowLeft', { ctrlKey: true, altKey: true }))).toBe('Ctrl+Alt+Left');
    expect(chordOf(key('Digit3', { altKey: true }))).toBe('Alt+3');
  });

  it('binds letters by their label, so AZERTY Cmd+W is the W key', () => {
    // On AZERTY the key labelled W sits where QWERTY has Z.
    expect(chordOf(key('KeyZ', { key: 'w', metaKey: true }))).toBe('Cmd+W');
    expect(chordOf(key('KeyW', { key: 'z', metaKey: true }))).toBe('Cmd+Z');
    // macOS Alt turns letters into symbols; fall back to the physical key.
    expect(chordOf(key('KeyD', { key: '∂', altKey: true, metaKey: true }))).toBe('Alt+Cmd+D');
  });
});

describe('default keymap', () => {
  it('uses Cmd on macOS', () => {
    expect(matchKey(key('KeyT', { metaKey: true }), mac)).toEqual({ type: 'newTab' });
    expect(matchKey(key('KeyW', { metaKey: true }), mac)).toEqual({ type: 'closePane' });
    expect(matchKey(key('KeyD', { metaKey: true }), mac)).toEqual({ type: 'splitRight' });
    expect(matchKey(key('KeyD', { metaKey: true, shiftKey: true }), mac)).toEqual({
      type: 'splitDown',
    });
    expect(matchKey(key('ArrowRight', { metaKey: true, altKey: true }), mac)).toEqual({
      type: 'focusPane',
      dir: 'right',
    });
    expect(matchKey(key('Digit9', { metaKey: true }), mac)).toEqual({
      type: 'selectTab',
      index: -1,
    });
    expect(matchKey(key('Comma', { metaKey: true }), mac)).toEqual({ type: 'openSettings' });
  });

  it('leaves plain Ctrl keys to the shell on Windows and Linux', () => {
    for (const code of ['KeyW', 'KeyT', 'KeyD', 'KeyE']) {
      expect(matchKey(key(code, { ctrlKey: true }), linux)).toBeUndefined();
    }
    expect(matchKey(key('KeyW', { ctrlKey: true, shiftKey: true }), linux)).toEqual({
      type: 'closePane',
    });
    expect(matchKey(key('KeyE', { ctrlKey: true, shiftKey: true }), linux)).toEqual({
      type: 'splitDown',
    });
    expect(matchKey(key('Digit2', { altKey: true }), linux)).toEqual({
      type: 'selectTab',
      index: 1,
    });
  });

  it('cycles tabs with Ctrl+Tab everywhere', () => {
    expect(matchKey(key('Tab', { ctrlKey: true }), mac)).toEqual({ type: 'nextTab' });
    expect(matchKey(key('Tab', { ctrlKey: true, shiftKey: true }), linux)).toEqual({
      type: 'prevTab',
    });
  });

  it.each(['lumen', 'vscode', 'iterm'] as const)(
    'the %s preset binds every chord to one action on every OS',
    (preset) => {
      for (const os of ['macos', 'windows', 'linux'] as const) {
        const all = Object.values(resolveBindings(preset, os)).flat();
        expect(new Set(all).size).toBe(all.length);
        expect(buildKeymap(preset, os).size).toBe(all.length);
      }
    },
  );
});

describe('overrides', () => {
  it('rebinds an action and takes the chord from its previous owner', () => {
    const b = resolveBindings('lumen', 'macos', [{ action: 'splitDown', chord: 'Cmd+D' }]);
    expect(b.splitDown).toEqual(['Cmd+D']);
    expect(b.splitRight).toEqual([]);
  });

  it('unbinds with null and ignores unknown actions', () => {
    const b = resolveBindings('lumen', 'linux', [
      { action: 'closePane', chord: null },
      { action: 'fromTheFuture', chord: 'Ctrl+Shift+W' },
    ]);
    expect(b.closePane).toEqual([]);
    expect(Object.keys(b)).toEqual(ACTION_IDS);
  });

  it('keeps one override per action', () => {
    const once = setOverride([], { action: 'newTab', chord: 'Cmd+N' });
    expect(setOverride(once, { action: 'newTab', chord: null })).toEqual([
      { action: 'newTab', chord: null },
    ]);
  });
});

describe('formatChord', () => {
  it('uses symbols on macOS and words elsewhere', () => {
    expect(formatChord('Alt+Shift+Cmd+Left', 'macos')).toBe('⌥⇧⌘←');
    expect(formatChord('Ctrl+Shift+D', 'windows')).toBe('Ctrl+Shift+D');
  });
});
