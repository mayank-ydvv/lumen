import { create } from 'zustand';
import { errorMessage, hasErrorCode } from '../ipc';
import {
  agentAnswer,
  agentCheck,
  agentPastRead,
  agentPractice,
  agentClose,
  agentSend,
  agentSetMode,
  agentSetModel,
  agentStart,
  agentStop,
  onAgentUpdate,
  type AgentCheck,
  type AgentResume,
  type AgentTrust,
  type AgentUpdate,
  type Answer,
  type Mode,
} from '../ipc/agent';
import { useLessons } from '../learn/lessons';
import { flushSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import { openSessions } from '../terminal/registry';
import { focusedSession } from '../terminal/focused';
import {
  answered,
  apply,
  newSession,
  pastItems,
  sent,
  type AgentSession,
  type Item,
} from './session';

/** What the core said about the focused pane's folder. */
export type Place =
  | { at: 'looking' }
  | { at: 'ready'; pane: number; check: AgentCheck }
  | { at: 'problem'; message: string };

export interface EarlierTalk {
  conversation: string;
  title: string;
  items: Item[];
}

interface AgentStore {
  sessions: AgentSession[];
  /** The session on screen; `null` for the start page. */
  current: number | null;
  /** The earlier conversation on screen, while there is no session. */
  past: EarlierTalk | null;
  /** `files`: Claude Code's own files, also without a session. */
  view: 'chat' | 'undo' | 'files';
  /** The undo point to show first. */
  point: number | null;
  /** The panel covers the terminals. */
  wide: boolean;
  place: Place;
  starting: boolean;
  error: string | null;
  /** Looks at the focused pane's folder again. */
  look: () => Promise<void>;
  start: (trust: AgentTrust, resume?: AgentResume) => Promise<void>;
  /** Starts the practice session of a lesson's run, in place of the last one. */
  practise: (run: string, title: string) => Promise<void>;
  /** Puts a text into the message box. */
  draft: (text: string) => void;
  /** The text `draft` was called with; the box takes it. */
  drafted: string | null;
  /** Opens an earlier conversation to read, or the session that goes on with it. */
  readPast: (conversation: string, title: string) => Promise<void>;
  show: (id: number | null) => void;
  setWide: (wide: boolean) => void;
  showUndo: (point: number | null) => void;
  showFiles: () => void;
  showChat: () => void;
  /** `false` if it wasn't sent. */
  send: (id: number, text: string) => Promise<boolean>;
  answer: (id: number, ask: string, answer: Answer) => Promise<void>;
  stop: (id: number) => Promise<void>;
  setMode: (id: number, mode: Mode) => Promise<void>;
  setModel: (id: number, model: string) => Promise<void>;
  close: (id: number) => Promise<void>;
}

let listening: Promise<unknown> | undefined;
/** Events of a session whose id the core hasn't told yet. */
let early: AgentUpdate[] | null = null;
let looks = 0;

export const useAgent = create<AgentStore>()((set, get) => {
  const change = (id: number, to: (s: AgentSession) => AgentSession): void => {
    const sessions = get().sessions.map((s) => (s.id === id ? to(s) : s));
    set({ sessions });
    useUi.getState().setAgentWaiting(sessions.some((s) => s.asks.length > 0));
  };
  const receive = (update: AgentUpdate): void => {
    if (get().sessions.some((s) => s.id === update.session)) {
      change(update.session, (s) => apply(s, update.event));
    } else {
      early?.push(update);
    }
  };
  /** Runs a request and shows what went wrong. */
  const attempt = async (job: () => Promise<unknown>): Promise<boolean> => {
    try {
      await job();
      set({ error: null });
      return true;
    } catch (err) {
      set({ error: errorMessage(err) });
      return false;
    }
  };
  return {
    sessions: [],
    current: null,
    past: null,
    view: 'chat',
    point: null,
    wide: false,
    place: { at: 'looking' },
    starting: false,
    error: null,
    drafted: null,
    look: async () => {
      const turn = ++looks;
      const finish = (place: Place): void => {
        if (turn === looks) set({ place });
      };
      const session = focusedSession();
      const pane = session?.ptyPane;
      if (pane === undefined || session?.isRemote === true) {
        const message =
          pane === undefined
            ? 'Open a terminal in your project first.'
            : 'The Agent panel doesn’t work in SSH tabs. Focus a local tab.';
        finish({ at: 'problem', message });
        return;
      }
      try {
        finish({ at: 'ready', pane, check: await agentCheck(pane) });
      } catch (err) {
        finish({ at: 'problem', message: errorMessage(err) });
      }
    },
    start: async (trust, resume) => {
      const { place, starting, past } = get();
      if (starting || place.at !== 'ready') return;
      const { pane } = place;
      const { folder } = place.check;
      set({ starting: true, error: null });
      try {
        await flushSettings(); // the core goes by the saved ones
        await (listening ??= onAgentUpdate(receive));
        early = [];
        const mode: Mode = 'ask';
        const id = await agentStart({ pane, folder, trust, mode, resume: resume ?? null });
        const trusted = trust.type !== 'without';
        const mine = early.filter((u) => u.session === id);
        const fresh = newSession({
          id,
          pane,
          folder,
          trusted,
          mode,
          ...(past && past.conversation === resume?.conversation ? { past } : {}),
        });
        const session = mine.reduce((s, u) => apply(s, u.event), fresh);
        set({ sessions: [...get().sessions, session], current: id, past: null, view: 'chat' });
      } catch (err) {
        set({ error: errorMessage(err) });
        // Something about the project changed since it was shown.
        if (hasErrorCode(err, 'agent_trust') || hasErrorCode(err, 'agent_moved')) void get().look();
      } finally {
        early = null;
        set({ starting: false });
      }
    },
    practise: async (run, title) => {
      for (const old of get().sessions.filter((s) => s.practice !== null)) {
        await get().close(old.id);
      }
      try {
        await (listening ??= onAgentUpdate(receive));
        early = [];
        const id = await agentPractice(run);
        const mine = early.filter((u) => u.session === id);
        // Its own id also stands for a pane: commands are explained as in a Unix shell.
        const start = { id, pane: id, folder: '', trusted: true, mode: 'ask' as const };
        const fresh = newSession({ ...start, practice: { run, title } });
        const session = mine.reduce((s, u) => apply(s, u.event), fresh);
        const sessions = [...get().sessions, session];
        set({ sessions, current: id, past: null, view: 'chat', error: null });
      } finally {
        early = null;
      }
    },
    draft: (drafted) => {
      set({ drafted, view: 'chat' });
    },
    readPast: async (conversation, title) => {
      const { place, sessions } = get();
      const open = sessions.find((s) => s.conversation === conversation && !s.ended);
      if (open) {
        get().show(open.id);
        return;
      }
      if (place.at !== 'ready') return;
      await attempt(async () => {
        const items = pastItems(await agentPastRead(place.pane, conversation));
        set({ past: { conversation, title, items } });
      });
    },
    show: (current) => {
      set({ current, past: null, view: 'chat', error: null });
    },
    setWide: (wide) => {
      set({ wide });
    },
    showUndo: (point) => {
      set({ view: 'undo', point });
    },
    showFiles: () => {
      set({ view: 'files' });
    },
    showChat: () => {
      set({ view: 'chat' });
    },
    send: async (id, text) => {
      const ok = await attempt(() => agentSend(id, text));
      if (ok) change(id, (s) => sent(s, text));
      return ok;
    },
    answer: async (id, ask, answer) => {
      const plan = get()
        .sessions.find((s) => s.id === id)
        ?.asks.some((a) => a.id === ask && a.body.type === 'plan');
      const ok = await attempt(() => agentAnswer(id, ask, answer));
      if (!ok) return;
      change(id, (s) => answered(s, ask, answer));
      // Claude Code leaves plan mode by itself once a plan is accepted.
      if (plan === true && answer.type === 'allow') await get().setMode(id, 'ask');
    },
    stop: async (id) => {
      await attempt(() => agentStop(id));
    },
    setMode: async (id, mode) => {
      if (await attempt(() => agentSetMode(id, mode))) change(id, (s) => ({ ...s, mode }));
    },
    setModel: async (id, model) => {
      if (await attempt(() => agentSetModel(id, model))) change(id, (s) => ({ ...s, model }));
    },
    close: async (id) => {
      const practice = get().sessions.find((s) => s.id === id)?.practice ?? null;
      await attempt(() => agentClose(id));
      const sessions = get().sessions.filter((s) => s.id !== id);
      set({ sessions, current: sessions.at(-1)?.id ?? null, view: 'chat' });
      if (practice !== null) useLessons.getState().ended(practice);
      useUi.getState().setAgentWaiting(sessions.some((s) => s.asks.length > 0));
    },
  };
});

/** Opens a tab and runs `claude` there, as if typed: to sign in, or without the panel. */
export function claudeInNewTab(): void {
  useTabs.getState().add();
  const { tabs, activeId } = useTabs.getState();
  const pane = tabs.find((t) => t.id === activeId)?.focusedPaneId;
  if (pane === undefined) return;
  let tries = 0;
  const timer = setInterval(() => {
    const port = openSessions.get(pane)?.runner;
    // Ten seconds; then the tab is there to type it.
    if (++tries > 100) clearInterval(timer);
    if (port?.idle() !== true) return;
    clearInterval(timer);
    port.run('claude', () => undefined);
  }, 100);
}

/** Goes on with a conversation in the pane itself. Says why it can't, or `null`. */
export function resumeInTerminal(pane: number, conversation: string): string | null {
  const session = [...openSessions.values()].find((s) => s.ptyPane === pane);
  const port = session?.runner;
  if (port?.idle() !== true) return 'The terminal is busy or has text at its prompt.';
  if (!/^[\da-f-]{36}$/i.test(conversation)) return 'That conversation can’t be opened there.';
  port.run(`claude --resume ${conversation}`, () => undefined);
  session?.focus();
  return null;
}
