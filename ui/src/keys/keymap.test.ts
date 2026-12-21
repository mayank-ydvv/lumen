import { describe, expect, it } from 'vitest';
import { chordOf, defaultKeymap, matchKey, type KeyInput } from './keymap';

function key(code: string, mods: Partial<KeyInput> = {}): KeyInput {
  return { code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods };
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
