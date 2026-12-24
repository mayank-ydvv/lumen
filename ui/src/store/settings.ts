import { create } from 'zustand';
import {
  DEFAULT_SETTINGS,
  errorMessage,
  loadSettings,
  saveSettings,
  type Look,
  type Settings,
} from '../ipc';
import { buildKeymap, type Keymap } from '../keys/keymap';
import { OS } from '../platform';
import { themeById, type Theme } from '../themes';
import { LUMEN_DARK, NOTEBOOK } from '../themes/builtin';
import { MINIMAL } from '../themes/moods';

/** Saves wait this long after the last change, so dragging a slider writes once. */
export const SAVE_DELAY_MS = 300;

interface SettingsStore {
  settings: Settings;
  /** Derived from `settings`; kept here so components don't recompute them. */
  theme: Theme;
  keymap: Keymap;
  /** Loads the saved settings from the core. Falls back to defaults on failure. */
  load: () => Promise<void>;
  /** Looks the theme up again, after the list of themes changed. */
  restyle: () => void;
  /** Applies a change at once and saves it shortly after. */
  update: (patch: Partial<Settings>) => void;
}

function derive(settings: Settings): Pick<SettingsStore, 'settings' | 'theme' | 'keymap'> {
  return {
    settings,
    theme: themeById(settings.theme),
    keymap: buildKeymap(settings.keymapPreset, OS, settings.keybindings),
  };
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Writes any pending change now (e.g. before the window closes). */
export async function flushSettings(): Promise<void> {
  if (saveTimer === undefined) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  await persist();
}

async function persist(): Promise<void> {
  try {
    await saveSettings(useSettings.getState().settings);
  } catch (err) {
    console.warn(`lumen: settings not saved: ${errorMessage(err)}`);
  }
}

const STANDARD: Record<Look, Theme> = {
  minimal: MINIMAL,
  notebook: NOTEBOOK,
  classic: LUMEN_DARK,
};

/** The change to another look. Each look has a standard theme; one the person chose stays. */
export function switchLook(theme: string, look: Look): Partial<Settings> {
  const standard = Object.values(STANDARD).some((t) => t.id === theme);
  return { look, ...(standard && { theme: STANDARD[look].id }) };
}

/** What the main screen looks like. */
export const useLook = (): Look => useSettings((s) => s.settings.look ?? 'minimal');

export const useSettings = create<SettingsStore>()((set, get) => ({
  ...derive(DEFAULT_SETTINGS),
  load: async () => {
    try {
      set(derive({ ...DEFAULT_SETTINGS, ...(await loadSettings()) }));
    } catch (err) {
      console.warn(`lumen: using default settings: ${errorMessage(err)}`);
    }
  },
  restyle: () => {
    set(derive({ ...get().settings }));
  },
  update: (patch) => {
    set(derive({ ...get().settings, ...patch }));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      void persist();
    }, SAVE_DELAY_MS);
  },
}));
