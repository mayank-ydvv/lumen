import { describe, expect, it } from 'vitest';
import { tabLabel, tabOps, type TabsState } from './tabs';

const empty: TabsState = { tabs: [], activeId: undefined, nextId: 1 };
const three = tabOps.add(tabOps.add(tabOps.add(empty)));

describe('tabOps', () => {
  it('adds tabs with fresh ids and activates the new one', () => {
    expect(three.tabs.map((t) => t.id)).toEqual(['tab-1', 'tab-2', 'tab-3']);
    expect(three.activeId).toBe('tab-3');
  });

  it('closing the active tab activates its right neighbour, else the left one', () => {
    const middle = tabOps.activate(three, 'tab-2');
    expect(tabOps.close(middle, 'tab-2').activeId).toBe('tab-3');
    expect(tabOps.close(three, 'tab-3').activeId).toBe('tab-2');
    expect(tabOps.close(tabOps.add(empty), 'tab-1').activeId).toBeUndefined();
  });

  it('closing an inactive tab keeps the active one', () => {
    expect(tabOps.close(three, 'tab-1').activeId).toBe('tab-3');
  });

  it('cycles with wrap-around and selects by index', () => {
    expect(tabOps.cycle(three, 1).activeId).toBe('tab-1');
    expect(tabOps.cycle(three, -1).activeId).toBe('tab-2');
    expect(tabOps.activateIndex(three, 0).activeId).toBe('tab-1');
    expect(tabOps.activateIndex(three, -1).activeId).toBe('tab-3');
    expect(tabOps.activateIndex(three, 9)).toBe(three);
  });

  it('ignores unknown ids', () => {
    expect(tabOps.close(three, 'nope')).toBe(three);
    expect(tabOps.activate(three, 'nope')).toBe(three);
  });
});

describe('tabLabel', () => {
  it('prefers the program title, then the shell', () => {
    expect(tabLabel({ id: 'a', title: ' vim ', shell: 'zsh' })).toBe('vim');
    expect(tabLabel({ id: 'a', title: '', shell: 'zsh' })).toBe('zsh');
    expect(tabLabel({ id: 'a' })).toBe('Terminal');
  });
});
