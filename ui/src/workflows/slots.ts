import type { WorkflowDoc } from '../ipc/workflows';

const SLOT = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/** Names written as `{{name}}` in the steps that aren't blanks yet, in order. O(text). */
export function undeclared(workflow: WorkflowDoc): string[] {
  const known = new Set(workflow.params.map((p) => p.name));
  const found = new Set<string>();
  for (const { command } of workflow.steps) {
    for (const [, name] of command.matchAll(SLOT)) {
      if (name !== undefined && !known.has(name)) found.add(name);
    }
  }
  return [...found];
}
