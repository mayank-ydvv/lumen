import { commands, type ErrorHelp } from './bindings';

export type { ErrorHelp };

/** Most of the output's end that is looked at (the core refuses much more). */
export const MAX_OUTPUT = 8 * 1024;

/** Why a command failed, in plain words; `null` when Lumen has nothing useful to say. */
export const errorHelp = (
  pane: number,
  failed: { command: string | null; exit: number; output: string },
): Promise<ErrorHelp | null> =>
  commands.errorHelp(pane, { ...failed, output: failed.output.slice(-MAX_OUTPUT) });
