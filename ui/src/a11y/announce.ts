import { create } from 'zustand';
import { useSettings } from '../store/settings';

/** `turn` makes the same sentence twice in a row be read twice. */
export const useAnnounced = create<{ text: string; turn: number }>()(() => ({ text: '', turn: 0 }));

/** Has a screen reader say `text` when it is next idle. Does nothing unless screen-reader
 * support is on. */
export function announce(text: string): void {
  if (!useSettings.getState().settings.screenReader) return;
  useAnnounced.setState((s) => ({ text, turn: s.turn + 1 }));
}

/** What a finished command says. */
export function endedText(exit: number | null): string {
  if (exit === null) return 'Command ended';
  return exit === 0 ? 'Command finished' : `Command failed, exit code ${String(exit)}`;
}
