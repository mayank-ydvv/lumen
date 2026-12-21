import { create } from 'zustand';

/** Transient UI state that is never saved. */
interface UiStore {
  settingsOpen: boolean;
  /** True while the shortcut editor is capturing a key press; app shortcuts pause. */
  recordingKeys: boolean;
  setSettingsOpen: (open: boolean) => void;
  setRecordingKeys: (recording: boolean) => void;
}

export const useUi = create<UiStore>()((set) => ({
  settingsOpen: false,
  recordingKeys: false,
  setSettingsOpen: (settingsOpen) => {
    set({ settingsOpen });
  },
  setRecordingKeys: (recordingKeys) => {
    set({ recordingKeys });
  },
}));
