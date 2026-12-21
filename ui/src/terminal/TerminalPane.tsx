import { useEffect, useRef } from 'react';
import '@xterm/xterm/css/xterm.css';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { TerminalSession } from './session';

/** The terminal of one tab, filling its parent. Kept mounted while the tab is hidden. */
export function TerminalPane({ tabId, active }: { tabId: string; active: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const session = useRef<TerminalSession | undefined>(undefined);
  const theme = useSettings((s) => s.theme);
  const themeAtMount = useRef(theme);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let cancelled = false;
    const { updateTab, closeTab } = useTabs.getState();
    void TerminalSession.open(el, themeAtMount.current, {
      onTitle: (title) => {
        updateTab(tabId, { title });
      },
      onStart: (shell) => {
        updateTab(tabId, { shell });
      },
      // A clean exit closes the tab; otherwise keep it open so the message stays readable.
      onExit: (code) => {
        if (code === 0) closeTab(tabId);
        else updateTab(tabId, { exitCode: code });
      },
    }).then((s) => {
      if (cancelled) {
        s.dispose();
        return;
      }
      session.current = s;
      s.setTheme(useSettings.getState().theme);
      if (useTabs.getState().activeId === tabId) s.focus();
    });
    return () => {
      cancelled = true;
      session.current?.dispose();
      session.current = undefined;
    };
  }, [tabId]);

  useEffect(() => {
    session.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (active) session.current?.focus();
  }, [active]);

  // Padding lives on the container: FitAddon sizes the grid to its content box.
  return (
    <div
      ref={container}
      className="box-border h-full w-full overflow-hidden pt-2 pr-1 pb-1 pl-3"
      data-testid="terminal"
    />
  );
}
