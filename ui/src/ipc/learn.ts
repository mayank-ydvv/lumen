import {
  commands,
  type BuilderChoice,
  type BuilderChosen,
  type BuilderField,
  type BuilderForm,
  type CommandExample,
  type CommandExplanation,
  type ExplainedPart,
  type DangerRule,
  type Skill,
} from './bindings';

export type {
  BuilderChoice,
  BuilderChosen,
  BuilderField,
  BuilderForm,
  CommandExample,
  CommandExplanation,
  ExplainedPart,
  DangerRule,
  Skill,
};

/** What every part of a command does; `null` in SSH panes. */
export const commandExplain = (pane: number, command: string): Promise<CommandExplanation | null> =>
  commands.commandExplain(pane, command);

/** The dangers in a command about to run, worst first; none in SSH panes. */
export const dangerCheck = (pane: number, command: string): Promise<DangerRule[]> =>
  commands.dangerCheck(pane, command);

export const dangerRules = (): Promise<DangerRule[]> => commands.dangerRules();

/** The form for the program in `command`; `null` when Lumen has no data on it. */
export const builderForm = (pane: number, command: string): Promise<BuilderForm | null> =>
  commands.builderForm(pane, command);

/** The command for a filled-in form; `null` when a value can't be written safely. */
export const builderLine = (
  pane: number,
  words: string[],
  chosen: BuilderChosen[],
  args: string[],
): Promise<string | null> => commands.builderLine(pane, words, chosen, args);
