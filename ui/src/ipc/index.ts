// The single IPC module on the UI side. Components import from here, never from bindings.ts.
import {
  commands,
  events,
  type NextLaunch_Deserialize,
  type SavedPane_Deserialize,
  type SavedSession_Serialize,
  type AppVersion,
  type EnvVar,
  type KeyBinding_Serialize,
  type Look,
  type Profile_Serialize,
  type Settings_Serialize,
  type OwnTheme,
  type ShellInfo,
} from './bindings';

/** IPC contract version this UI was built against; must match the core's `IPC_SCHEMA`. */
export const IPC_SCHEMA = 13;

export type { AppVersion };
/** Floats are typed `number | null` by specta (NaN serializes as null); the core clamps
 * NaN away, so number fields are narrowed here and a stray null takes the default. */
type Floats<T> = { [K in keyof T]: number extends T[K] ? number : T[K] };
export type Settings = Floats<Settings_Serialize>;
export type KeyBinding = KeyBinding_Serialize;
export type Profile = Profile_Serialize;
export type { EnvVar, Look, OwnTheme, ShellInfo };

/** Mirrors the core's `Settings::default()`; used until the saved settings arrive. */
export const DEFAULT_SETTINGS: Settings = {
  look: 'minimal',
  computerLine: true,
  theme: 'minimal',
  ownThemes: [],
  highContrast: false,
  fontFamily: '',
  fontSize: 13.5,
  lineHeight: 1.2,
  cursorStyle: 'bar',
  cursorBlink: true,
  scrollback: 10_000,
  opacity: 1,
  blur: false,
  keymapPreset: 'lumen',
  keybindings: [],
  defaultProfile: null,
  restoreSession: true,
  shellIntegration: true,
  historyMb: 25,
  contextBar: true,
  inputBox: true,
  skill: null,
  screenReader: false,
  reduceMotion: false,
  shield: true,
  shieldOff: [],
  ai: false,
  aiProvider: 'claude',
  claudeModel: 'opus',
  aiModels: {},
  ollamaModel: '',
  ollamaPort: 11434,
  notify: true,
  quakeHotkey: 'off',
};

export async function loadSettings(): Promise<Settings> {
  const saved = await commands.settingsGet();
  return {
    ...saved,
    fontSize: saved.fontSize ?? DEFAULT_SETTINGS.fontSize,
    lineHeight: saved.lineHeight ?? DEFAULT_SETTINGS.lineHeight,
    opacity: saved.opacity ?? DEFAULT_SETTINGS.opacity,
  };
}
export const saveSettings = (settings: Settings): Promise<null> => commands.settingsSet(settings);
/** Installed monospace font families (scanned once, on first call). */
export const listFonts = (): Promise<string[]> => commands.fontsList();

/** Fetches the core's version and checks that it speaks the same IPC contract. */
export async function fetchAppVersion(): Promise<AppVersion> {
  const version = await commands.appVersion();
  if (version.ipcSchema !== IPC_SCHEMA) {
    throw new Error(
      `IPC schema mismatch: core speaks v${String(version.ipcSchema)}, UI expects v${String(IPC_SCHEMA)}`,
    );
  }
  return version;
}

/** Readable message from anything a command rejects with (IpcError objects included). */
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const { message } = err;
    if (typeof message === 'string') return message;
  }
  return String(err);
}

/** Whether a command rejected with an `IpcError` of this code. */
export function hasErrorCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === code;
}

/** Installed shells, the user's default first (detected once per run). */
export const listShells = (): Promise<ShellInfo[]> => commands.shellsList();
export const loadProfiles = (): Promise<Profile[]> => commands.profilesGet();
export const saveProfiles = (profiles: Profile[]): Promise<null> => commands.profilesSet(profiles);

export type SavedPane = SavedPane_Deserialize;
export type NextLaunch = NextLaunch_Deserialize;
export type SavedSession = SavedSession_Serialize;

export const loadSession = (): Promise<SavedSession | null> => commands.sessionLoad();
export const storeSession = (layout: string, panes: SavedPane[], next: NextLaunch): Promise<null> =>
  commands.sessionSave(layout, panes, next);
export const clearSession = (): Promise<null> => commands.sessionClear();
/** Quits the app (call after saving). */
export const appQuit = (): Promise<void> => commands.appQuit();
/** The user closed the window or quit: save, then call `appQuit`. */
export const onQuitRequested = (cb: () => void): Promise<() => void> =>
  events.quitRequested.listen(() => {
    cb();
  });
