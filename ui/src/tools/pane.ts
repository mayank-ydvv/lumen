import { useEffect } from 'react';
import { useTabs } from '../store/tabs';
import { focusedSession } from '../terminal/focused';
import { openSessions } from '../terminal/registry';

/** A prompt prints several marks at once: look once after them. */
const SETTLE_MS = 60;

/** Calls `look` now, when another pane gets the focus, at each new prompt or folder in it, and
 * when the window comes back to front. `look` must stay the same function. */
export function useFocusedPane(look: () => void): void {
  const focused = useTabs((s) => s.tabs.find((t) => t.id === s.activeId)?.focusedPaneId);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop: (() => void) | undefined;
    const soon = (): void => {
      clearTimeout(timer);
      timer = setTimeout(look, SETTLE_MS);
    };
    const attach = (): void => {
      const view = focused === undefined ? undefined : openSessions.get(focused)?.blocks;
      if (!view) {
        // The terminal is still opening.
        if (focused !== undefined) timer = setTimeout(attach, 200);
        return;
      }
      let last = '';
      const changed = (): void => {
        const { cwd, prompts } = view.status();
        const now = `${String(prompts)} ${cwd ?? ''}`;
        if (now !== last) soon();
        last = now;
      };
      stop = view.subscribe(changed);
      changed();
    };
    attach();
    window.addEventListener('focus', soon);
    return () => {
      clearTimeout(timer);
      stop?.();
      window.removeEventListener('focus', soon);
    };
  }, [focused, look]);
}

/** Runs a command in the focused pane as if it had been typed, danger shield included. Says
 * why it can't, or `null`. */
export function runInPane(command: string): string | null {
  const session = focusedSession();
  const port = session?.runner;
  const busy = 'The terminal is busy, or something is typed at its prompt.';
  if (port?.idle() !== true || !port.run(command, () => undefined)) return busy;
  session?.focus();
  return null;
}

/** Puts a command at the prompt of the focused pane, without running it. */
export function typeInPane(command: string): string | null {
  const session = focusedSession();
  if (session?.runner?.idle() !== true) {
    return 'The terminal is busy, or something is typed at its prompt.';
  }
  session.paste(command);
  session.focus();
  return null;
}
