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
}

export const useUi = create<UiStore>()((set) => ({
  settingsOpen: false,
  settingsSection: 'appearance',
  recordingKeys: false,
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
