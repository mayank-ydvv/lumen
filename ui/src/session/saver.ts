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
  type NextLaunch,
  type SavedPane,
  type SavedSession,
} from '../ipc';
import { appRestart, updateInstall } from '../ipc/about';
import { leaves } from '../layout/tree';
import { flushSettings, useSettings } from '../store/settings';
import { useTabs, type TabsState } from '../store/tabs';
import { openSessions, pendingRestores } from '../terminal/registry';
import { restoreLayout, savedBlocks, snapshotLayout } from './layout';
import { nextSize } from './launchSize';
import { parseBlocks, type SavedBlock } from './marks';
import { sshHostId } from '../ssh/hosts';

/** Lines of output kept per pane. Bounded so the file and restore stay small. */
export const RESTORE_LINES = 1000;
const LAYOUT_DELAY_MS = 1000;
const PERIOD_MS = 30_000;

interface PaneState {
  pane: SavedPane;
  blocks: SavedBlock[];
}

let lastLayout = '';
const lastVersions = new Map<string, number>();
/** Each pane's last saved state, reused while its output hasn't changed. */
const paneCache = new Map<string, { version: number } & PaneState>();
let chain: Promise<void> = Promise.resolve();

function forget(): void {
  lastLayout = '';
  lastVersions.clear();
  paneCache.clear();
}

/** A pane's folder and recent output. Serializing is O(lines) on the UI thread, so it runs
 * only for panes whose output changed since the last save. */
async function savePane(paneId: string, version: number): Promise<PaneState> {
  const cached = paneCache.get(paneId);
  if (cached?.version === version) return cached;
  const session = openSessions.get(paneId);
  const pending = pendingRestores.get(paneId); // restored but not opened yet
  const cwd = session ? await session.cwd() : (pending?.cwd ?? null);
  const { scrollback, blocks } = session?.save(RESTORE_LINES) ??
    pending ?? { scrollback: '', blocks: [] };
  const state = { pane: { paneId, cwd, scrollback }, blocks };
  if (session) paneCache.set(paneId, { version, ...state });
  return state;
}

/** The pane that has the keyboard: the core starts its shell first next time. */
function nextLaunch({ tabs, activeId, panes }: TabsState): NextLaunch {
  const tab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  const paneId = tab?.focusedPaneId ?? '';
  // Unknown size (never opened): the core then doesn't start early.
  const { cols, rows } = nextSize(openSessions.get(paneId)?.size ?? { cols: 0, rows: 0 });
  return { paneId, profile: panes[paneId]?.profile ?? null, cols, rows };
}

async function saveNow(): Promise<void> {
  const state = useTabs.getState();
  if (!useSettings.getState().settings.restoreSession || state.tabs.length === 0) {
    forget();
    await clearSession();
    return;
  }
  const shape = snapshotLayout(state);
  const layout = JSON.stringify(shape);
  const ids = state.tabs.flatMap((t) => leaves(t.root));
  const version = (id: string) => openSessions.get(id)?.outputVersion ?? -1;
  if (layout === lastLayout && ids.every((id) => lastVersions.get(id) === version(id))) return;

  const saved = await Promise.all(ids.map((id) => savePane(id, version(id))));
  const blocks = Object.fromEntries(
    saved.flatMap((s) => (s.blocks.length > 0 ? [[s.pane.paneId, s.blocks]] : [])),
  );
  await storeSession(
    JSON.stringify({ ...shape, blocks }),
    saved.map((s) => s.pane),
    nextLaunch(state),
  );
  lastLayout = layout;
  lastVersions.clear();
  for (const id of ids) lastVersions.set(id, version(id));
  for (const id of paneCache.keys()) if (!ids.includes(id)) paneCache.delete(id);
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
 * `saved` may already be loading (started alongside the settings, to save a round trip at
 * startup); it is used only once the settings say restore is on.
 */
export async function restoreSession(
  saved: Promise<SavedSession | null> = loadSession(),
): Promise<boolean> {
  saved.catch(() => undefined); // handled below, or not needed
  if (!useSettings.getState().settings.restoreSession) return false;
  try {
    const session = await saved;
    const state = session && restoreLayout(session.layout);
    if (!session || !state) return false;
    const blocks = savedBlocks(session.layout);
    for (const { paneId, scrollback, cwd } of session.panes) {
      if (paneId in state.panes) {
        pendingRestores.set(paneId, { scrollback, cwd, blocks: parseBlocks(blocks[paneId]) });
      }
    }
    // Restored SSH panes never reconnect on their own: they open disconnected.
    for (const [id, info] of Object.entries(state.panes)) {
      if (sshHostId(info.profile) !== undefined) state.panes[id] = { ...info, disconnected: true };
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

/** Saves everything that is pending, installs the version last shown and starts Lumen again. On
 * Windows the installer does the restart. */
export async function updateAndRestart(): Promise<void> {
  const save = () => Promise.allSettled([saveSession(), flushSettings()]);
  await save();
  await updateInstall();
  await save(); // the download took a while
  await appRestart();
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
