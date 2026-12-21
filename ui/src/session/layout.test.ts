import { describe, expect, it } from 'vitest';
import { leaves } from '../layout/tree';
import { tabOps, type TabsState } from '../store/tabs';
import { restoreLayout, snapshotLayout } from './layout';

const empty: TabsState = { tabs: [], activeId: undefined, panes: {}, nextId: 1 };

/** Two tabs; the first split into three panes, one running fish. */
function workspace(): TabsState {
  let s = tabOps.add(empty);
  s = tabOps.split(s, 'row');
  s = tabOps.split(s, 'column');
  s = tabOps.add(s, 'fish');
  return tabOps.activate(s, s.tabs[0]?.id ?? '');
}

describe('session layout', () => {
  it('round-trips tabs, trees, focus, active tab and profiles', () => {
    const before = workspace();
    const after = restoreLayout(JSON.stringify(snapshotLayout(before)));
    expect(after).toBeDefined();
    if (!after) return;
    expect(after.tabs.map((t) => leaves(t.root))).toEqual(before.tabs.map((t) => leaves(t.root)));
    expect(after.tabs[0]?.focusedPaneId).toBe(before.tabs[0]?.focusedPaneId);
    expect(after.activeId).toBe(after.tabs[0]?.id);
    expect(after.panes).toEqual(before.panes);
  });

  it('continues numbering after the restored ids, so new panes never collide', () => {
    const after = restoreLayout(JSON.stringify(snapshotLayout(workspace())));
    if (!after) throw new Error('not restored');
    const grown = tabOps.split(tabOps.add(after), 'row');
    const all = grown.tabs.flatMap((t) => leaves(t.root));
    expect(new Set(all).size).toBe(all.length);
  });

  it('rejects unreadable, empty, unknown-version or duplicate-id layouts', () => {
    expect(restoreLayout('not json')).toBeUndefined();
    expect(restoreLayout('{"v":1,"tabs":[]}')).toBeUndefined();
    expect(restoreLayout('{"v":2,"tabs":[{"root":{"kind":"leaf","id":"p"}}]}')).toBeUndefined();
    const dup = {
      kind: 'split',
      id: 's',
      dir: 'row',
      ratio: 0.5,
      a: { kind: 'leaf', id: 'p' },
      b: { kind: 'leaf', id: 'p' },
    };
    expect(restoreLayout(JSON.stringify({ v: 1, tabs: [{ root: dup }] }))).toBeUndefined();
  });

  it('repairs what it can: bad focus, out-of-range ratio, zoom on a single pane', () => {
    const root = {
      kind: 'split',
      id: 'split-2',
      dir: 'row',
      ratio: 7,
      a: { kind: 'leaf', id: 'pane-1' },
      b: { kind: 'leaf', id: 'pane-2' },
    };
    const s = restoreLayout(
      JSON.stringify({
        v: 1,
        activeIndex: 5,
        tabs: [
          { root, focusedPaneId: 'gone', zoomed: true },
          { root: { kind: 'leaf', id: 'pane-3' }, zoomed: true },
        ],
      }),
    );
    expect(s?.tabs[0]?.focusedPaneId).toBe('pane-1');
    expect(s?.tabs[0]?.root.kind === 'split' && s.tabs[0].root.ratio).toBe(0.9);
    expect(s?.tabs[1]?.zoomed).toBe(false);
    expect(s?.activeId).toBe(s?.tabs[0]?.id);
  });
});
