import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../ipc';
import { commands } from '../ipc/bindings';
import { useSettings } from '../store/settings';
import { tabOps, useTabs, type TabsState } from '../store/tabs';
import { openSessions, pendingRestores } from '../terminal/registry';
import type { TerminalSession } from '../terminal/session';
import { snapshotLayout } from './layout';
import type { SavedBlock } from './marks';
import { restoreSession, saveSession } from './saver';

vi.mock('../ipc/bindings', () => ({
  commands: {
    sessionSave: vi.fn(() => Promise.resolve(null)),
    sessionLoad: vi.fn(),
    sessionClear: vi.fn(() => Promise.resolve(null)),
  },
}));
const save = vi.mocked(commands.sessionSave);
const load = vi.mocked(commands.sessionLoad);
const clear = vi.mocked(commands.sessionClear);

const empty: TabsState = { tabs: [], activeId: undefined, panes: {}, nextId: 1 };

/** A stand-in terminal, registered under `paneId`; returns its serialize spy and a way to
 * mark new output. */
function fakeSession(paneId: string, output: string, cwd: string, blocks: SavedBlock[] = []) {
  const serialize = vi.fn(() => ({ scrollback: output, blocks }));
  const fake = {
    outputVersion: 1,
    size: { cols: 90, rows: 20 },
    save: serialize,
    cwd: () => Promise.resolve(cwd),
  };
  openSessions.set(paneId, fake as unknown as TerminalSession);
  return {
    serialize,
    touch: () => {
      fake.outputVersion++;
    },
  };
}

describe('session saver', () => {
  beforeEach(async () => {
    openSessions.clear();
    pendingRestores.clear();
    useSettings.setState({ settings: DEFAULT_SETTINGS });
    useTabs.setState(empty);
    await saveSession(); // no tabs: clears the saver's memory of earlier tests
    vi.clearAllMocks();
    useTabs.setState(tabOps.split(tabOps.add(empty), 'row'));
  });

  it('saves the layout with each pane’s output and folder, and skips unchanged saves', async () => {
    fakeSession('pane-1', 'one', '/a');
    fakeSession('pane-2', 'two', '/b');
    await saveSession();
    expect(save).toHaveBeenCalledTimes(1);
    const [layout, panes, next] = save.mock.calls[0] ?? [];
    expect(next).toEqual({ paneId: 'pane-2', profile: null, cols: 90, rows: 20 });
    expect(JSON.parse(layout ?? '')).toEqual({
      ...snapshotLayout(useTabs.getState()),
      blocks: {},
    });
    expect(panes).toEqual([
      { paneId: 'pane-1', cwd: '/a', scrollback: 'one' },
      { paneId: 'pane-2', cwd: '/b', scrollback: 'two' },
    ]);
    await saveSession();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('re-serializes only panes whose output changed', async () => {
    const one = fakeSession('pane-1', 'one', '/a');
    const two = fakeSession('pane-2', 'two', '/b');
    await saveSession();
    two.touch();
    await saveSession();
    expect(save).toHaveBeenCalledTimes(2);
    expect(one.serialize).toHaveBeenCalledTimes(1);
    expect(two.serialize).toHaveBeenCalledTimes(2);
  });

  it('clears instead of saving when restore is off or no tabs are left', async () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, restoreSession: false } });
    await saveSession();
    useSettings.setState({ settings: DEFAULT_SETTINGS });
    useTabs.setState(empty);
    await saveSession();
    expect(clear).toHaveBeenCalledTimes(2);
    expect(save).not.toHaveBeenCalled();
  });

  it('restores tabs and queues each pane’s output for its terminal', async () => {
    const layout = JSON.stringify(snapshotLayout(useTabs.getState()));
    useTabs.setState(empty);
    load.mockResolvedValue({
      savedAt: 1,
      layout,
      panes: [
        { paneId: 'pane-1', cwd: '/a', scrollback: 'one' },
        { paneId: 'stranger', cwd: null, scrollback: 'x' },
      ],
    });
    expect(await restoreSession()).toBe(true);
    expect(useTabs.getState().tabs).toHaveLength(1);
    expect(pendingRestores.get('pane-1')).toEqual({ scrollback: 'one', cwd: '/a', blocks: [] });
    expect(pendingRestores.has('stranger')).toBe(false);
  });

  it('keeps where each pane’s commands are', async () => {
    const block: SavedBlock = {
      ...{ id: 3, command: 'ls', truncated: false, cwd: '/a', startedAt: 1, endedAt: 2, exit: 0 },
      ...{ prompt: [0, 0], input: [2, 2], output: [3, 0], end: [4, 0] },
    };
    fakeSession('pane-1', 'one', '/a', [block]);
    fakeSession('pane-2', 'two', '/b');
    await saveSession();
    const [layout = '', saved = []] = save.mock.calls[0] ?? [];
    const panes = saved.map((p) => ({ ...p, cwd: p.cwd ?? null }));
    openSessions.clear();
    load.mockResolvedValue({ savedAt: 1, layout, panes });
    await restoreSession();
    expect(pendingRestores.get('pane-1')?.blocks).toEqual([block]);
    expect(pendingRestores.get('pane-2')?.blocks).toEqual([]);

    const broken = layout.replace('"id":3', '"id":"3"');
    load.mockResolvedValue({ savedAt: 1, layout: broken, panes });
    await restoreSession();
    expect(pendingRestores.get('pane-1')).toEqual({ scrollback: 'one', cwd: '/a', blocks: [] });
  });

  it('restores SSH panes disconnected, so nothing connects until Reconnect', async () => {
    useTabs.getState().add('ssh:host-1');
    const layout = JSON.stringify(snapshotLayout(useTabs.getState()));
    useTabs.setState(empty);
    load.mockResolvedValue({ savedAt: 1, layout, panes: [] });
    expect(await restoreSession()).toBe(true);
    const panes = Object.values(useTabs.getState().panes);
    expect(panes.filter((p) => p.profile === 'ssh:host-1').map((p) => p.disconnected)).toEqual([
      true,
    ]);
    expect(panes.filter((p) => p.profile !== 'ssh:host-1').every((p) => !p.disconnected)).toBe(
      true,
    );
  });

  it('starts fresh when nothing usable is saved', async () => {
    load.mockResolvedValue({ savedAt: 1, layout: 'garbage', panes: [] });
    expect(await restoreSession()).toBe(false);
    load.mockResolvedValue(null);
    expect(await restoreSession()).toBe(false);
  });
});
