import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../ipc';
import { commands } from '../ipc/bindings';
import { useSettings } from '../store/settings';
import { tabOps, useTabs, type TabsState } from '../store/tabs';
import { openSessions, pendingRestores } from '../terminal/registry';
import type { TerminalSession } from '../terminal/session';
import { snapshotLayout } from './layout';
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

function fakeSession(output: string, cwd: string): TerminalSession {
  return {
    outputVersion: 1,
    serialize: () => output,
    cwd: () => Promise.resolve(cwd),
  } as unknown as TerminalSession;
}

describe('session saver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    openSessions.clear();
    pendingRestores.clear();
    useSettings.setState({ settings: DEFAULT_SETTINGS });
    useTabs.setState(tabOps.split(tabOps.add(empty), 'row'));
  });

  it('saves the layout with each pane’s output and folder, and skips unchanged saves', async () => {
    openSessions.set('pane-1', fakeSession('one', '/a'));
    openSessions.set('pane-2', fakeSession('two', '/b'));
    await saveSession();
    expect(save).toHaveBeenCalledTimes(1);
    const [layout, panes] = save.mock.calls[0] ?? [];
    expect(layout).toBe(JSON.stringify(snapshotLayout(useTabs.getState())));
    expect(panes).toEqual([
      { paneId: 'pane-1', cwd: '/a', scrollback: 'one' },
      { paneId: 'pane-2', cwd: '/b', scrollback: 'two' },
    ]);
    await saveSession();
    expect(save).toHaveBeenCalledTimes(1);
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
    expect(pendingRestores.get('pane-1')).toEqual({ scrollback: 'one', cwd: '/a' });
    expect(pendingRestores.has('stranger')).toBe(false);
  });

  it('starts fresh when nothing usable is saved', async () => {
    load.mockResolvedValue({ savedAt: 1, layout: 'garbage', panes: [] });
    expect(await restoreSession()).toBe(false);
    load.mockResolvedValue(null);
    expect(await restoreSession()).toBe(false);
  });
});
