import { create } from 'zustand';
import { errorMessage } from '../ipc';
import {
  lessonNext,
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
  /** The list is shown, while a lesson may still be going on. */
  listing: boolean;
  error: string | null;
  toggle: () => void;
  close: () => void;
  /** Back to the list. A lesson that isn't finished can be gone on with. */
  leave: () => void;
  load: () => Promise<void>;
  /** Shows a lesson: the one going on, or a new start. */
  take: (id: string) => Promise<void>;
  /** Starts a lesson, in a new tab if it has commands. `again`: from its first step. */
  start: (id: string, again?: boolean) => Promise<void>;
  /** On from a step that is read, or answered with the option `choice`. */
  next: (choice?: number) => Promise<void>;
  /** Puts a command at the lesson's prompt; `false` if it can't go there. */
  type: (command: string) => boolean;
}

let listening = false;
let starting = false;

export const useLessons = create<LessonsStore>()((set, get) => ({
  open: false,
  list: null,
  current: null,
  listing: false,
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
    const { current } = get();
    const over = current !== null && current.step >= current.run.steps.length;
    set({ listing: true, error: null, ...(over ? { current: null } : {}) });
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
  take: async (id) => {
    const { current, start } = get();
    if (current?.run.lesson === id && current.step < current.run.steps.length) {
      set({ open: true, listing: false });
    } else {
      set({ open: true });
      await start(id);
    }
  },
  start: async (id, again = false) => {
    if (starting) return;
    starting = true;
    try {
      const old = get().current;
      const run = await lessonStart(id, again);
      set({ current: { run, step: run.step, miss: null }, listing: false, error: null });
      const tabs = useTabs.getState();
      if (run.terminal) tabs.add(`${PREFIX}${run.run}`);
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
  next: async (choice) => {
    const run = get().current?.run;
    if (!run) return;
    try {
      const progress = await lessonNext(run.run, choice ?? null);
      const current = advance(get().current, progress);
      set({ current, error: null });
      if (progress.miss === null && run.steps[progress.step]?.todo.type === 'command') {
        const pane = panesOf(run.run)[0];
        if (pane === undefined) return;
        useTabs.getState().focusPane(pane);
        openSessions.get(pane)?.focus();
      }
    } catch (err) {
      set({ error: errorMessage(err) });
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
