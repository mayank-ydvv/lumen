import { describe, expect, it } from 'vitest';
import {
  commandBox,
  dockHeight,
  fitsLarge,
  headingLabel,
  Headings,
  minimalLabel,
  type HeadingFrame,
} from './headings';

const frame: HeadingFrame = {
  rule: 64,
  text: 80,
  rowHeight: 20,
  width: 800,
  background: '#ffffff',
  fontFamily: 'monospace',
  fontSize: 13.5,
};

describe('headings', () => {
  it('says how a command ended', () => {
    expect(headingLabel('running', null, null)).toBe('Running');
    expect(headingLabel('ok', 0, 12)).toBe('0.1 s');
    expect(headingLabel('ok', 0, 65_000)).toBe('1m 05s');
    expect(headingLabel('failed', 1, 3210)).toBe('Failed after 3.2 s');
    expect(headingLabel('failed', 130, 3210)).toBe('Stopped after 3.2 s');
  });

  it('says less in the minimal look', () => {
    expect(minimalLabel('running', null, null, '16:38')).toBe('running   16:38');
    expect(minimalLabel('ok', 0, 400, '16:38')).toBe('16:38');
    expect(minimalLabel('ok', 0, 2400, '16:38')).toBe('2.4 s   16:38');
    expect(minimalLabel('failed', 1, 2400, '16:38')).toBe('failed   16:38');
    expect(minimalLabel('failed', 130, 2400, '16:38')).toBe('stopped   16:38');
  });

  it('has a sign instead of a number in the minimal look, but none on the prompt', () => {
    const layer = document.createElement('div');
    const minimal = { ...frame, dock: dockHeight(13.5, true) };
    const one = { state: 'ok', top: 0, rows: 3, label: '16:38' } as const;
    new Headings(layer).draw(
      [{ ...one, number: 1, command: 'ls' }],
      { ...one, number: 2, top: 100, command: null, label: '' },
      minimal,
    );
    const shown = [...layer.children].filter((c) => !(c as HTMLElement).hidden);
    expect(shown.map((c) => c.textContent)).toEqual(['', '❯ls16:38']); // the prompt comes first
  });

  it('puts the command below the empty lines, or on the only line there is', () => {
    expect(commandBox(3, 20)).toEqual({ top: 34, height: 20 });
    expect(commandBox(5, 20)).toEqual({ top: 34, height: 60 });
    expect(commandBox(1, 20)).toEqual({ top: 0, height: 20 });
  });

  it('shows long and multi-line commands at the normal size', () => {
    expect(fitsLarge('git status', 800)).toBe(true);
    expect(fitsLarge('x'.repeat(80), 800)).toBe(false);
    expect(fitsLarge('a\nb', 800)).toBe(false);
  });

  it('reuses its elements and never treats a command as markup', () => {
    const layer = document.createElement('div');
    const headings = new Headings(layer);
    const one = { number: 1, state: 'ok', top: 0, rows: 3, label: '0.1 s' } as const;
    headings.draw([{ ...one, command: 'echo <b>hi</b>' }], null, frame);
    const count = layer.children.length;
    const shown = () => [...layer.children].filter((c) => !(c as HTMLElement).hidden);
    expect(shown().map((c) => c.textContent)).toEqual(['1echo <b>hi</b>0.1 s']);
    expect(layer.querySelector('b')).toBeNull();
    headings.draw([{ ...one, number: 2, command: 'ls' }], null, frame);
    expect(layer.children.length).toBe(count);
    expect(shown().map((c) => c.textContent)).toEqual(['2ls0.1 s']);
  });

  it('lets the shell’s own line show when the command is not known', () => {
    const layer = document.createElement('div');
    new Headings(layer).draw(
      [{ number: 1, state: 'ok', top: 0, rows: 3, label: '', command: null }],
      null,
      frame,
    );
    const root = [...layer.children].find((c) => !(c as HTMLElement).hidden) as HTMLElement;
    expect(root.style.background).toMatch(/none|transparent/);
  });
});
