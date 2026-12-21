/**
 * Saves the workspace (tabs, pane trees, each pane's folder and recent output) so the
 * next launch can bring it back. Saves after layout changes, every 30 s while output is
 * flowing, and when the app quits; unchanged workspaces are not written again.
 */
import {
  appQuit,
  clearSession,
  errorMessage,
  loadSession,
  storeSession,
  type SavedPane,
} from '../ipc';
import { leaves } from '../layout/tree';
import { flushSettings, useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { openSessions, pendingRestores } from '../terminal/registry';
import { restoreLayout, snapshotLayout } from './layout';

/** Lines of output kept per pane. Bounded so the file and restore stay small. */
export const RESTORE_LINES = 1000;
const LAYOUT_DELAY_MS = 1000;
const PERIOD_MS = 30_000;

let lastLayout = '';
const lastVersions = new Map<string, number>();
let chain: Promise<void> = Promise.resolve();

function forget(): void {
  lastLayout = '';
  lastVersions.clear();
}

async function saveNow(): Promise<void> {
  const state = useTabs.getState();
  if (!useSettings.getState().settings.restoreSession || state.tabs.length === 0) {
    forget();
    await clearSession();
    return;
  }
  const layout = JSON.stringify(snapshotLayout(state));
  const ids = state.tabs.flatMap((t) => leaves(t.root));
  const version = (id: string) => openSessions.get(id)?.outputVersion ?? -1;
  if (layout === lastLayout && ids.every((id) => lastVersions.get(id) === version(id))) return;

  const panes: SavedPane[] = await Promise.all(
    ids.map(async (paneId) => {
      const session = openSessions.get(paneId);
      const pending = pendingRestores.get(paneId); // restored but not opened yet
      return {
        paneId,
        cwd: session ? await session.cwd() : (pending?.cwd ?? null),
        scrollback: session ? session.serialize(RESTORE_LINES) : (pending?.scrollback ?? ''),
      };
    }),
  );
  await storeSession(layout, panes);
  lastLayout = layout;
  lastVersions.clear();
  for (const id of ids) lastVersions.set(id, version(id));
}

/** Saves (or clears, with no tabs or restore off). Calls run one at a time. */
export function saveSession(): Promise<void> {
  chain = chain.then(saveNow).catch((err: unknown) => {
    console.warn(`lumen: session not saved: ${errorMessage(err)}`);
  });
  return chain;
}

/**
 * Rebuilds the last session's tabs and queues each pane's output and folder for when
 * its terminal opens. Returns false (start fresh) if restore is off or nothing usable is saved.
 */
export async function restoreSession(): Promise<boolean> {
  if (!useSettings.getState().settings.restoreSession) return false;
  try {
    const saved = await loadSession();
    const state = saved && restoreLayout(saved.layout);
    if (!saved || !state) return false;
    for (const pane of saved.panes) {
      if (pane.paneId in state.panes) {
        pendingRestores.set(pane.paneId, { scrollback: pane.scrollback, cwd: pane.cwd });
      }
    }
    useTabs.setState(state);
    return true;
  } catch (err) {
    console.warn(`lumen: session not restored: ${errorMessage(err)}`);
    return false;
  }
}

/** Saves everything that is pending, then quits. */
export async function saveAndQuit(): Promise<void> {
  await Promise.allSettled([saveSession(), flushSettings()]);
  await appQuit();
}

/** Starts saving on layout changes and periodically. Returns a stop function. */
export function startAutosave(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = useTabs.subscribe((s, prev) => {
    if (s.tabs === prev.tabs && s.activeId === prev.activeId) return;
    clearTimeout(timer);
    timer = setTimeout(() => void saveSession(), LAYOUT_DELAY_MS);
  });
  const offSetting = useSettings.subscribe((s, prev) => {
    if (s.settings.restoreSession !== prev.settings.restoreSession) void saveSession();
  });
  const interval = setInterval(() => void saveSession(), PERIOD_MS);
  return () => {
    unsubscribe();
    offSetting();
    clearTimeout(timer);
    clearInterval(interval);
  };
}
