// The single IPC module on the UI side. Components import from here, never from bindings.ts.
import { commands, type AppVersion } from './bindings';

/** IPC contract version this UI was built against; must match the core's `IPC_SCHEMA`. */
export const IPC_SCHEMA = 1;

export type { AppVersion };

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
