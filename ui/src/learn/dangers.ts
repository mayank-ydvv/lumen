import { create } from 'zustand';
import { dangerCheck, type DangerRule } from '../ipc/learn';
import { useSettings } from '../store/settings';

/** A dangerous command waiting for the person's choice. */
export interface PendingDanger {
  command: string;
  dangers: DangerRule[];
  /** How many panes it goes to. */
  panes: number;
  answer(run: boolean): void;
}

/** Oldest first: a workflow in another pane can ask while a question is open. */
export const useDangers = create<{ pending: PendingDanger[] }>()(() => ({ pending: [] }));

export const shieldOn = (): boolean => useSettings.getState().settings.shield;

/** The dangers in a command, without the rules that are switched off. */
export async function checkCommand(pane: number, command: string): Promise<DangerRule[]> {
  const found = await dangerCheck(pane, command);
  const { shieldOff } = useSettings.getState().settings;
  return found.filter((d) => !shieldOff.includes(d.id));
}

/** Asks whether to run it. Closing the dialog in any way means no. */
export function askDanger(command: string, dangers: DangerRule[], panes: number): Promise<boolean> {
  return new Promise((resolve) => {
    const item: PendingDanger = {
      command,
      dangers,
      panes,
      answer: (run) => {
        useDangers.setState((s) => ({ pending: s.pending.filter((p) => p !== item) }));
        resolve(run);
      },
    };
    useDangers.setState((s) => ({ pending: [...s.pending, item] }));
  });
}
