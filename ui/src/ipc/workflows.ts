import {
  commands,
  type CommandPart,
  type SavedWorkflow,
  type WorkflowDoc,
  type WorkflowParam,
  type WorkflowStep,
} from './bindings';

export type { CommandPart, SavedWorkflow, WorkflowDoc, WorkflowParam, WorkflowStep };

export const listWorkflows = (): Promise<SavedWorkflow[]> => commands.workflowsGet();
/** Saves over `id`, or as a new one; returns the id. */
export const saveWorkflow = (id: number | null, workflow: WorkflowDoc): Promise<number> =>
  commands.workflowSave(id, workflow);
export const deleteWorkflow = (id: number): Promise<null> => commands.workflowDelete(id);
/** Reads YAML; neither saves nor runs it. */
export const importWorkflow = (yaml: string): Promise<WorkflowDoc> => commands.workflowImport(yaml);
export const exportWorkflow = (workflow: WorkflowDoc): Promise<string> =>
  commands.workflowExport(workflow);
/** Each step's final command in parts, the values quoted for the pane's shell. */
export const fillWorkflow = (
  pane: number | null,
  workflow: WorkflowDoc,
  values: Record<string, string>,
): Promise<CommandPart[][]> => commands.workflowFill(pane, workflow, values);
