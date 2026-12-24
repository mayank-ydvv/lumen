import { create } from 'zustand';
import {
  type EnvVar,
  errorMessage,
  listShells,
  loadProfiles,
  saveProfiles,
  type Profile,
  type Settings,
  type ShellInfo,
} from '../ipc';
import { themeById, type Theme } from '../themes';

const SAVE_DELAY_MS = 400;

interface ProfilesStore {
  profiles: Profile[];
  /** Empty until the picker or the profile editor first asks. */
  shells: ShellInfo[];
  load: () => Promise<void>;
  loadShells: () => Promise<void>;
  /** Replaces the list at once and saves it shortly after. */
  setProfiles: (profiles: Profile[]) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let shellsRequested = false;

export const useProfiles = create<ProfilesStore>()((set, get) => ({
  profiles: [],
  shells: [],
  load: async () => {
    try {
      set({ profiles: await loadProfiles() });
    } catch (err) {
      console.warn(`lumen: profiles not loaded: ${errorMessage(err)}`);
    }
  },
  loadShells: async () => {
    if (shellsRequested) return;
    shellsRequested = true;
    try {
      set({ shells: await listShells() });
    } catch (err) {
      shellsRequested = false;
      console.warn(`lumen: shells not listed: ${errorMessage(err)}`);
    }
  },
  setProfiles: (profiles) => {
    set({ profiles });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveProfiles(get().profiles).catch((err: unknown) => {
        console.warn(`lumen: profiles not saved: ${errorMessage(err)}`);
      });
    }, SAVE_DELAY_MS);
  },
}));

/** A new profile's id: short, unique among `existing`. */
export function newProfileId(existing: readonly Profile[]): string {
  let n = existing.length + 1;
  while (existing.some((p) => p.id === `profile-${String(n)}`)) n++;
  return `profile-${String(n)}`;
}

/**
 * How a pane looks: the app's theme and settings, with its profile's overrides on top.
 * `profileId` falls back to the default profile, like the core does when spawning.
 */
export function paneLook(
  profileId: string | undefined,
  base: { theme: Theme; settings: Settings },
  profiles: readonly Profile[],
): { theme: Theme; settings: Settings } {
  const id = profileId ?? base.settings.defaultProfile;
  const profile = profiles.find((p) => p.id === id);
  if (!profile) return base;
  return {
    theme: profile.theme ? themeById(profile.theme, base.settings) : base.theme,
    settings:
      profile.fontSize == null ? base.settings : { ...base.settings, fontSize: profile.fontSize },
  };
}

export function envToText(env: readonly EnvVar[]): string {
  return env.map((v) => `${v.name}=${v.value}`).join('\n');
}

/** `KEY=value` per line; lines without a valid name are dropped. O(n) characters. */
export function parseEnv(text: string): EnvVar[] {
  return text
    .split('\n')
    .map((line) => {
      const at = line.indexOf('=');
      return at < 0
        ? { name: '', value: '' }
        : { name: line.slice(0, at).trim(), value: line.slice(at + 1) };
    })
    .filter((v) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name));
}
