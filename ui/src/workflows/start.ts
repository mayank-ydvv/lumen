import { useTabs } from '../store/tabs';
import { useWorkflows } from '../store/workflows';
import { openSessions } from '../terminal/registry';
import { WorkflowRun } from './run';

/** The pane a workflow would run in, and why it can't now. */
export function target(): { paneId: string; pty: number | null; problem: string | null } | null {
  const { tabs, activeId } = useTabs.getState();
  const paneId = tabs.find((t) => t.id === activeId)?.focusedPaneId;
  const session = paneId === undefined ? undefined : openSessions.get(paneId);
  if (paneId === undefined || !session) return null;
  const port = session.runner;
  const state = useWorkflows.getState().runs[paneId]?.snapshot().state;
  const problem = session.isRemote
    ? 'Workflows can’t follow commands in an SSH pane. Focus a local pane.'
    : !port
      ? 'Workflows need Lumen’s shell hooks, which aren’t working in this pane.'
      : state === 'running' || state === 'paused'
        ? 'A workflow is already running in this pane.'
        : !port.idle()
          ? 'The pane is busy or has text at its prompt.'
          : null;
  return { paneId, pty: session.ptyPane ?? null, problem };
}

/** Runs the final commands in the focused pane. Returns why not, or `null` once started. */
export function startRun(name: string, commands: readonly string[]): string | null {
  const to = target();
  if (!to) return 'Open a tab first.';
  const session = openSessions.get(to.paneId);
  const port = session?.runner;
  if (to.problem !== null || !session || !port) return to.problem ?? 'Open a tab first.';
  const run = new WorkflowRun(name, commands, port);
  session.watcher = run;
  useWorkflows.getState().setRun(to.paneId, run);
  run.start();
  return null;
}
