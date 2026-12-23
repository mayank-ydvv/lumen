import type { PluginInfo } from '../ipc/plugins';

/** What a plugin may do, in words for the person who decides. */
export function rights(plugin: Pick<PluginInfo, 'permissions' | 'network'>): string[] {
  const { permissions, network } = plugin;
  const out: string[] = [];
  if (permissions.includes('read')) {
    out.push('Read your last command and what it printed, while you use the plugin');
  }
  if (permissions.includes('write')) out.push('Put text at your prompt. It can’t run it');
  if (network.length > 0) out.push(`Talk to ${network.join(', ')}`);
  return out;
}

/** Reading and a server together let it send away what it reads. */
export function sendsAway(plugin: Pick<PluginInfo, 'permissions' | 'network'>): boolean {
  return plugin.permissions.includes('read') && plugin.network.length > 0;
}

/** What it adds, such as "2 commands, a panel, 1 theme". */
export function brings(plugin: PluginInfo): string {
  const count = (n: number, one: string) =>
    n === 0 ? [] : [`${String(n)} ${one}${n === 1 ? '' : 's'}`];
  return [
    ...count(plugin.commands.length, 'command'),
    ...(plugin.panel ? ['a panel'] : []),
    ...count(plugin.themes.length, 'theme'),
    ...count(plugin.lessons.length, 'lesson'),
  ].join(', ');
}
