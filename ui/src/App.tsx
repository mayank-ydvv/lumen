import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { TitleBar } from './chrome/TitleBar';
import { applyTheme } from './design/applyTheme';
import { matchKey, type Action } from './keys/keymap';
import { PaneGrid } from './layout/PaneGrid';
import { loadSession, onQuitRequested } from './ipc';
import { restoreSession, saveAndQuit, startAutosave } from './session/saver';
import { useAppStore } from './store/appStore';
import { useProfiles } from './store/profiles';
import { useSettings } from './store/settings';
import { useTabs } from './store/tabs';
import { useUi } from './store/ui';
import { BenchOverlay } from './terminal/BenchOverlay';

function runAction(action: Action): void {
  const ws = useTabs.getState();
  switch (action.type) {
    case 'newTab':
      ws.add();
      break;
    case 'closePane': {
      const tab = ws.tabs.find((t) => t.id === ws.activeId);
      if (tab) ws.closePane(tab.focusedPaneId);
      break;
    }
    case 'nextTab':
      ws.cycle(1);
      break;
    case 'prevTab':
      ws.cycle(-1);
      break;
    case 'selectTab':
      ws.activateIndex(action.index);
      break;
    case 'splitRight':
      ws.split('row');
      break;
    case 'splitDown':
      ws.split('column');
      break;
    case 'focusPane':
      ws.focusDirection(action.dir);
      break;
    case 'toggleZoom':
      ws.toggleZoom();
      break;
    case 'openSettings':
      useUi.getState().setSettingsOpen(!useUi.getState().settingsOpen);
      break;
  }
}

/** App-wide shortcuts, handled before xterm sees the key. */
function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      if (ui.recordingKeys) return; // the shortcut editor wants this key
      const action = matchKey(e, useSettings.getState().keymap);
      if (!action) return;
      // Behind the settings sheet only its own toggle works, so Cmd+W can't close a hidden pane.
      if (ui.settingsOpen && action.type !== 'openSettings') return;
      e.preventDefault();
      e.stopPropagation();
      runAction(action);
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true });
    };
  }, []);
}

/**
 * Opens the first tab (unless a session was restored), saves as the workspace changes,
 * and quits when the last tab closes. Closing the last tab on purpose forgets the session.
 */
function useTabLifecycle(): void {
  const count = useTabs((s) => s.tabs.length);
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current) {
      opened.current = true;
      if (count === 0) useTabs.getState().add();
    } else if (count === 0) {
      void saveAndQuit(); // with no tabs, saving clears the session
    }
  }, [count]);

  useEffect(() => {
    const stop = startAutosave();
    const off = onQuitRequested(() => void saveAndQuit());
    return () => {
      stop();
      void off.then((unlisten) => {
        unlisten();
      });
    };
  }, []);
}

function Workspace({ version }: { version: string }) {
  const tabs = useTabs((s) => s.tabs);
  const activeId = useTabs((s) => s.activeId);
  useShortcuts();
  useTabLifecycle();

  return (
    <div className="flex h-full flex-col bg-chrome">
      <TitleBar />
      <main
        aria-label={`Lumen v${version}`}
        className="relative mx-1.5 mb-1.5 flex-1 overflow-hidden rounded-panel border border-line bg-canvas"
      >
        {tabs.map((tab) => (
          <div
            key={tab.id}
            role="tabpanel"
            aria-hidden={tab.id !== activeId}
            className={`absolute inset-0 ${tab.id === activeId ? '' : 'invisible'}`}
          >
            <PaneGrid tab={tab} active={tab.id === activeId} />
          </div>
        ))}
      </main>
      <SettingsHost />
      <BenchOverlay />
    </div>
  );
}

export function App() {
  const version = useAppStore((s) => s.version);
  const loadVersion = useAppStore((s) => s.loadVersion);
  const theme = useSettings((s) => s.theme);
  const [settingsReady, setSettingsReady] = useState(false);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    void loadVersion();
    // Terminals open with the saved look, so wait for it (a failed load means defaults).
    // The saved session loads alongside, so restoring adds no round trip.
    const session = loadSession();
    void Promise.allSettled([useSettings.getState().load(), useProfiles.getState().load()])
      .then(() => restoreSession(session)) // needs the "restore session" setting
      .finally(() => {
        setSettingsReady(true);
      });
  }, [loadVersion]);

  if (version.status === 'ready' && settingsReady) return <Workspace version={version.version} />;

  return (
    <main
      data-tauri-drag-region
      className="flex h-full flex-col items-center justify-center gap-2 bg-chrome"
    >
      <h1 className="text-2xl font-semibold tracking-tight text-accent">Lumen</h1>
      {version.status === 'loading' && <p className="text-fg-muted">Connecting to core…</p>}
      {version.status === 'error' && (
        <p role="alert" className="max-w-md text-center text-danger">
          Could not reach the core: {version.message}
        </p>
      )}
    </main>
  );
}

/** The settings sheet is loaded on first open (and fetched when idle), keeping it out of
 * the code parsed at startup. */
const SettingsDialog = lazy(() =>
  import('./settings/SettingsDialog').then((m) => ({ default: m.SettingsDialog })),
);

function SettingsHost() {
  const open = useUi((s) => s.settingsOpen);
  const [wanted, setWanted] = useState(false);
  if (open && !wanted) setWanted(true);
  useEffect(() => {
    const timer = setTimeout(() => void import('./settings/SettingsDialog'), 3000);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return wanted ? (
    <Suspense fallback={null}>
      <SettingsDialog />
    </Suspense>
  ) : null;
}
