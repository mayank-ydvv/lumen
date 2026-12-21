import { describe, expect, it } from 'vitest';
import { chordOf, defaultKeymap, matchKey, type KeyInput } from './keymap';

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

  it('has no duplicate chords', () => {
    // A Map silently keeps the last duplicate; the table must not rely on that.
    expect(mac.size).toBe(2 + 2 + 2 + 9 + 2 + 4 + 1);
    expect(linux.size).toBe(2 + 2 + 9 + 2 + 4 + 1);
  });
});
