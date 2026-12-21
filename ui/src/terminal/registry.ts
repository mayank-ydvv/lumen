import type { TerminalSession } from './session';

/** Open terminals by pane id, so the session saver can read their scrollback. */
export const openSessions = new Map<string, TerminalSession>();

/** Scrollback and folder to bring back into a pane when it next opens (session restore). */
export interface PaneRestore {
  scrollback: string;
  cwd: string | null;
}

export const pendingRestores = new Map<string, PaneRestore>();
