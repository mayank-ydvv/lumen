import { create } from 'zustand';
import { errorMessage } from '../ipc';
import { pluginsList, type PluginInfo } from '../ipc/plugins';
import { useSettings } from '../store/settings';
import { useUi } from '../store/ui';
import { setPluginThemes, type Theme } from '../themes';

export interface Note {
  from: string;
  text: string;
}

interface PluginsStore {
  plugins: PluginInfo[];
  /** Commands waiting for or being run by a plugin's hidden page, newest last. */
  runs: { plugin: string; command: string; turn: number }[];
  /** Plugins whose hidden page is loaded: from their first command until switched off. */
  started: string[];
  note: Note | null;
  load: () => Promise<void>;
  /** Takes over the core's list after a change. */
  apply: (plugins: PluginInfo[]) => void;
  run: (plugin: string, command: string) => void;
  /** Ends a plugin's pages; its next command starts it again. */
  stop: (plugin: string) => void;
  openPanel: (plugin: string) => void;
  show: (note: Note) => void;
  clearNote: () => void;
}

const isColor = (value: string | undefined): value is string => value !== undefined;

/** The themes of the plugins that are on. */
export function themesOf(plugins: readonly PluginInfo[]): Theme[] {
  return plugins
    .filter((p) => p.enabled)
    .flatMap((p) => p.themes)
    .flatMap(({ id, name, dark, accent, terminal }) => {
      const { background, foreground } = terminal;
      if (!isColor(background) || !isColor(foreground)) return [];
      const kind: Theme['kind'] = dark ? 'dark' : 'light';
      return [
        {
          id,
          name,
          kind,
          accent,
          terminal: { cursor: accent, ...terminal, background, foreground },
        },
      ];
    });
}

let turn = 0;

export const usePlugins = create<PluginsStore>()((set, get) => ({
  plugins: [],
  runs: [],
  started: [],
  note: null,
  load: async () => {
    try {
      get().apply(await pluginsList());
    } catch (err) {
      console.warn(`lumen: plugins not loaded: ${errorMessage(err)}`);
    }
  },
  apply: (plugins) => {
    const before = new Map(get().plugins.map((p) => [p.id, p]));
    const on = new Map(plugins.filter((p) => p.enabled).map((p) => [p.id, p]));
    setPluginThemes(themesOf(plugins));
    // A changed address means that it was installed again: its old page has to go.
    const same = (id: string) => on.has(id) && before.get(id)?.mainUrl === on.get(id)?.mainUrl;
    set({ plugins, started: get().started.filter(same) });
    const { pluginPanel, closePluginPanel } = useUi.getState();
    if (pluginPanel !== null && !on.get(pluginPanel)?.panel) closePluginPanel();
    useSettings.getState().restyle();
  },
  run: (plugin, command) => {
    set((s) => ({
      runs: [...s.runs.slice(-19), { plugin, command, turn: ++turn }],
      started: s.started.includes(plugin) ? s.started : [...s.started, plugin],
    }));
  },
  stop: (plugin) => {
    set((s) => ({
      started: s.started.filter((id) => id !== plugin),
      runs: s.runs.filter((r) => r.plugin !== plugin),
    }));
    const { pluginPanel, closePluginPanel } = useUi.getState();
    if (pluginPanel === plugin) closePluginPanel();
  },
  openPanel: (plugin) => {
    if (get().plugins.some((p) => p.id === plugin && p.enabled && p.panel)) {
      useUi.getState().showPluginPanel(plugin);
    }
  },
  show: (note) => {
    set({ note });
  },
  clearNote: () => {
    set({ note: null });
  },
}));
