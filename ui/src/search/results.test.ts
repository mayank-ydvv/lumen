import { describe, expect, it } from 'vitest';
import { DEFAULT_FIND } from '../terminal/find';
import { groupHits, highlight, type PanePlace } from './results';

const marked = (line: string, q: string, o = DEFAULT_FIND) =>
  highlight(line, q, o)
    .map((s) => (s.match ? `[${s.text}]` : s.text))
    .join('');

describe('highlight', () => {
  it('marks every match, ignoring case by default and escaping plain text', () => {
    expect(marked('Error: error.log', 'error')).toBe('[Error]: [error].log');
    expect(marked('a.b axb', 'a.b')).toBe('[a.b] axb');
  });

  it('honours case, whole word and regex', () => {
    expect(marked('Err err', 'Err', { ...DEFAULT_FIND, caseSensitive: true })).toBe('[Err] err');
    expect(marked('cat concat', 'cat', { ...DEFAULT_FIND, wholeWord: true })).toBe('[cat] concat');
    expect(marked('exit 127', 'exit \\d+', { ...DEFAULT_FIND, regex: true })).toBe('[exit 127]');
  });

  it('leaves the line plain for an empty query or a regex JavaScript rejects', () => {
    expect(marked('abc', '')).toBe('abc');
    expect(marked('abc', '(', { ...DEFAULT_FIND, regex: true })).toBe('abc');
    expect(marked('aaa', 'x*', { ...DEFAULT_FIND, regex: true })).toBe('aaa');
  });
});

describe('groupHits', () => {
  const place = (paneId: string, tabIndex: number, paneNumber = 1): PanePlace => ({
    tabId: `t${String(tabIndex)}`,
    tabIndex,
    tabLabel: 'zsh',
    paneId,
    paneNumber,
    paneCount: 2,
  });
  const places: Record<number, PanePlace> = {
    1: place('b', 1),
    2: place('a', 0, 2),
    3: place('c', 0, 1),
  };

  it('groups by pane in tab order and drops closed panes', () => {
    const hits = [1, 2, 3, 9, 1].map((pane, i) => ({ pane, line: String(i), linesAgo: i }));
    const groups = groupHits(hits, (p) => places[p]);
    expect(groups.map((g) => [g.place.paneId, g.hits.map((h) => h.line)])).toEqual([
      ['c', ['2']],
      ['a', ['1']],
      ['b', ['0', '4']],
    ]);
  });
});
