import type { FindOptions } from '../terminal/find';
import type { TermLink } from '../terminal/linkProvider';

export interface FindSeed {
  query: string;
  options: FindOptions;
}
import { create } from 'zustand';

/** Transient UI state that is never saved. */
export type SettingsSection =
  | 'appearance'
  | 'terminal'
  | 'learn'
  | 'ai'
  | 'profiles'
  | 'ssh'
  | 'plugins'
  | 'keyboard'
  | 'about';

/** A tab of the project panel. */
export type Tool = 'git' | 'scripts' | 'docker';

interface UiStore {
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  /** True while the shortcut editor is capturing a key press; app shortcuts pause. */
  recordingKeys: boolean;
  setSettingsOpen: (open: boolean) => void;
  /** Opens settings at a section. */
  openSettingsAt: (section: SettingsSection) => void;
  setSettingsSection: (section: SettingsSection) => void;
  setRecordingKeys: (recording: boolean) => void;
  /** Pane whose find bar is open, if any. */
  findPane: string | null;
  /** Bumped on every "find" so an already-open bar refocuses and selects its query. */
  findRequest: number;
  openFind: (paneId: string, seed?: FindSeed) => void;
  /** Query to start the find bar with (set when jumping from search-all). */
  findSeed: FindSeed | null;
  /** The search-all-tabs panel. */
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  /** The Agent panel. Its code is loaded when it is first opened. */
  agentOpen: boolean;
  setAgentOpen: (open: boolean) => void;
  /** A session in the Agent panel waits for an answer. */
  agentWaiting: boolean;
  setAgentWaiting: (waiting: boolean) => void;
  /** The project panel: Git and the like. It takes the Agent panel's place. */
  toolsOpen: boolean;
  tool: Tool;
  /** The plugin whose panel is open. It takes the same place too. */
  pluginPanel: string | null;
  showPluginPanel: (plugin: string) => void;
  closePluginPanel: () => void;
  /** Opens the project panel at a tab. */
  showTool: (tool: Tool) => void;
  closeTools: () => void;
  /** The first-launch tour's step, if it is open. `byHand`: opened from the palette. */
  tour: Tour | null;
  setTour: (tour: Tour | null) => void;
  /** The command history panel. */
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  /** The command palette. */
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  closeFind: () => void;
  /** A multi-line paste waiting for the user's choice. */
  pendingPaste: { paneId: string; text: string } | null;
  setPendingPaste: (paste: { paneId: string; text: string } | null) => void;
  /** The link under the pointer, for the hint and the right-click menu. */
  hoveredLink: HoveredLink | null;
  setHoveredLink: (link: HoveredLink | null) => void;
}

export interface Tour {
  step: number;
  byHand: boolean;
}

export interface HoveredLink {
  paneId: string;
  link: TermLink;
  /** Pointer position in the window. */
  x: number;
  y: number;
}

export const useUi = create<UiStore>()((set) => ({
  settingsOpen: false,
  settingsSection: 'appearance',
  recordingKeys: false,
  findPane: null,
  pendingPaste: null,
  hoveredLink: null,
  setHoveredLink: (hoveredLink) => {
    set({ hoveredLink });
  },
  setPendingPaste: (pendingPaste) => {
    set({ pendingPaste });
  },
  findRequest: 0,
  findSeed: null,
  searchOpen: false,
  setSearchOpen: (searchOpen) => {
    set({ searchOpen });
  },
  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => {
    set({ paletteOpen });
  },
  agentOpen: false,
  setAgentOpen: (agentOpen) => {
    set(agentOpen ? { agentOpen, toolsOpen: false, pluginPanel: null } : { agentOpen });
  },
  agentWaiting: false,
  setAgentWaiting: (agentWaiting) => {
    set({ agentWaiting });
  },
  toolsOpen: false,
  tool: 'git',
  showTool: (tool) => {
    set({ tool, toolsOpen: true, agentOpen: false, pluginPanel: null });
  },
  pluginPanel: null,
  showPluginPanel: (pluginPanel) => {
    set({ pluginPanel, toolsOpen: false, agentOpen: false });
  },
  closePluginPanel: () => {
    set({ pluginPanel: null });
  },
  closeTools: () => {
    set({ toolsOpen: false });
  },
  tour: null,
  setTour: (tour) => {
    set({ tour });
  },
  historyOpen: false,
  setHistoryOpen: (historyOpen) => {
    set({ historyOpen });
  },
  openFind: (findPane, seed) => {
    set((s) => ({ findPane, findSeed: seed ?? null, findRequest: s.findRequest + 1 }));
  },
  closeFind: () => {
    set({ findPane: null });
  },
  openSettingsAt: (settingsSection) => {
    set({ settingsOpen: true, settingsSection });
  },
  setSettingsSection: (settingsSection) => {
    set({ settingsSection });
  },
  setSettingsOpen: (settingsOpen) => {
    set({ settingsOpen });
  },
  setRecordingKeys: (recordingKeys) => {
    set({ recordingKeys });
  },
}));
