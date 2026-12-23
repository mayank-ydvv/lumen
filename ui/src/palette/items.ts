/** What the command palette lists besides past commands. */
import type { Profile } from '../ipc';
import type { ShellInfo } from '../ipc';
import type { SshHost } from '../ipc/bindings';
import type { PluginInfo } from '../ipc/plugins';
import type { SavedWorkflow } from '../ipc/workflows';
import { ACTIONS, type Keymap } from '../keys/keymap';
import type { Os } from '../platform';
import { hostProblem, sshProfile } from '../ssh/hosts';
import type { Theme } from '../themes';
import { isAvailable, paletteEntries } from './registry';

export interface PaletteItem {
  key: string;
  title: string;
  /** Shown at the right when there is no shortcut, and searched too. */
  category: string;
  shortcut?: string;
  run: () => void;
}

export interface PaletteSources {
  keymap: Keymap;
  os: Os;
  profiles: readonly Pick<Profile, 'id' | 'name'>[];
  shells: readonly Pick<ShellInfo, 'id' | 'name'>[];
  hosts: readonly SshHost[];
  workflows: readonly SavedWorkflow[];
  themes: readonly Pick<Theme, 'id' | 'name'>[];
  plugins: readonly PluginInfo[];
  runPlugin: (plugin: string, command: string) => void;
  openPluginPanel: (plugin: string) => void;
  openTab: (profile: string) => void;
  setTheme: (id: string) => void;
  openWorkflow: (saved: SavedWorkflow) => void;
}

/** Actions that would do something now, then tabs that can be opened, then themes.
 * O(entries). */
export function paletteItems(s: PaletteSources): PaletteItem[] {
  const open = (kind: string, id: string, name: string, category: string): PaletteItem => ({
    key: `${kind}:${id}`,
    title: `New tab: ${name}`,
    category,
    run: () => {
      s.openTab(id);
    },
  });
  return [
    ...paletteEntries(s.keymap, s.os)
      .filter((e) => e.id !== 'palette' && isAvailable(ACTIONS[e.id].action))
      .map(({ id, title, category, shortcut, run }) => ({
        key: `action:${id}`,
        title,
        category,
        ...(shortcut === undefined ? {} : { shortcut }),
        run,
      })),
    ...s.workflows.map((w) => ({
      key: `workflow:${String(w.id)}`,
      title: `Run workflow: ${w.workflow.name}`,
      category: 'Workflow',
      run: () => {
        s.openWorkflow(w);
      },
    })),
    ...s.plugins
      .filter((p) => p.enabled)
      .flatMap((p) => [
        ...p.commands.map((c) => ({
          key: `plugin:${p.id}:${c.id}`,
          title: c.title,
          category: p.name,
          run: () => {
            s.runPlugin(p.id, c.id);
          },
        })),
        ...(p.panel
          ? [
              {
                key: `plugin-panel:${p.id}`,
                title: `Open panel: ${p.panel.title}`,
                category: p.name,
                run: () => {
                  s.openPluginPanel(p.id);
                },
              },
            ]
          : []),
      ]),
    ...s.profiles.map((p) => open('profile', p.id, p.name, 'Profile')),
    ...s.shells.map((p) => open('shell', p.id, p.name, 'Shell')),
    ...s.hosts
      .filter((h) => hostProblem(h) === undefined)
      .map((h) => ({
        ...open('ssh', sshProfile(h.id), h.name, 'SSH'),
        title: `Connect to ${h.name}`,
      })),
    ...s.themes.map((t) => ({
      key: `theme:${t.id}`,
      title: `Theme: ${t.name}`,
      category: 'Appearance',
      run: () => {
        s.setTheme(t.id);
      },
    })),
  ];
}

/** `text` cut into runs that did and didn't match, for highlighting. `hits` are ascending
 * string offsets. O(text + hits). */
export function highlight(text: string, hits: readonly number[]): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  const marked = new Set(hits);
  let i = 0;
  for (const char of text) {
    const hit = marked.has(i);
    const last = out.at(-1);
    if (last?.hit === hit) last.text += char;
    else out.push({ text: char, hit });
    i += char.length;
  }
  return out;
}
