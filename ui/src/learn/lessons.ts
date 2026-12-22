import { create } from 'zustand';
import { errorMessage } from '../ipc';
import {
  lessonsList,
  lessonStart,
  onLessonProgress,
  type LessonList,
  type LessonProgress,
  type LessonRun,
} from '../ipc/lessons';
import { useTabs } from '../store/tabs';
import { openSessions } from '../terminal/registry';

const PREFIX = 'lesson:';

/** The run a lesson pane's profile names, else `undefined`. */
export const lessonRun = (profile: string | null | undefined): string | undefined =>
  profile?.startsWith(PREFIX) ? profile.slice(PREFIX.length) : undefined;

/** The lesson going on in the drawer. */
export interface Current {
  run: LessonRun;
  /** Steps done. */
  step: number;
  /** What the last command didn't do yet. */
  miss: string | null;
}

/** What a check changes; the same object when it isn't about this run. */
export function advance(current: Current | null, progress: LessonProgress): Current | null {
  if (current?.run.run !== progress.run) return current;
  return { ...current, step: progress.step, miss: progress.miss ?? null };
}

interface LessonsStore {
  open: boolean;
  list: LessonList | null;
  current: Current | null;
  error: string | null;
  toggle: () => void;
  close: () => void;
  /** Back to the list; the pane stays. */
  leave: () => void;
  load: () => Promise<void>;
  /** Starts a lesson, or starts it over, in a new tab. */
  start: (id: string) => Promise<void>;
  /** Puts a command at the lesson's prompt; `false` if it can't go there. */
  type: (command: string) => boolean;
}

let listening = false;
let starting = false;

export const useLessons = create<LessonsStore>()((set, get) => ({
  open: false,
  list: null,
  current: null,
  error: null,
  toggle: () => {
    const open = !get().open;
    set({ open });
    if (open) void get().load();
  },
  close: () => {
    set({ open: false });
  },
  leave: () => {
    set({ current: null, error: null });
    void get().load();
  },
  load: async () => {
    try {
      if (!listening) {
        listening = true;
        await onLessonProgress((progress) => {
          const { current } = get();
          const next = advance(current, progress);
          set({ current: next });
          if (next !== current && (progress.miss ?? null) === null) void get().load();
        });
      }
      set({ list: await lessonsList(), error: null });
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  },
  start: async (id) => {
    if (starting) return;
    starting = true;
    try {
      const old = get().current;
      const run = await lessonStart(id);
      set({ current: { run, step: 0, miss: null }, error: null });
      const tabs = useTabs.getState();
      tabs.add(`${PREFIX}${run.run}`);
      // After opening the new one: closing the last tab would close the window.
      if (old) {
        panesOf(old.run.run).forEach((id) => {
          tabs.closePane(id);
        });
      }
    } catch (err) {
      set({ error: errorMessage(err) });
    } finally {
      starting = false;
    }
  },
  type: (command) => {
    const run = get().current?.run.run;
    const pane = run === undefined ? undefined : panesOf(run)[0];
    if (pane === undefined) return false;
    useTabs.getState().focusPane(pane);
    return openSessions.get(pane)?.insertCommand(command) === true;
  },
}));

const panesOf = (run: string): string[] =>
  Object.entries(useTabs.getState().panes)
    .filter(([, info]) => lessonRun(info.profile) === run)
    .map(([id]) => id);
