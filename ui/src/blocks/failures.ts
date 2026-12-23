import { useEffect, useReducer, useSyncExternalStore } from 'react';
import { errorHelp, type ErrorHelp } from '../ipc/errorHelp';
import type { BlockView } from './blockView';

/** Failed commands of a pane whose help is kept. */
const KEPT = 50;

/** Per pane, so that help survives moving between the margin and the card. */
const kept = new WeakMap<BlockView, Map<number, ErrorHelp>>();

/** Why commands of this pane failed, by block, and a way to put one away. Asks the core once
 * for each failure, when it happens. */
export function useFailures(
  view: BlockView,
  pane: number,
): [failures: ReadonlyMap<number, ErrorHelp>, dismiss: (block: number) => void] {
  const { block: newest, exit } = useSyncExternalStore(view.subscribe, view.status);
  const [, changed] = useReducer((n: number) => n + 1, 0);
  let failures = kept.get(view);
  if (!failures) kept.set(view, (failures = new Map<number, ErrorHelp>()));
  const known = failures;

  useEffect(() => {
    const block = view.model.blocks.at(-1);
    if (exit === null || exit === 0 || block?.id !== newest) return;
    let stale = false;
    errorHelp(pane, {
      command: block.truncated ? null : block.command,
      exit,
      output: view.outputText(block),
    })
      .then((help) => {
        if (help === null) return;
        known.set(block.id, help);
        const oldest = known.keys().next();
        if (known.size > KEPT && oldest.done !== true) known.delete(oldest.value);
        if (!stale) changed();
      })
      .catch(() => undefined); // the pane just closed
    return () => {
      stale = true;
    };
  }, [view, pane, newest, exit, known]);

  return [
    known,
    (block) => {
      known.delete(block);
      changed();
    },
  ];
}
