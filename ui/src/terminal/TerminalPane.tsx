import { useEffect, useMemo, useRef } from 'react';
import '@xterm/xterm/css/xterm.css';
import { contains, leaves } from '../layout/tree';
import { paneLook, useProfiles } from '../store/profiles';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import { hasLinkModifier, openLink } from './linkActions';
import { openSessions, pendingRestores } from './registry';
import { TerminalSession } from './session';

function currentLook(profile: string | undefined) {
  const { theme, settings } = useSettings.getState();
  return paneLook(profile, { theme, settings }, useProfiles.getState().profiles);
}

function isFocused(paneId: string): boolean {
  const { tabs, activeId } = useTabs.getState();
  return tabs.find((t) => t.id === activeId)?.focusedPaneId === paneId;
}

/** One pane's terminal, filling its parent. Stays mounted while its tab is hidden. */
export function TerminalPane({ paneId, focused }: { paneId: string; focused: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const session = useRef<TerminalSession | undefined>(undefined);
  const base = useSettings((s) => s.theme);
  const baseSettings = useSettings((s) => s.settings);
  const profiles = useProfiles((s) => s.profiles);
  const profile = useTabs((s) => s.panes[paneId]?.profile);
  const { theme, settings } = useMemo(
    () => paneLook(profile, { theme: base, settings: baseSettings }, profiles),
    [profile, base, baseSettings, profiles],
  );

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let cancelled = false;
    const { updatePane, closePane } = useTabs.getState();
    const launchProfile = useTabs.getState().panes[paneId]?.profile;
    const look = currentLook(launchProfile);
    const restore = pendingRestores.get(paneId);
    void TerminalSession.open(
      el,
      look.theme,
      look.settings,
      {
        onTitle: (title) => {
          updatePane(paneId, { title });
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
            const pty = openSessions.get(id)?.ptyPane;
            return pty === undefined ? [] : [pty];
          });
        },
        onLinkActivate: (link, event) => {
          const s = openSessions.get(paneId);
          if (s && hasLinkModifier(event)) openLink(s, link);
        },
      },
      { profile: launchProfile ?? null, cwd: restore?.cwd ?? null },
      restore?.scrollback,
    ).then((s) => {
      if (cancelled) {
        s.dispose();
        return;
      }
      pendingRestores.delete(paneId);
      session.current = s;
      openSessions.set(paneId, s);
      const latest = currentLook(launchProfile); // settings may have changed while it opened
      s.setLook(latest.theme, latest.settings);
      if (isFocused(paneId)) s.focus();
    });
    return () => {
      cancelled = true;
      openSessions.delete(paneId);
      session.current?.dispose();
      session.current = undefined;
    };
  }, [paneId]);

  useEffect(() => {
    session.current?.setLook(theme, settings);
  }, [theme, settings]);

  useEffect(() => {
    if (focused) session.current?.focus();
  }, [focused]);

  // Padding lives on the container: FitAddon sizes the grid to its content box.
  return (
    <div
      ref={container}
      className="box-border h-full w-full overflow-hidden pt-2 pr-1 pb-1 pl-3"
      data-testid="terminal"
    />
  );
}
