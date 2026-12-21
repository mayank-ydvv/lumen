import type { TermLink } from '../terminal/linkProvider';
import { create } from 'zustand';

/** Transient UI state that is never saved. */
export type SettingsSection = 'appearance' | 'terminal' | 'profiles' | 'keyboard';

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
  openFind: (paneId: string) => void;
  closeFind: () => void;
  /** A multi-line paste waiting for the user's choice. */
  pendingPaste: { paneId: string; text: string } | null;
  setPendingPaste: (paste: { paneId: string; text: string } | null) => void;
  /** The link under the pointer, for the hint and the right-click menu. */
  hoveredLink: HoveredLink | null;
  setHoveredLink: (link: HoveredLink | null) => void;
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
  openFind: (findPane) => {
    set((s) => ({ findPane, findRequest: s.findRequest + 1 }));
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
