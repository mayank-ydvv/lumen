import {
  commands,
  type CommandExample,
  type CommandExplanation,
  type ExplainedPart,
  type DangerRule,
  type Skill,
} from './bindings';

export type { CommandExample, CommandExplanation, ExplainedPart, DangerRule, Skill };

/** What every part of a command does; `null` in SSH panes. */
export const commandExplain = (pane: number, command: string): Promise<CommandExplanation | null> =>
  commands.commandExplain(pane, command);

/** The dangers in a command about to run, worst first; none in SSH panes. */
export const dangerCheck = (pane: number, command: string): Promise<DangerRule[]> =>
  commands.dangerCheck(pane, command);

export const dangerRules = (): Promise<DangerRule[]> => commands.dangerRules();
