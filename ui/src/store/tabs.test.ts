import { describe, expect, it } from 'vitest';
import { leaves } from '../layout/tree';
import { folderLabel, tabLabel, tabOps, type TabsState } from './tabs';

const empty: TabsState = { tabs: [], activeId: undefined, panes: {}, nextId: 1 };
const three = tabOps.add(tabOps.add(tabOps.add(empty)));
const ids = (s: TabsState) => s.tabs.map((t) => t.id);

describe('tabs', () => {
  it('adds tabs with one pane each and activates the new one', () => {
    expect(ids(three)).toEqual(['tab-1', 'tab-2', 'tab-3']);
    expect(three.activeId).toBe('tab-3');
    expect(Object.keys(three.panes)).toEqual(['pane-1', 'pane-2', 'pane-3']);
  });

  it('closing the active tab activates its right neighbour, else the left one', () => {
    const middle = tabOps.activate(three, 'tab-2');
    expect(tabOps.close(middle, 'tab-2').activeId).toBe('tab-3');
    expect(tabOps.close(three, 'tab-3').activeId).toBe('tab-2');
    expect(tabOps.close(tabOps.add(empty), 'tab-1').activeId).toBeUndefined();
  });

  it('closing a tab forgets its panes', () => {
    expect(Object.keys(tabOps.close(three, 'tab-1').panes)).toEqual(['pane-2', 'pane-3']);
  });

  it('cycles with wrap-around and selects by index', () => {
    expect(tabOps.cycle(three, 1).activeId).toBe('tab-1');
    expect(tabOps.cycle(three, -1).activeId).toBe('tab-2');
    expect(tabOps.activateIndex(three, -1).activeId).toBe('tab-3');
    expect(tabOps.activateIndex(three, 9)).toBe(three);
  });
});

describe('panes', () => {
  const one = tabOps.add(empty);
  const split = tabOps.split(tabOps.split(one, 'row'), 'column'); // pane-1 | (pane-2 / pane-3)
  const tab = () => split.tabs[0];

  it('splits the focused pane and focuses the new one', () => {
    expect(leaves(tab()?.root ?? { kind: 'leaf', id: '' })).toEqual(['pane-1', 'pane-2', 'pane-3']);
    expect(tab()?.focusedPaneId).toBe('pane-3');
    expect(Object.keys(split.panes)).toHaveLength(3);
  });

  it('moves focus by direction', () => {
    const left = tabOps.focusDirection(split, 'left');
    expect(left.tabs[0]?.focusedPaneId).toBe('pane-1');
    expect(tabOps.focusDirection(left, 'right').tabs[0]?.focusedPaneId).toBe('pane-2');
    expect(tabOps.focusDirection(left, 'left')).toBe(left);
  });

  it('closing the focused pane focuses the previous one; the last pane closes the tab', () => {
    const closed = tabOps.closePane(split, 'pane-3');
    expect(closed.tabs[0]?.focusedPaneId).toBe('pane-2');
    expect(closed.panes['pane-3']).toBeUndefined();
    const all = tabOps.closePane(tabOps.closePane(closed, 'pane-2'), 'pane-1');
    expect(all.tabs).toEqual([]);
  });

  it('zooms only when there is more than one pane', () => {
    expect(tabOps.toggleZoom(one)).toBe(one);
    const zoomed = tabOps.toggleZoom(split);
    expect(zoomed.tabs[0]?.zoomed).toBe(true);
    expect(tabOps.focusDirection(zoomed, 'left')).toBe(zoomed);
    expect(tabOps.split(zoomed, 'row').tabs[0]?.zoomed).toBe(false);
  });

  it('broadcast needs a split to turn on but can always be turned off', () => {
    expect(tabOps.toggleBroadcast(one)).toBe(one);
    const on = tabOps.toggleBroadcast(split);
    expect(on.tabs[0]?.broadcast).toBe(true);
    // Closing down to one pane leaves the flag set; it can still be switched off.
    const single = tabOps.closePane(tabOps.closePane(on, 'pane-2'), 'pane-3');
    expect(single.tabs[0]?.root.kind).toBe('leaf');
    expect(tabOps.toggleBroadcast(single).tabs[0]?.broadcast).toBe(false);
  });

  it('a split runs the same profile as the pane it splits', () => {
    const fish = tabOps.split(tabOps.add(empty, 'fish'), 'row');
    expect(fish.panes['pane-2']).toEqual({ profile: 'fish' });
  });

  it('focusing a pane in another tab activates that tab', () => {
    const two = tabOps.add(split);
    expect(tabOps.focusPane(two, 'pane-1').activeId).toBe('tab-1');
  });
});

describe('tabLabel', () => {
  it("uses the focused pane's title, then its shell", () => {
    const s = tabOps.updatePane(tabOps.add(empty), 'pane-1', { shell: 'zsh' });
    const [tab] = s.tabs;
    if (!tab) throw new Error('no tab');
    expect(tabLabel(tab, s.panes)).toBe('zsh');
    expect(tabLabel(tab, tabOps.updatePane(s, 'pane-1', { title: ' vim ' }).panes)).toBe('vim');
    expect(tabLabel(tab, {})).toBe('Terminal');
  });
});

describe('folderLabel', () => {
  const s = tabOps.add(empty);
  const label = (info: Parameters<typeof tabOps.updatePane>[2]) => {
    const [tab] = s.tabs;
    if (!tab) throw new Error('no tab');
    return folderLabel(tab, tabOps.updatePane(s, 'pane-1', { shell: 'zsh', ...info }).panes);
  };

  it.each([
    ['/Users/ada/projects/lumen', 'lumen'],
    ['/home/ada', 'Home'],
    ['/root', 'Home'],
    ['C:\\Users\\Ada', 'Home'],
    ['C:\\work\\site\\', 'site'],
    ['/', '/'],
  ])('%s is called %s', (cwd, name) => {
    expect(label({ cwd })).toBe(name);
  });

  it('keeps the usual name for lessons and until the folder is known', () => {
    expect(label({})).toBe('zsh');
    expect(label({ cwd: '/tmp/x', profile: 'lesson:files', title: 'Files' })).toBe('Files');
  });
});
