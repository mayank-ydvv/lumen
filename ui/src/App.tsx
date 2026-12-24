import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Announcer } from './a11y/Announcer';
import { ComputerLine } from './chrome/ComputerLine';
import { TitleBar } from './chrome/TitleBar';
import { applyTheme } from './design/applyTheme';
import { matchKey } from './keys/keymap';
import { Palette } from './palette/Palette';
import { runAction } from './palette/registry';
import { SearchAll } from './search/SearchAll';
import { HistoryPanel } from './history/HistoryPanel';
import { WorkflowsPanel } from './workflows/WorkflowsPanel';
import { SshPromptDialog } from './ssh/SshPromptDialog';
import { useSshHosts } from './store/sshHosts';
import { LinkHint } from './terminal/LinkHint';
import { PasteDialog } from './terminal/PasteDialog';
import { DangerDialog } from './learn/DangerDialog';
import { CommandBuilder } from './learn/CommandBuilder';
import { ExplainCard } from './learn/ExplainCard';
import { AskPanel } from './learn/AskPanel';
import { PluginHost } from './plugins/PluginHost';
import { PluginNote } from './plugins/PluginNote';
import { usePlugins } from './plugins/store';
import { LearnDrawer } from './learn/LearnDrawer';
import { Tour } from './learn/Tour';
import { PaneGrid } from './layout/PaneGrid';
import { loadSession, onQuitRequested } from './ipc';
import { restoreSession, saveAndQuit, startAutosave } from './session/saver';
import { useAppStore } from './store/appStore';
import { useProfiles } from './store/profiles';
import { useLook, useSettings } from './store/settings';
import { useTabs } from './store/tabs';
import { useUi } from './store/ui';
import { WINDOW_KIND } from './windowKind';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BenchOverlay } from './terminal/BenchOverlay';

/** App-wide shortcuts, handled before xterm sees the key. */
function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      // The shortcut editor wants this key; a paste question must be answered first.
      if (ui.recordingKeys || ui.pendingPaste) return;
      const action = matchKey(e, useSettings.getState().keymap);
      if (!action) return;
      // Behind the settings sheet only its own toggle works, so Cmd+W can't close a hidden pane.
      if (ui.settingsOpen && action.type !== 'openSettings') return;
      if (ui.searchOpen || ui.paletteOpen) return;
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
    } else if (count === 0 && WINDOW_KIND === 'quake') {
      // The drop-down hides with a fresh tab ready for next time.
      useTabs.getState().add();
      void getCurrentWindow().hide();
    } else if (count === 0) {
      void saveAndQuit(); // with no tabs, saving clears the session
    }
  }, [count]);

  useEffect(() => {
    // Only the main window owns the saved session.
    if (WINDOW_KIND === 'quake') return;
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
  const look = useLook();
  const flat = look !== 'classic';
  const line = useSettings((s) => s.settings.computerLine !== false);
  useShortcuts();
  useTabLifecycle();

  return (
    <div className="flex h-full flex-col bg-chrome">
      <TitleBar />
      <div
        className={`relative flex min-h-0 flex-1 ${flat ? '[&>aside]:rounded-none [&>aside]:border-y-0 [&>aside]:border-r-0' : 'mx-1.5 mb-1.5 gap-1.5'}`}
      >
        <main
          data-region="terminal"
          aria-label={`Lumen v${version}`}
          className={`relative min-w-0 flex-1 overflow-hidden bg-canvas ${flat ? '' : 'rounded-panel border border-line'}`}
        >
          {tabs.map((tab) => (
            <div
              key={tab.id}
              role="tabpanel"
              aria-labelledby={`tab-${tab.id}`}
              aria-hidden={tab.id !== activeId}
              className={`absolute inset-0 ${tab.id === activeId ? '' : 'invisible'}`}
            >
              <PaneGrid tab={tab} active={tab.id === activeId} />
            </div>
          ))}
        </main>
        <LearnDrawer />
        <AgentHost />
        <ToolsHost />
        <PluginHost />
      </div>
      {look === 'minimal' && line && <ComputerLine />}
      <SettingsHost />
      <PasteDialog />
      <DangerDialog />
      <ExplainCard />
      <AskPanel />
      <CommandBuilder />
      <Tour />
      <LinkHint />
      <SearchAll />
      <HistoryPanel />
      <Palette />
      <WorkflowsPanel />
      <SshPromptDialog />
      <PluginNote />
      <Announcer />
      <BenchOverlay />
    </div>
  );
}

export function App() {
  const version = useAppStore((s) => s.version);
  const loadVersion = useAppStore((s) => s.loadVersion);
  const theme = useSettings((s) => s.theme);
  const reduceMotion = useSettings((s) => s.settings.reduceMotion);
  const [settingsReady, setSettingsReady] = useState(false);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.motion = reduceMotion ? 'reduce' : 'system';
  }, [reduceMotion]);

  useEffect(() => {
    void loadVersion();
    // Terminals open with the saved look, so wait for it (a failed load means defaults).
    // The saved session loads alongside, so restoring adds no round trip.
    const session = WINDOW_KIND === 'main' ? loadSession() : Promise.resolve(null);
    void Promise.allSettled([
      useSettings.getState().load(),
      useProfiles.getState().load(),
      useSshHosts.getState().load(),
      usePlugins.getState().load(), // the saved theme may be a plugin's
    ])
      .then(() => restoreSession(session)) // needs the "restore session" setting
      .finally(() => {
        // Nobody chose a level yet: the first launch.
        if (useSettings.getState().settings.skill === null) {
          useUi.getState().setTour({ step: 0, byHand: false });
        }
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

const AgentPanel = lazy(() =>
  import('./claude/AgentPanel').then((m) => ({ default: m.AgentPanel })),
);

const ToolsPanel = lazy(() =>
  import('./tools/ToolsPanel').then((m) => ({ default: m.ToolsPanel })),
);

function ToolsHost() {
  const open = useUi((s) => s.toolsOpen);
  return open ? (
    <Suspense fallback={null}>
      <ToolsPanel />
    </Suspense>
  ) : null;
}

/** Sessions live in the core and the panel's store, so they go on while it is hidden. */
function AgentHost() {
  const open = useUi((s) => s.agentOpen);
  return open ? (
    <Suspense fallback={null}>
      <AgentPanel />
    </Suspense>
  ) : null;
}
