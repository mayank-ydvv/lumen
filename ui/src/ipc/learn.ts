import { commands, type DangerRule } from './bindings';

export type { DangerRule };

/** The dangers in a command about to run, worst first; none in SSH panes. */
export const dangerCheck = (pane: number, command: string): Promise<DangerRule[]> =>
  commands.dangerCheck(pane, command);

export const dangerRules = (): Promise<DangerRule[]> => commands.dangerRules();
