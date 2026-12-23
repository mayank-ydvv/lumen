import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_IDS, buildKeymap } from '../keys/keymap';
import { blankHost } from '../ssh/hosts';
import { tabOps, useTabs } from '../store/tabs';
import { openSessions } from '../terminal/registry';
import type { TerminalSession } from '../terminal/session';
import type { PluginInfo } from '../ipc/plugins';
import { highlight, paletteItems, type PaletteSources } from './items';

const openTab = vi.fn();
const setTheme = vi.fn();
const openWorkflow = vi.fn();
const runPlugin = vi.fn();
const openPluginPanel = vi.fn();
const PLUGIN: PluginInfo = {
  id: 'hello',
  name: 'Hello',
  version: '1.0.0',
  about: '',
  enabled: true,
  problem: null,
  mainUrl: null,
  commands: [{ id: 'greet', title: 'Greet' }],
  panel: { title: 'Greetings', url: '' },
  themes: [],
  lessons: [],
  permissions: [],
  network: [],
};
const sources = (): PaletteSources => ({
  keymap: buildKeymap('lumen', 'macos'),
  os: 'macos',
  profiles: [{ id: 'p1', name: 'Work' }],
  shells: [{ id: 'zsh', name: 'zsh' }],
  hosts: [
    { ...blankHost([]), id: 'h1', name: 'web', host: 'example.com', user: 'me' },
    blankHost([]),
  ],
  workflows: [{ id: 4, workflow: { name: 'Release', description: '', params: [], steps: [] } }],
  themes: [{ id: 'nord', name: 'Nord' }],
  plugins: [PLUGIN, { ...PLUGIN, id: 'off', enabled: false }],
  runPlugin,
  openPluginPanel,
  openWorkflow,
  openTab,
  setTheme,
});

describe('paletteItems', () => {
  beforeEach(() => {
    useTabs.setState(tabOps.add({ tabs: [], activeId: undefined, panes: {}, nextId: 1 }));
  });

  it('lists what can run now, then tabs to open and themes', () => {
    const items = paletteItems(sources());
    const keys = items.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('action:splitRight');
    expect(keys).not.toContain('action:toggleZoom'); // one pane
    expect(keys).not.toContain('action:selectTab5');
    expect(keys).not.toContain('action:palette');
    expect(items.filter((i) => i.category === 'SSH').map((i) => i.title)).toEqual([
      'Connect to web', // the unfinished host is left out
    ]);
    expect(keys.filter((k) => k.startsWith('plugin'))).toEqual([
      'plugin:hello:greet',
      'plugin-panel:hello', // the one that is off is left out
    ]);
    items.find((i) => i.key === 'plugin:hello:greet')?.run();
    expect(runPlugin).toHaveBeenCalledWith('hello', 'greet');
    items.find((i) => i.key === 'plugin-panel:hello')?.run();
    expect(openPluginPanel).toHaveBeenCalledWith('hello');
    items.find((i) => i.key === 'profile:p1')?.run();
    items.find((i) => i.key === 'theme:nord')?.run();
    items.find((i) => i.title === 'Run workflow: Release')?.run();
    expect(openWorkflow).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
    expect(openTab).toHaveBeenCalledWith('p1');
    expect(setTheme).toHaveBeenCalledWith('nord');
  });

  it('reaches every action once it applies', () => {
    for (let i = 0; i < 9; i++) useTabs.setState(tabOps.add(useTabs.getState()));
    useTabs.getState().split('row');
    const { tabs, activeId } = useTabs.getState();
    const pane = tabs.find((t) => t.id === activeId)?.focusedPaneId ?? '';
    const blocks = {
      model: { blocks: [{ id: 1, command: 'ls', truncated: false }] },
      status: () => ({ block: 1, exit: 1, past: false }),
      outputText: () => '',
    };
    const session = { boxActive: true, ptyPane: 1, typedCommand: '', blocks };
    openSessions.set(pane, session as unknown as TerminalSession);
    const keys = new Set(paletteItems(sources()).map((i) => i.key));
    expect(ACTION_IDS.filter((id) => id !== 'palette' && !keys.has(`action:${id}`))).toEqual([]);
  });
});

describe('highlight', () => {
  it('splits text at the matched characters', () => {
    expect(highlight('🚀 tab', [3, 4])).toEqual([
      { text: '🚀 ', hit: false },
      { text: 'ta', hit: true },
      { text: 'b', hit: false },
    ]);
    expect(highlight('x', [])).toEqual([{ text: 'x', hit: false }]);
  });
});
