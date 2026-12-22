import { create } from 'zustand';
import { errorMessage } from '../ipc';
import { listWorkflows, type SavedWorkflow, type WorkflowDoc } from '../ipc/workflows';
import type { WorkflowRun } from '../workflows/run';

/** What the workflows window shows. `id` is null for one that isn't saved. */
export type WorkflowView =
  | { kind: 'list' }
  | { kind: 'import' }
  | { kind: 'edit'; id: number | null; workflow: WorkflowDoc }
  | { kind: 'run'; id: number | null; workflow: WorkflowDoc };

interface WorkflowsStore {
  saved: SavedWorkflow[];
  /** They were loaded at least once. */
  loaded: boolean;
  view: WorkflowView | null;
  /** Workflows running or just finished, by pane. */
  runs: Record<string, WorkflowRun>;
  load: () => Promise<void>;
  /** Opens the window at a view; `null` closes it. */
  show: (view: WorkflowView | null) => void;
  setRun: (paneId: string, run: WorkflowRun) => void;
  closeRun: (paneId: string) => void;
}

export const useWorkflows = create<WorkflowsStore>()((set, get) => ({
  saved: [],
  loaded: false,
  view: null,
  runs: {},
  load: async () => {
    try {
      set({ saved: await listWorkflows(), loaded: true });
    } catch (err) {
      console.warn(`lumen: workflows not loaded: ${errorMessage(err)}`);
    }
  },
  show: (view) => {
    set({ view });
  },
  setRun: (paneId, run) => {
    set((s) => ({ runs: { ...s.runs, [paneId]: run } }));
  },
  closeRun: (paneId) => {
    get().runs[paneId]?.stop();
    set((s) => ({
      runs: Object.fromEntries(Object.entries(s.runs).filter(([id]) => id !== paneId)),
    }));
  },
}));

/** The editor with one step filled in. */
export function newWorkflow(command = ''): WorkflowView {
  return {
    kind: 'edit',
    id: null,
    workflow: { name: '', description: '', params: [], steps: [{ command, description: '' }] },
  };
}
