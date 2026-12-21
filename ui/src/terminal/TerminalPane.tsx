import { useEffect, useRef } from 'react';
import '@xterm/xterm/css/xterm.css';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { TerminalSession } from './session';

function isFocused(paneId: string): boolean {
  const { tabs, activeId } = useTabs.getState();
  return tabs.find((t) => t.id === activeId)?.focusedPaneId === paneId;
}

/** One pane's terminal, filling its parent. Stays mounted while its tab is hidden. */
export function TerminalPane({ paneId, focused }: { paneId: string; focused: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const session = useRef<TerminalSession | undefined>(undefined);
  const theme = useSettings((s) => s.theme);
  const settings = useSettings((s) => s.settings);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let cancelled = false;
    const { updatePane, closePane } = useTabs.getState();
    const look = useSettings.getState();
    void TerminalSession.open(el, look.theme, look.settings, {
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
    }).then((s) => {
      if (cancelled) {
        s.dispose();
        return;
      }
      session.current = s;
      const latest = useSettings.getState(); // settings may have changed while it opened
      s.setLook(latest.theme, latest.settings);
      if (isFocused(paneId)) s.focus();
    });
    return () => {
      cancelled = true;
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
