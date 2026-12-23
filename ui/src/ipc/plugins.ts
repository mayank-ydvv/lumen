/** Plugins: what is installed, and what each may do. The core keeps both. */
import {
  commands,
  type PluginInfo_Serialize as PluginInfo,
  type PluginPermission,
  type PluginPreview_Serialize as PluginPreview,
} from './bindings';

export type { PluginInfo, PluginPermission, PluginPreview };

export const pluginsList = (): Promise<PluginInfo[]> => commands.pluginsList();
/** Reads a plugin's folder; installs nothing. */
export const pluginLook = (folder: string): Promise<PluginPreview> => commands.pluginLook(folder);
/** Installs exactly what the look showed. */
export const pluginInstall = (look: number): Promise<PluginInfo[]> => commands.pluginInstall(look);
export const pluginEnable = (id: string, on: boolean): Promise<PluginInfo[]> =>
  commands.pluginEnable(id, on);
export const pluginRemove = (id: string): Promise<PluginInfo[]> => commands.pluginRemove(id);
/** Which plugin's panel is open, so that the core can act if it stops the window. */
export const pluginPanel = (id: string | null): Promise<void> => commands.pluginPanel(id);
export const pluginMay = (id: string, permission: PluginPermission): Promise<boolean> =>
  commands.pluginMay(id, permission);
