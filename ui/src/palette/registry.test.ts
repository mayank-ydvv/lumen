import { beforeEach, describe, expect, it } from 'vitest';
import { ACTION_IDS, ACTIONS, buildKeymap } from '../keys/keymap';
import { tabOps, useTabs, type TabsState } from '../store/tabs';
import { isAvailable, paletteEntries, runAction } from './registry';

const empty: TabsState = { tabs: [], activeId: undefined, panes: {}, nextId: 1 };

describe('action registry', () => {
  beforeEach(() => {
    useTabs.setState(tabOps.add(empty));
  });

  it('lists every action once, with its shortcut', () => {
    const entries = paletteEntries(buildKeymap('lumen', 'macos'), 'macos');
    expect(entries.map((e) => e.id)).toEqual(ACTION_IDS);
    expect(entries.find((e) => e.id === 'splitRight')?.shortcut).toBe('⌘D');
    expect(entries.every((e) => e.title.length > 0 && e.category.length > 0)).toBe(true);
  });

  it('runs actions against the workspace', () => {
    runAction(ACTIONS.splitRight.action);
    expect(useTabs.getState().tabs[0]?.root.kind).toBe('split');
    paletteEntries(buildKeymap('lumen', 'linux'), 'linux')
      .find((e) => e.id === 'newTab')
      ?.run();
    expect(useTabs.getState().tabs).toHaveLength(2);
  });

  it('knows when an action does nothing', () => {
    expect(isAvailable(ACTIONS.toggleZoom.action)).toBe(false); // one pane
    expect(isAvailable(ACTIONS.nextTab.action)).toBe(false); // one tab
    expect(isAvailable(ACTIONS.selectTab1.action)).toBe(true);
    runAction(ACTIONS.splitDown.action);
    expect(isAvailable(ACTIONS.toggleZoom.action)).toBe(true);
  });
});
