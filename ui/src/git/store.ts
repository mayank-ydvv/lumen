import { create } from 'zustand';
import { errorMessage, hasErrorCode } from '../ipc';
import { gitAct, gitOverview, type GitAction, type GitOverview } from '../ipc/git';
import { focusedSession } from '../terminal/focused';

export type GitPlace =
  | { at: 'looking' }
  | { at: 'ready'; pane: number; overview: GitOverview }
  /** `none`: the folder is in no Git project. */
  | { at: 'problem'; message: string; none: boolean };

export type GitPage =
  | { page: 'files' }
  | { page: 'branches' }
  | { page: 'diff'; path: string; staged: boolean }
  | { page: 'conflict'; path: string };

interface GitStore {
  place: GitPlace;
  view: GitPage;
  /** Git is changing something. */
  busy: boolean;
  error: string | null;
  /** What Git said about the last commit. */
  said: string | null;
  message: string;
  amend: boolean;
  look: () => Promise<void>;
  show: (view: GitPage) => void;
  setMessage: (message: string) => void;
  setAmend: (amend: boolean) => void;
  setError: (error: string | null) => void;
  /** Whether it worked. */
  act: (action: GitAction) => Promise<boolean>;
}

let looks = 0;

/** The page still makes sense for this state of the project. */
export function stillThere(view: GitPage, overview: GitOverview): boolean {
  if (view.page === 'conflict') return overview.conflicts.some((c) => c.path === view.path);
  if (view.page !== 'diff') return true;
  const files = view.staged ? overview.staged : overview.unstaged;
  return files.some((f) => f.path === view.path);
}

export const useGit = create<GitStore>()((set, get) => ({
  place: { at: 'looking' },
  view: { page: 'files' },
  busy: false,
  error: null,
  said: null,
  message: '',
  amend: false,
  look: async () => {
    const turn = ++looks;
    const session = focusedSession();
    const pane = session?.ptyPane;
    if (pane === undefined || session?.isRemote === true) {
      const message =
        pane === undefined
          ? 'Open a terminal in your project first.'
          : 'The Git panel doesn’t work in SSH tabs. Focus a local tab.';
      set({ place: { at: 'problem', message, none: false } });
      return;
    }
    let place: GitPlace;
    try {
      place = { at: 'ready', pane, overview: await gitOverview(pane) };
    } catch (err) {
      place = {
        at: 'problem',
        message: errorMessage(err),
        none: hasErrorCode(err, 'git_none'),
      };
    }
    if (turn !== looks) return;
    const before = get().place;
    const root = (p: GitPlace): string | null => (p.at === 'ready' ? p.overview.root : null);
    const moved = before.at !== 'looking' && root(before) !== root(place);
    const { view } = get();
    const gone = place.at !== 'ready' || !stillThere(view, place.overview);
    set({
      place,
      // Another project: nothing of the last one may be left, least of all its message.
      ...(moved ? { message: '', amend: false, said: null, error: null } : {}),
      ...(moved || gone ? { view: { page: 'files' } } : {}),
    });
    // What Git said about the last commit is old news once a merge or a rebase has begun.
    if (place.at === 'ready' && place.overview.operation !== null) set({ said: null });
    if (place.at === 'ready' && place.overview.message !== null && get().message === '') {
      set({ message: place.overview.message });
    }
  },
  show: (view) => {
    set({ view, error: null });
  },
  setMessage: (message) => {
    set({ message });
  },
  setAmend: (amend) => {
    const { place, message } = get();
    const last = place.at === 'ready' ? (place.overview.last?.message ?? '') : '';
    if (amend && message === '') set({ amend, message: last });
    else if (!amend && message === last) set({ amend, message: '' });
    else set({ amend });
  },
  setError: (error) => {
    set({ error });
  },
  act: async (action) => {
    const { place, busy } = get();
    if (place.at !== 'ready' || busy) return false;
    set({ busy: true, error: null, said: null });
    let done = false;
    try {
      const said = await gitAct(place.pane, place.overview.root, action);
      done = true;
      if (action.type === 'commit') set({ message: '', amend: false, said });
    } catch (err) {
      set({ error: errorMessage(err) });
    } finally {
      set({ busy: false });
    }
    const { error } = get();
    await get().look();
    if (error !== null) set({ error });
    return done;
  },
}));
