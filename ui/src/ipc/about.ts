import { commands, type About, type NewVersion } from './bindings';

export type { About, NewVersion };

export const about = (): Promise<About> => commands.about();
/** Shows the folder with the notes on Lumen's own errors. */
export const errorNotesOpen = (): Promise<void> => commands.errorNotesOpen().then(() => undefined);
export const appRestart = (): Promise<void> => commands.appRestart();

/** Asks for the newest version; null if this is it. Only ever after a click. */
export const updateCheck = (): Promise<NewVersion | null> => commands.updateCheck();
/** Installs the version last shown. It runs after a restart. */
export const updateInstall = (): Promise<void> => commands.updateInstall().then(() => undefined);

/** Notes an error of the window in a local file. The core drops all but its kind and the
 * places in the code it came through. Never throws. */
export function noteWindowError(error: unknown): void {
  // What else can be thrown says nothing about where.
  if (!(error instanceof Error)) return;
  commands.windowError(error.name, (error.stack ?? '').slice(0, 20_000)).catch(() => undefined);
}

/** Notes errors nothing else catches. */
export function watchWindowErrors(target: Window = window): void {
  target.addEventListener('error', (e) => {
    noteWindowError(e.error);
  });
  target.addEventListener('unhandledrejection', (e) => {
    noteWindowError(e.reason);
  });
}
