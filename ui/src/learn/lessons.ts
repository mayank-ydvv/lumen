import { create } from 'zustand';
import { errorMessage } from '../ipc';
import {
  lessonLook,
  lessonNext,
  lessonOpen,
  lessonsList,
  lessonStart,
  onLessonProgress,
  type LessonList,
  type LessonProgress,
  type LessonRun,
} from '../ipc/lessons';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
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

/** Whether what to do now is shown in the Agent panel instead of in Lessons. */
export const inPanel = (current: Current | null): boolean =>
  current !== null &&
  (current.run.panel || (current.run.terminal && current.run.steps[current.step]?.panel === true));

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
  /** Has the core look whether the step is done. `aloud`: also say what is missing. */
  look: (aloud: boolean) => Promise<void>;
  /** Opens the page the step is about in the browser, and goes on. */
  openPage: () => Promise<void>;
  /** The practice session of a run is over. */
  ended: (run: string) => void;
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
    if (inPanel(current)) {
      useUi.getState().setAgentOpen(false);
      set({ open: true });
    }
    const over = current !== null && current.step >= current.run.steps.length;
    set({ listing: true, error: null, ...(over ? { current: null } : {}) });
    if (over && current.run.panel) void endPractice();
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
      if (current.run.panel) await showPractice(current.run.run);
      else if (inPanel(current)) useUi.getState().setAgentOpen(true);
      set({ open: !inPanel(current), listing: false });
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
      if (run.panel) {
        const { useAgent } = await import('../claude/store');
        await useAgent.getState().practise(run.run, run.title);
        useUi.getState().setAgentOpen(true);
        set({ open: false });
      } else if (old?.run.panel === true) {
        await endPractice();
      }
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
      const todo = run.steps[progress.step]?.todo;
      if (
        progress.miss === null &&
        (todo?.type === 'command' || (todo?.type === 'look' && todo.line != null))
      ) {
        const pane = focusPane(run.run);
        if (pane !== undefined) openSessions.get(pane)?.focus();
      }
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  },
  look: async (aloud) => {
    const before = get().current;
    if (!before) return;
    try {
      const progress = await lessonLook(before.run.run);
      if (progress.step === before.step && !aloud) return;
      set({ current: advance(get().current, progress), error: null });
      if (progress.step !== before.step) void get().load();
    } catch (err) {
      if (aloud) set({ error: errorMessage(err) });
    }
  },
  openPage: async () => {
    const run = get().current?.run.run;
    if (run === undefined) return;
    try {
      set({ current: advance(get().current, await lessonOpen(run)), error: null });
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  },
  ended: (run) => {
    if (get().current?.run.run === run) set({ current: null });
  },
  type: (command) => {
    const run = get().current?.run.run;
    const pane = run === undefined ? undefined : focusPane(run);
    if (pane === undefined) return false;
    return openSessions.get(pane)?.insertCommand(command) === true;
  },
}));

/** A lesson for real goes from the terminal to the Agent panel and back. */
useLessons.subscribe(({ current }, { current: before }) => {
  if (current === before || !current?.run.terminal) return;
  const now = inPanel(current);
  if (now === (before?.run === current.run && inPanel(before))) return;
  if (now) void showReal(current.run.run);
  else {
    if (before?.run === current.run) useUi.getState().setAgentOpen(false);
    useLessons.setState({ open: true });
  }
});

async function showReal(run: string): Promise<void> {
  // The panel works in the folder of the focused pane.
  focusPane(run);
  const { useAgent } = await import('../claude/store');
  useAgent.getState().show(null);
  useUi.getState().setAgentOpen(true);
  useLessons.setState({ open: false });
}

function focusPane(run: string): string | undefined {
  const pane = panesOf(run)[0];
  if (pane !== undefined) useTabs.getState().focusPane(pane);
  return pane;
}

/** Loaded only for lessons that need it, like the panel itself. */
async function endPractice(): Promise<void> {
  const { useAgent } = await import('../claude/store');
  const { sessions, close } = useAgent.getState();
  for (const { id, practice } of sessions) if (practice !== null) await close(id);
}

async function showPractice(run: string): Promise<void> {
  const { useAgent } = await import('../claude/store');
  const { sessions, show } = useAgent.getState();
  show(sessions.find((s) => s.practice === run)?.id ?? null);
  useUi.getState().setAgentOpen(true);
}

const panesOf = (run: string): string[] =>
  Object.entries(useTabs.getState().panes)
    .filter(([, info]) => lessonRun(info.profile) === run)
    .map(([id]) => id);
