import { useCallback, useRef, useState } from 'react';
import { errorMessage } from '../ipc';
import { focusedSession } from '../terminal/focused';
import { useFocusedPane } from './pane';

export type Seen<T> =
  { at: 'looking' } | { at: 'ready'; pane: number; value: T } | { at: 'problem'; message: string };

/** What `load` finds for the focused pane, looked up again when that may have changed, and a
 * function to look again. `load` must stay the same function. */
export function useLook<T>(load: (pane: number) => Promise<T>): [Seen<T>, () => Promise<void>] {
  const [seen, setSeen] = useState<Seen<T>>({ at: 'looking' });
  const turns = useRef(0);
  const look = useCallback(async () => {
    const turn = ++turns.current;
    const session = focusedSession();
    const pane = session?.ptyPane;
    let next: Seen<T>;
    if (pane === undefined) {
      next = { at: 'problem', message: 'Open a terminal first.' };
    } else if (session?.isRemote === true) {
      next = { at: 'problem', message: 'This doesn’t work in SSH tabs. Focus a local tab.' };
    } else {
      try {
        next = { at: 'ready', pane, value: await load(pane) };
      } catch (err) {
        next = { at: 'problem', message: errorMessage(err) };
      }
    }
    // A later look is on its way, and knows better.
    if (turn === turns.current) setSeen(next);
  }, [load]);
  useFocusedPane(
    useCallback(() => {
      void look();
    }, [look]),
  );
  return [seen, look];
}
