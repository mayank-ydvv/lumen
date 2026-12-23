import { useSyncExternalStore } from 'react';
import type { BlockView } from '../blocks/blockView';

/** Below the row under the input line. */
const GAP = 26;

/** Where the pane's start page goes; `null` once something ran in it, and while the shell has
 * the line: what it prints below, such as suggestions, must stay visible. */
export function useStart(view: BlockView): { top: number } | null {
  const { block, running } = useSyncExternalStore(view.subscribe, view.status);
  const { prompt } = useSyncExternalStore(view.subscribe, view.snapshot);
  return block === null && !running && prompt?.boxed ? { top: prompt.bottom + GAP } : null;
}
