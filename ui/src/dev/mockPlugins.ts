/** Plugins for the mock core. Their pages are served by the browser tests, which stand in for
 * the core's `lumen-plugin:` address (see `tests/e2e/plugins.spec.ts`). */
import type { PluginInfo, PluginPreview } from '../ipc/plugins';

const ORIGIN = localStorage.getItem('lumen-mock:plugin-origin') ?? 'http://lumen-plugin.localhost';
const BASE = `${ORIGIN}/hello-lumen/k1`;
const KEY = 'lumen-mock:plugins';

const EXAMPLE: PluginInfo = {
  id: 'hello-lumen',
  name: 'Hello Lumen',
  version: '1.0.0',
  about: 'An example with a command, a panel, a theme and a lesson.',
  enabled: true,
  problem: null,
  mainUrl: `${BASE}/-/main.html`,
  commands: [
    { id: 'date', title: 'Insert the date command' },
    { id: 'count', title: 'Count the lines of the last output' },
  ],
  panel: { title: 'Last command', url: `${BASE}/panel.html` },
  themes: [
    {
      id: 'hello-lumen.dusk',
      name: 'Dusk',
      dark: true,
      accent: '#f2a65a',
      terminal: { background: '#1d1a26', foreground: '#e6e0f0' },
    },
  ],
  lessons: ['Say hello'],
  permissions: ['read', 'write'],
  network: [],
};

/** Tests can start with plugins of their own. */
let installed = JSON.parse(localStorage.getItem(KEY) ?? '[]') as PluginInfo[];

export function mockPlugins(cmd: string, a: Record<string, unknown>): unknown {
  const id = a.id as string;
  switch (cmd) {
    case 'plugin_look':
      if (!(a.folder as string).endsWith('example')) {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
        throw { code: 'plugin', message: 'There is no lumen-plugin.json in that folder.' };
      }
      return {
        look: 1,
        plugin: { ...EXAMPLE, enabled: false },
        replaces: installed.some((p) => p.id === EXAMPLE.id) ? EXAMPLE.version : null,
        gains: false,
      } satisfies PluginPreview;
    case 'plugin_install':
      installed = [...installed.filter((p) => p.id !== EXAMPLE.id), EXAMPLE];
      break;
    case 'plugin_enable':
      installed = installed.map((p) => (p.id === id ? { ...p, enabled: a.on as boolean } : p));
      break;
    case 'plugin_remove':
      installed = installed.filter((p) => p.id !== id);
      break;
    case 'plugin_panel':
      return null;
    case 'plugin_may':
      return installed.some(
        (p) => p.id === id && p.enabled && p.permissions.some((has) => has === a.permission),
      );
  }
  return installed;
}
