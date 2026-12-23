import { create } from 'zustand';

/** Changed files in each pane's project, for the number in the title bar. */
export const useGitChanges = create<{ files: Record<string, number> }>()(() => ({ files: {} }));
