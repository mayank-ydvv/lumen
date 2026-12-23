import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../ipc';
import type { PluginInfo } from '../ipc/plugins';
import { useSettings } from '../store/settings';
import { useUi } from '../store/ui';
import { clip, insert } from './effects';
import { brings, rights, sendsAway } from './rights';
import { themesOf, usePlugins } from './store';

vi.mock('../ipc/bindings', () => ({ commands: {} }));

const plugin = (patch: Partial<PluginInfo> = {}): PluginInfo => ({
  id: 'a',
  name: 'A',
  version: '1.0.0',
  about: '',
  enabled: true,
  problem: null,
  mainUrl: 'x://a/1/-/main.html',
  commands: [],
  panel: { title: 'P', url: 'x://a/1/p.html' },
  themes: [
    {
      id: 'a.dusk',
      name: 'Dusk',
      dark: true,
      accent: '#ffaa00',
      terminal: { background: '#101010', foreground: '#eeeeee' },
    },
  ],
  lessons: [],
  permissions: [],
  network: [],
  ...patch,
});

describe('plugins store', () => {
  beforeEach(() => {
    usePlugins.setState({ plugins: [], runs: [], started: [], note: null });
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, theme: 'a.dusk' } });
  });

  it('gives a plugin’s theme while it is on, and the default after', () => {
    usePlugins.getState().apply([plugin()]);
    expect(useSettings.getState().theme.name).toBe('Dusk');
    usePlugins.getState().apply([plugin({ enabled: false })]);
    expect(useSettings.getState().theme.name).not.toBe('Dusk');
    expect(themesOf([plugin({ themes: [] })])).toEqual([]);
  });

  it('ends a plugin’s pages when it is switched off, removed or installed again', () => {
    const start = () => {
      usePlugins.getState().apply([plugin()]);
      usePlugins.getState().run('a', 'x');
      usePlugins.getState().openPanel('a');
      expect(useUi.getState().pluginPanel).toBe('a');
    };
    start();
    usePlugins.getState().apply([plugin()]);
    expect(usePlugins.getState().started).toEqual(['a']);
    usePlugins.getState().apply([plugin({ mainUrl: 'x://a/2/-/main.html' })]);
    expect(usePlugins.getState().started).toEqual([]);
    start();
    usePlugins.getState().apply([plugin({ enabled: false })]);
    expect(usePlugins.getState().started).toEqual([]);
    expect(useUi.getState().pluginPanel).toBeNull();
    usePlugins.getState().openPanel('a'); // it is off
    expect(useUi.getState().pluginPanel).toBeNull();
    start();
    usePlugins.getState().apply([]);
    expect(useUi.getState().pluginPanel).toBeNull();
  });
});

describe('what a plugin may do, in words', () => {
  it('warns when it could send away what it reads', () => {
    const both = plugin({ permissions: ['read'], network: ['api.example.com'] });
    expect(rights(both)).toHaveLength(2);
    expect(sendsAway(both)).toBe(true);
    expect(sendsAway(plugin({ permissions: ['write'], network: ['api.example.com'] }))).toBe(false);
    expect(rights(plugin())).toEqual([]);
  });

  it('counts what it adds', () => {
    const commands = [
      { id: 'x', title: 'X' },
      { id: 'y', title: 'Y' },
    ];
    expect(brings(plugin({ commands }))).toBe('2 commands, a panel, 1 theme');
  });
});

describe('clip', () => {
  it('keeps the start and the end of a long output', () => {
    expect(clip('short')).toBe('short');
    const long = `start${'x'.repeat(200_000)}end`;
    const cut = clip(long);
    expect(cut.length).toBeLessThan(70_000);
    expect(cut.startsWith('start') && cut.endsWith('end')).toBe(true);
  });
});

describe('inserting', () => {
  it('refuses what could make a command look like another one', () => {
    for (const text of ['ls\nrm', 'ls\tx', 'a\u202eb', 'a\u200bb', 'a\u2028b', 'a\u001b[31m']) {
      expect(() => {
        insert(text);
      }).toThrow('hidden');
    }
    expect(() => {
      insert('echo “héllo” 日本');
    }).toThrow('no running terminal');
  });
});
