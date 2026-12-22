import { useTabs } from '../store/tabs';
import { openSessions } from './registry';
import type { TerminalSession } from './session';

/** The terminal in the active tab's focused pane, if it is open. */
export function focusedSession(): TerminalSession | undefined {
  const { tabs, activeId } = useTabs.getState();
  const paneId = tabs.find((t) => t.id === activeId)?.focusedPaneId;
  return paneId === undefined ? undefined : openSessions.get(paneId);
}
