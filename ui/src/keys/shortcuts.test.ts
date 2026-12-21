import { describe, expect, it } from 'vitest';
import { matchShortcut, type KeyInput } from './shortcuts';

function key(code: string, mods: Partial<KeyInput> = {}, key = ''): KeyInput {
  return { key, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods };
}

describe('matchShortcut', () => {
  it('uses Cmd on macOS', () => {
    expect(matchShortcut(key('KeyT', { metaKey: true }), 'macos')).toEqual({ type: 'newTab' });
    expect(matchShortcut(key('KeyW', { metaKey: true }), 'macos')).toEqual({ type: 'closeTab' });
    expect(matchShortcut(key('Digit2', { metaKey: true }), 'macos')).toEqual({
      type: 'selectTab',
      index: 1,
    });
    expect(matchShortcut(key('Digit9', { metaKey: true }), 'macos')).toEqual({
      type: 'selectTab',
      index: -1,
    });
    expect(
      matchShortcut(key('BracketRight', { metaKey: true, shiftKey: true }, ']'), 'macos'),
    ).toEqual({ type: 'nextTab' });
  });

  it('leaves plain Ctrl keys to the shell on Windows and Linux', () => {
    expect(matchShortcut(key('KeyW', { ctrlKey: true }), 'linux')).toBeUndefined();
    expect(matchShortcut(key('KeyT', { ctrlKey: true }), 'windows')).toBeUndefined();
    expect(matchShortcut(key('KeyW', { ctrlKey: true, shiftKey: true }), 'linux')).toEqual({
      type: 'closeTab',
    });
    expect(matchShortcut(key('KeyT', { ctrlKey: true, shiftKey: true }), 'windows')).toEqual({
      type: 'newTab',
    });
  });

  it('cycles with Ctrl+Tab everywhere', () => {
    expect(matchShortcut(key('Tab', { ctrlKey: true }, 'Tab'), 'macos')).toEqual({
      type: 'nextTab',
    });
    expect(matchShortcut(key('Tab', { ctrlKey: true, shiftKey: true }, 'Tab'), 'linux')).toEqual({
      type: 'prevTab',
    });
  });

  it('ignores Alt chords and plain keys', () => {
    expect(matchShortcut(key('KeyT', { metaKey: true, altKey: true }), 'macos')).toBeUndefined();
    expect(matchShortcut(key('KeyT'), 'macos')).toBeUndefined();
  });
});
