import { create } from 'zustand';
import { DEFAULT_THEME, themeById, type Theme } from '../themes';

interface SettingsStore {
  theme: Theme;
  setTheme: (id: string) => void;
}

/** Live appearance settings. Persistence arrives with the storage crate. */
export const useSettings = create<SettingsStore>()((set) => ({
  theme: DEFAULT_THEME,
  setTheme: (id) => {
    set({ theme: themeById(id) });
  },
}));
