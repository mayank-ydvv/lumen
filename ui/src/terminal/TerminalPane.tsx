import { RotateCw, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { applyTheme } from '../design/applyTheme';
import {
  dockHeight,
  MINIMAL_NARROW,
  MINIMAL_WIDE,
  NARROW,
  WIDE,
  type PageGeometry,
} from '../page/headings';
import { LineNotes } from '../page/LineNotes';
import { Margin, MARGIN } from '../page/Margin';
import { StartPage } from '../page/StartPage';
import { Welcome } from '../page/Welcome';
import { lessonRun } from '../learn/lessons';
import { ContextBar, PageContext } from '../chrome/ContextBar';
import { ErrorCard } from '../blocks/ErrorCard';
import { BlockChrome } from '../blocks/BlockChrome';
import type { BlockView } from '../blocks/blockView';
import '@xterm/xterm/css/xterm.css';
import { contains, leaves } from '../layout/tree';
import { paneLook, useProfiles } from '../store/profiles';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import { useWorkflows } from '../store/workflows';
import { hasLinkModifier, openLink } from './linkActions';
import { RunCard } from '../workflows/RunCard';
import { forgetCursor, hoverPart, noteCursor, useExplain } from '../learn/explain';
import { openSessions, pendingRestores } from './registry';
import { TerminalSession } from './session';
import { sshHostId } from '../ssh/hosts';
import { hostName } from '../store/sshHosts';

function currentLook(profile: string | undefined) {
  const { theme, settings } = useSettings.getState();
  return paneLook(profile, { theme, settings }, useProfiles.getState().profiles);
}

/** A pane narrower than this gets a slimmer number column. */
const NARROW_PANE = 640;

/** Kept free of notes on the right, where the next command's time may be. */
const LABEL_ROOM = 190;

/** Beside the margin, the terminal keeps at least this many characters a line. */
const COLUMNS = 80;

const never = () => () => undefined;

function isFocused(paneId: string): boolean {
  const { tabs, activeId } = useTabs.getState();
  return tabs.find((t) => t.id === activeId)?.focusedPaneId === paneId;
}

/** One pane's terminal, filling its parent. Stays mounted while its tab is hidden. */
export function TerminalPane({ paneId, focused }: { paneId: string; focused: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const session = useRef<TerminalSession | undefined>(undefined);
  const [blocks, setBlocks] = useState<BlockView>();
  const [ptyPane, setPtyPane] = useState<number>();
  const [noHooks, setNoHooks] = useState(false);
  const [hooked, setHooked] = useState(true);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const base = useSettings((s) => s.theme);
  const baseSettings = useSettings((s) => s.settings);
  const profiles = useProfiles((s) => s.profiles);
  const profile = useTabs((s) => s.panes[paneId]?.profile);
  const remote = sshHostId(profile) !== undefined;
  const { theme, settings } = useMemo(
    () => paneLook(profile, { theme: base, settings: baseSettings }, profiles),
    [profile, base, baseSettings, profiles],
  );
  // The page needs to know where prompts and commands are; other panes stay plain terminals.
  const paged =
    settings.look !== 'classic' && settings.shellIntegration && !remote && hooked && !noHooks;
  const minimal = paged && settings.look !== 'notebook';
  const narrow = width < NARROW_PANE;
  const dock = dockHeight(settings.fontSize, baseSettings.contextBar);
  const page = useMemo((): PageGeometry | null => {
    if (!paged) return null;
    if (minimal) return { ...(narrow ? MINIMAL_NARROW : MINIMAL_WIDE), dock };
    return narrow ? NARROW : WIDE;
  }, [paged, minimal, narrow, dock]);
  const fullScreen = useSyncExternalStore(
    blocks?.subscribe ?? never,
    () => blocks?.status().fullScreen ?? false,
  );
  const columns = WIDE.text + COLUMNS * settings.fontSize * 0.6 + 24;
  const margin =
    page !== null &&
    !minimal &&
    baseSettings.skill !== 'pro' &&
    !fullScreen &&
    width >= columns + MARGIN;

  // In the minimal look a failure is one line; this shows all of it.
  const [why, setWhy] = useState(false);
  const newest = useSyncExternalStore(
    blocks?.subscribe ?? never,
    () => blocks?.status().block ?? null,
  );
  const [seen, setSeen] = useState(newest);
  if (seen !== newest) {
    setSeen(newest);
    setWhy(false);
  }

  const pageNow = useRef(page);
  useLayoutEffect(() => {
    pageNow.current = page;
  }, [page]);

  // Before the terminal opens, so that the shell starts at the right size.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth); // 0 in a hidden tab
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    // Headings and notes in a pane with a theme of its own follow that theme.
    if (root.current) applyTheme(theme, root.current);
  }, [theme]);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let cancelled = false;
    const { updatePane, closePane } = useTabs.getState();
    const launchProfile = useTabs.getState().panes[paneId]?.profile;
    const look = currentLook(launchProfile);
    const restore = pendingRestores.get(paneId);
    // Restored SSH panes never reconnect on their own.
    const remote = sshHostId(launchProfile) !== undefined;
    const waitForUser =
      remote && (restore !== undefined || useTabs.getState().panes[paneId]?.disconnected === true);
    void TerminalSession.open(
      el,
      look.theme,
      look.settings,
      {
        onTitle: (title) => {
          updatePane(paneId, { title });
        },
        onCwd: (cwd) => {
          updatePane(paneId, { cwd });
        },
        onStart: (shell) => {
          updatePane(paneId, { shell });
        },
        // A clean exit closes the pane; otherwise keep it open so the message stays readable.
        onExit: (code) => {
          if (code === 0) closePane(paneId);
          else updatePane(paneId, { exitCode: code });
        },
        onRiskyPaste: (text) => {
          useUi.getState().setPendingPaste({ paneId, text });
        },
        onLinkHover: (link, event) => {
          useUi.getState().setHoveredLink({ paneId, link, x: event.clientX, y: event.clientY });
        },
        onLinkLeave: () => {
          const ui = useUi.getState();
          if (ui.hoveredLink?.paneId === paneId) ui.setHoveredLink(null);
        },
        broadcastTargets: () => {
          const tab = useTabs.getState().tabs.find((t) => contains(t.root, paneId));
          if (!tab?.broadcast) return undefined;
          return leaves(tab.root).flatMap((id) => {
            const session = openSessions.get(id);
            return session?.ptyPane === undefined ? [] : [session];
          });
        },
        onLinkActivate: (link, event) => {
          const s = openSessions.get(paneId);
          if (s && hasLinkModifier(event)) openLink(s, link);
        },
        explain: hoverPart,
        onCursor: (pane, text, at) => {
          noteCursor(paneId, pane, text, at);
        },
        onSearchHistory: () => {
          useUi.getState().setHistoryOpen(true);
        },
        onIntegrationMissing: () => {
          setNoHooks(true);
        },
      },
      { profile: launchProfile ?? null, cwd: restore?.cwd ?? null },
      restore,
      !waitForUser,
      pageNow.current,
    ).then((s) => {
      if (cancelled) {
        s.dispose();
        return;
      }
      pendingRestores.delete(paneId);
      session.current = s;
      setBlocks(s.blocks);
      setPtyPane(s.ptyPane);
      setHooked(s.hooked);
      setFooter(s.footer);
      openSessions.set(paneId, s);
      const latest = currentLook(launchProfile); // settings may have changed while it opened
      s.setLook(latest.theme, latest.settings);
      if (isFocused(paneId)) s.focus();
    });
    return () => {
      cancelled = true;
      openSessions.delete(paneId);
      forgetCursor(paneId);
      useWorkflows.getState().closeRun(paneId);
      session.current?.dispose();
      session.current = undefined;
      setBlocks(undefined);
    };
  }, [paneId]);

  useEffect(() => {
    session.current?.setLook(theme, settings);
  }, [theme, settings]);

  const searching = useUi((s) => s.findPane === paneId);
  useEffect(() => {
    blocks?.setSearching(searching);
  }, [blocks, searching]);
  useEffect(() => {
    if (blocks) session.current?.setPage(page);
  }, [blocks, page]);

  const raw = profiles.find((p) => p.id === (profile ?? baseSettings.defaultProfile))?.rawInput;
  const inputBox = baseSettings.inputBox && raw !== true;
  const broadcast = useTabs((s) => s.tabs.some((t) => t.broadcast && contains(t.root, paneId)));
  useEffect(() => {
    if (blocks) session.current?.setInputBox(inputBox);
  }, [blocks, inputBox]);
  useEffect(() => {
    session.current?.refreshInputBox();
  }, [broadcast]);

  useEffect(() => {
    if (focused) session.current?.focus();
  }, [focused]);

  // Padding lives on the container: FitAddon sizes the grid to its content box.
  return (
    <div ref={root} className="flex h-full w-full flex-col">
      <div className="flex min-h-0 w-full flex-1">
        <div className="relative min-w-0 flex-1">
          <div
            ref={container}
            className={`relative box-border h-full w-full overflow-hidden ${page ? '' : 'pt-2 pr-1 pb-1 pl-3'}`}
            data-testid="terminal"
          />
          {blocks && (
            <BlockChrome
              view={blocks}
              onExplain={
                ptyPane === undefined || remote
                  ? undefined
                  : (command) => {
                      useExplain.setState({ open: { pane: ptyPane, command } });
                    }
              }
            />
          )}
          {blocks && ptyPane !== undefined && !remote && !margin && (!minimal || why) && (
            <ErrorCard
              view={blocks}
              pane={ptyPane}
              {...(page && { left: page.rule })}
              onClose={() => {
                setWhy(false);
                session.current?.focus();
              }}
            />
          )}
          {blocks && minimal && page && ptyPane !== undefined && !fullScreen && (
            <LineNotes
              view={blocks}
              pane={ptyPane}
              left={page.text}
              right={LABEL_ROOM}
              onWhy={() => {
                setWhy(!why);
              }}
            />
          )}
          {blocks && minimal && page && inputBox && lessonRun(profile) === undefined && (
            <Welcome view={blocks} paneId={paneId} theme={theme} side={page.rule} dock={dock} />
          )}
          {blocks && page && !minimal && inputBox && lessonRun(profile) === undefined && (
            <StartPage view={blocks} paneId={paneId} left={page.rule} lesson={!margin} />
          )}
          <RunCard paneId={paneId} />
          {noHooks && (
            <NoHooksHint
              onDismiss={() => {
                setNoHooks(false);
              }}
            />
          )}
          <Reconnect
            paneId={paneId}
            onReconnect={() => {
              useTabs.getState().updatePane(paneId, { disconnected: false, exitCode: undefined });
              void session.current?.connect().then(() => session.current?.focus());
            }}
          />
        </div>
        {margin &&
          (blocks && ptyPane !== undefined ? (
            <Margin view={blocks} pane={ptyPane} paneId={paneId} />
          ) : (
            <div style={{ width: MARGIN }} className="shrink-0 bg-chrome/45" />
          ))}
      </div>
      {baseSettings.contextBar && !(page && (inputBox || minimal)) && (
        <ContextBar paneId={paneId} view={blocks} />
      )}
      {baseSettings.contextBar &&
        page &&
        blocks &&
        footer &&
        createPortal(
          <PageContext paneId={paneId} view={blocks} hint={!margin} plain={minimal} />,
          footer,
        )}
    </div>
  );
}

/** Lumen started the shell with its hooks but never heard from them, usually because the
 * shell's own startup files replace the prompt hooks. The pane works as a plain terminal. */
function NoHooksHint({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto flex max-w-md items-start gap-3 rounded-panel border border-line-strong bg-raised/95 py-2 pr-1.5 pl-3.5 text-ui shadow-xl backdrop-blur-sm animate-[pop-in_160ms_var(--ease-snappy)]"
      >
        <span className="text-fg-muted">
          <span className="text-fg">Command blocks are off in this pane.</span> Lumen's shell hooks
          didn't start — something in your shell's startup files may replace them. Everything else
          works as usual.
        </span>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="rounded-control p-1 text-fg-faint transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <X size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Over an SSH pane that isn't connected: restored from the last session, or its connection ended. */
function Reconnect({ paneId, onReconnect }: { paneId: string; onReconnect: () => void }) {
  const info = useTabs((s) => s.panes[paneId]);
  const hostId = sshHostId(info?.profile);
  if (hostId === undefined || !(info?.disconnected === true || info?.exitCode !== undefined)) {
    return null;
  }
  const name = hostName(hostId) ?? 'this server';
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center">
      <div className="pointer-events-auto flex items-center gap-3 rounded-panel border border-line-strong bg-raised/95 py-1.5 pr-1.5 pl-3.5 text-ui shadow-xl backdrop-blur-sm animate-[pop-in_160ms_var(--ease-snappy)]">
        <span className="text-fg-muted">
          {info.disconnected === true ? 'Not connected to ' : 'Disconnected from '}
          <span className="text-fg">{name}</span>
        </span>
        <button
          type="button"
          onClick={onReconnect}
          className="flex items-center gap-1.5 rounded-control bg-accent px-2.5 py-1 font-medium text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <RotateCw size={13} aria-hidden /> Reconnect
        </button>
      </div>
    </div>
  );
}
