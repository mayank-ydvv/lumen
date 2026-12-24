import { describe, expect, it } from 'vitest';
import { allThemes } from '.';
import { surfaces, textColors } from '../design/applyTheme';
import { contrast } from '../design/color';
import type { OwnTheme } from '../ipc';
import { ECLIPSE, MINIMAL, SUN } from './bundled';
import { copyOf, fromText, hardToRead, isName, ownTheme, readColor, toText } from './own';

const moss: OwnTheme = {
  id: 'own-1',
  name: 'Moss',
  background: '#10201a',
  text: '#e8e0cc',
  accent: '#ff9040',
  base: 'minimal',
};

describe('own themes', () => {
  it('get everything else from three colours', () => {
    const theme = ownTheme(moss);
    expect(theme).toMatchObject({ id: 'own-1', name: 'Moss', kind: 'dark', accent: '#ff9040' });
    expect(theme.terminal).toMatchObject({ background: '#10201a', foreground: '#e8e0cc' });
    expect(theme.terminal.red).toBe(MINIMAL.terminal.red);
    expect(ownTheme(moss)).toBe(theme);
    expect(allThemes([moss]).at(-1)).toBe(theme);
  });

  it('take the light program colours on a light background, whatever they began with', () => {
    const light = ownTheme({ ...moss, background: '#fdf6e3', text: '#333333', base: 'eclipse' });
    expect(light.kind).toBe('light');
    expect(light.terminal.red).not.toBe(ECLIPSE.terminal.red);
    expect(light.letters).toBeUndefined();
  });

  it('keep the logo they began with, in the new accent', () => {
    const copy = copyOf(SUN, []);
    expect(ownTheme(copy).letters?.inks).toEqual(SUN.letters?.inks);
    const blue = ownTheme({ ...copy, accent: '#4aa3ff' });
    expect(blue.letters?.face).toBe('sun');
    expect(blue.letters?.inks[0]).toBe('#4aa3ff');
  });

  it('can always be read once the offered shades are taken, whatever was picked', () => {
    // A fixed row of odd choices, also greys in the middle and text like its background.
    let seed = 7;
    const color = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return `#${(seed >> 7).toString(16).padStart(6, '0').slice(-6)}`;
    };
    for (let i = 0; i < 400; i++) {
      let own = { ...moss, background: color(), text: color(), accent: color() };
      const picked = `${own.background} ${own.text} ${own.accent}`;
      for (let round = 0; round < 4; round++) {
        for (const { color: part, better } of hardToRead(own)) own = { ...own, [part]: better };
      }
      expect(hardToRead(own), picked).toEqual([]);
      const theme = ownTheme(own);
      const colors = textColors(theme);
      for (const [name, c] of Object.entries(colors)) {
        for (const on of surfaces(theme, colors.accent)) {
          expect(contrast(c as string, on), `${name}, ${picked}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('are copied under a new id and a free name', () => {
    const first = copyOf(SUN, []);
    expect(first).toMatchObject({ id: 'own-1', name: 'My theme', base: 'sun' });
    const second = copyOf(ownTheme(first), [first]);
    expect(second).toMatchObject({ id: 'own-2', name: 'My theme 2', base: 'sun' });
  });

  it('say what is hard to read, and offer the nearest shade that is not', () => {
    expect(hardToRead(moss)).toEqual([]);
    const grey = { ...moss, text: '#33443c', accent: '#1a3028' };
    const [text, accent] = hardToRead(grey);
    expect(text?.color).toBe('text');
    expect(accent?.color).toBe('accent');
    expect(hardToRead({ ...grey, text: text?.better ?? '', accent: accent?.better ?? '' })).toEqual(
      [],
    );
  });

  it('read colours as people write them', () => {
    expect(readColor(' 1A2b3C ')).toBe('#1a2b3c');
    expect(readColor('#abc')).toBe('#aabbcc');
    for (const bad of ['', 'red', '#12345', '#1234567', 'url(x)'])
      expect(readColor(bad)).toBeNull();
  });

  it('take only names the core takes too', () => {
    expect(isName('Nacht 夜')).toBe(true);
    const odd = [
      '\u202e',
      '\u200b',
      '\u3164',
      '\u034f',
      '\ufe0f',
      '\ufff9',
      '\u{e0041}',
      '\n',
      '\0',
    ];
    for (const c of odd) expect(isName(`a${c}b`), JSON.stringify(c)).toBe(false);
    expect(isName('  ')).toBe(false);
    expect(isName('x'.repeat(41))).toBe(false);
  });

  it('can be sent to someone as text', () => {
    expect(fromText(toText(moss), [])).toEqual(moss);
    expect(fromText(toText(moss), [moss])).toEqual({ ...moss, id: 'own-2', name: 'Moss 2' });
    const odd = JSON.stringify({ ...JSON.parse(toText(moss)), base: 'x', id: 'minimal', more: 1 });
    expect(fromText(odd, [])).toEqual(moss);
  });

  it('are refused when a part is missing or no colour', () => {
    const good = JSON.parse(toText(moss)) as object;
    for (const bad of [
      { ...good, accent: 'url(https://x.y)' },
      { ...good, name: 'a\u202eb' },
      { ...good, text: 5 },
      { name: 'x', background: '#000', text: '#fff', accent: '#fff' },
      null,
      [],
    ]) {
      expect(fromText(JSON.stringify(bad), [])).toBeNull();
    }
    expect(fromText('hello', [])).toBeNull();
  });
});
