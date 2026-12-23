/** The Git panel. The UI names a pane, the project it shows and one of a fixed set of actions. */
import {
  commands,
  type Branch,
  type ChangedFile_Serialize as ChangedFile,
  type Conflict,
  type ConflictChunk,
  type ConflictView_Serialize as ConflictView,
  type FileState,
  type GitAction,
  type GitDiff_Serialize as GitDiff,
  type GitOverview_Serialize as GitOverview,
  type PartChoice,
  type Side,
} from './bindings';

export type {
  Branch,
  ChangedFile,
  Conflict,
  ConflictChunk,
  ConflictView,
  FileState,
  GitAction,
  GitDiff,
  GitOverview,
  PartChoice,
  Side,
};

export const gitOverview = (pane: number): Promise<GitOverview> => commands.gitOverview(pane);
export const gitDiff = (
  pane: number,
  root: string,
  path: string,
  staged: boolean,
): Promise<GitDiff> => commands.gitDiff(pane, root, path, staged);
export const gitConflict = (pane: number, root: string, path: string): Promise<ConflictView> =>
  commands.gitConflict(pane, root, path);
export const gitBranches = (pane: number, root: string): Promise<Branch[]> =>
  commands.gitBranches(pane, root);
/** Changes something with the person's own `git`; gives what it said. */
export const gitAct = (pane: number, root: string, action: GitAction): Promise<string> =>
  commands.gitAct(pane, root, action);
