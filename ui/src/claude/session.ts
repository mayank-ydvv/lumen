import type {
  Account,
  AgentEvent,
  Answer,
  Ask,
  Block,
  FileDiff,
  Mode,
  Model,
  PastEntry,
  Todo,
  ToolCard,
} from '../ipc/agent';

/** Older entries leave the panel; the agent still has them. */
export const MAX_ITEMS = 400;

/** One entry of the chat. */
export type Item =
  | { kind: 'you'; key: string; text: string }
  | { kind: 'text'; key: string; blocks: Block[]; tail: Block[] }
  | {
      kind: 'tool';
      key: string;
      /** The tool use that started the helper which made this one. */
      parent: string | null;
      card: ToolCard;
      diff: FileDiff | null;
      /** `past`: how it went isn't known any more. */
      state: 'running' | 'ok' | 'failed' | 'past';
      output: string;
      cut: boolean;
    }
  | { kind: 'note'; key: string; tone: 'plain' | 'problem'; text: string };

/** What is known about a tool use besides its card. It can arrive before the card. */
export interface Mark {
  /** "Accept edits" said yes. */
  accepted?: boolean;
  /** The undo point made before it. */
  point?: number;
  /** Why there is none. */
  problem?: string;
  /** The change as it was reviewed, when only some of its parts were accepted. */
  reviewed?: { diff: FileDiff; refused: ReadonlySet<number> };
}

export interface AgentSession {
  id: number;
  /** The core's id of the pane it was started from; explains commands. */
  pane: number;
  folder: string;
  /** The project's own settings are in use. */
  trusted: boolean;
  /** The lesson's run, if this is only practice with prepared answers. */
  practice: string | null;
  /** The first message, or the folder's name. */
  title: string;
  conversation: string | null;
  model: string;
  models: Model[];
  account: Account | null;
  mode: Mode;
  working: boolean;
  /** What it does right now, in a few words. */
  status: string;
  items: Item[];
  /** Entries that are no longer in the panel. */
  dropped: number;
  marks: Record<string, Mark>;
  /** Open questions, oldest first. */
  asks: Ask[];
  todos: Todo[];
  context: { used: number; max: number } | null;
  tokens: number;
  /** In US dollars, at API prices. */
  cost: number | null;
  /** Why nothing can be undone here. */
  undoOff: string | null;
  signIn: boolean;
  ended: { error: string | null } | null;
  /** Makes keys. */
  next: number;
}

export function newSession(start: {
  id: number;
  pane: number;
  folder: string;
  trusted: boolean;
  mode: Mode;
  /** What was said before, when it goes on with an earlier conversation. */
  past?: { title: string; items: Item[] };
  practice?: { run: string; title: string };
}): AgentSession {
  const { past, practice, ...rest } = start;
  return {
    ...rest,
    practice: practice?.run ?? null,
    title:
      practice?.title ??
      past?.title ??
      start.folder.split(/[\\/]/).filter(Boolean).at(-1) ??
      start.folder,
    conversation: null,
    model: '',
    models: [],
    account: null,
    working: false,
    status: '',
    items: past?.items ?? [],
    dropped: 0,
    marks: {},
    asks: [],
    todos: [],
    context: null,
    tokens: 0,
    cost: null,
    undoOff: null,
    signIn: false,
    ended: null,
    next: 0,
  };
}

/** An earlier conversation as entries of the chat. */
export const pastItems = (entries: readonly PastEntry[]): Item[] =>
  entries.map((entry, i): Item => {
    const key = `past-${String(i)}`;
    if (entry.type === 'you') return { kind: 'you', key, text: entry.text };
    if (entry.type === 'text') return { kind: 'text', key, blocks: entry.blocks, tail: [] };
    const { card } = entry;
    const none = { parent: null, diff: null, output: '', cut: false };
    return { kind: 'tool', key, card, state: 'past', ...none };
  });

function push(s: AgentSession, item: Item): AgentSession {
  const items = [...s.items, item];
  let { dropped, marks } = s;
  if (items.length > MAX_ITEMS) {
    // A few at once, so the list isn't cut at every message.
    const gone = items.splice(0, items.length - MAX_ITEMS + 50);
    dropped += gone.length;
    marks = { ...marks };
    for (const { key } of gone) Reflect.deleteProperty(marks, key);
  }
  return { ...s, items, dropped, marks, next: s.next + 1 };
}

const note = (s: AgentSession, text: string, tone: 'plain' | 'problem' = 'plain'): AgentSession =>
  push(s, { kind: 'note', key: `note-${String(s.next)}`, tone, text });

/** Changes the newest entry with this key. O(entries after it). */
function change<K extends Item['kind']>(
  s: AgentSession,
  kind: K,
  key: string,
  to: (item: Extract<Item, { kind: K }>) => Item,
): AgentSession | null {
  const same = (item: Item | undefined): boolean => item?.kind === kind && item.key === key;
  let at = s.items.length - 1;
  while (at >= 0 && !same(s.items[at])) at--;
  const item = s.items[at];
  if (!item) return null;
  const items = s.items.slice();
  items[at] = to(item as Extract<Item, { kind: K }>);
  return { ...s, items };
}

const mark = (s: AgentSession, id: string, add: Mark): AgentSession => ({
  ...s,
  marks: { ...s.marks, [id]: { ...s.marks[id], ...add } },
});

/** The session once a question is answered. Remembers which parts of a change were refused. */
export function answered(s: AgentSession, ask: string, answer: Answer): AgentSession {
  const about = s.asks.find((a) => a.id === ask);
  const next = { ...s, asks: s.asks.filter((a) => a.id !== ask) };
  if (about?.body.type !== 'change' || answer.type !== 'allow' || !answer.parts) return next;
  const { diff } = about.body;
  const kept = new Set(answer.parts);
  const all = diff.chunks.flatMap((c) => (c.type === 'part' ? [c.part] : []));
  const refused = new Set(all.filter((part) => !kept.has(part)));
  return mark(next, about.toolUse, { reviewed: { diff, refused } });
}

/** The person's message, on its way. */
export function sent(s: AgentSession, text: string): AgentSession {
  const first = !s.items.some((i) => i.kind === 'you');
  const next = push(s, { kind: 'you', key: `you-${String(s.next)}`, text });
  const title =
    first && s.practice === null ? (text.trim().split('\n')[0] ?? '').slice(0, 60) : s.title;
  return { ...next, title, working: true, status: 'Thinking…', signIn: false };
}

/** The session after an event. O(entries) at most, so long chats stay cheap. */
export function apply(s: AgentSession, event: AgentEvent): AgentSession {
  switch (event.type) {
    case 'ready':
      return { ...s, conversation: event.conversation, model: event.model };
    case 'account':
      return {
        ...s,
        account: event.account,
        models: event.models,
        signIn: event.account === 'signedOut',
      };
    case 'text': {
      const key = `text-${String(event.id)}`;
      const { add, tail } = event;
      const grown = change(s, 'text', key, (item) => ({
        ...item,
        blocks: add.length > 0 ? [...item.blocks, ...add] : item.blocks,
        tail,
      }));
      return {
        ...(grown ?? push(s, { kind: 'text', key, blocks: add, tail })),
        status: 'Writing…',
      };
    }
    case 'thinking':
      return { ...s, status: 'Thinking…' };
    case 'tool': {
      const { id: key, parent, card, diff } = event;
      const state = 'running' as const;
      const item: Item = { kind: 'tool', key, parent, card, diff, state, output: '', cut: false };
      return { ...push(s, item), status: `${VERBS[card.kind]} ${card.title}` };
    }
    case 'toolDone': {
      const { id, ok, output, cut } = event;
      const state = ok ? 'ok' : 'failed';
      const done = change(s, 'tool', id, (item) => ({ ...item, state, output, cut }));
      return { ...(done ?? s), status: 'Thinking…' };
    }
    case 'ask':
      return { ...s, asks: [...s.asks, event.ask] };
    case 'askGone':
      return { ...s, asks: s.asks.filter((a) => a.id !== event.id) };
    case 'accepted':
      return mark(s, event.id, { accepted: true });
    case 'undo': {
      const { tool, point, problem } = event;
      if (tool === '') return { ...s, undoOff: problem };
      return mark(s, tool, point === null ? { problem: problem ?? '' } : { point });
    }
    case 'todos':
      return { ...s, todos: event.todos };
    case 'context':
      return { ...s, context: { used: event.used, max: event.max } };
    case 'turnDone': {
      const { outcome, message, tokens, cost } = event;
      const done = { ...s, working: false, status: '', asks: [], tokens, cost: cost ?? s.cost };
      if (outcome === 'stopped') return note(done, 'Stopped.');
      if (outcome === 'signIn') return { ...done, signIn: true };
      if (outcome === 'failed') return note(done, message ?? 'That didn’t work.', 'problem');
      return done;
    }
    case 'retry': {
      const again = `(${String(event.attempt)} of ${String(event.max)})`;
      const status = `The service didn’t answer. Trying again ${again}…`;
      return { ...s, status, signIn: s.signIn || event.signIn };
    }
    case 'note':
      return note(s, event.text);
    case 'unknown':
      return note(s, `Claude Code sent something Lumen doesn’t know: ${event.kind}`);
    case 'ended':
      return { ...s, ended: { error: event.error }, working: false, status: '', asks: [] };
  }
}

const VERBS: Record<ToolCard['kind'], string> = {
  edit: 'Changing',
  command: 'Running',
  read: 'Reading',
  search: 'Searching for',
  web: 'Looking up',
  agent: 'Helper:',
  other: 'Using',
};

/** 1234 → 1.2k */
export const short = (n: number): string =>
  n < 1000
    ? String(n)
    : n < 1_000_000
      ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`
      : `${(n / 1_000_000).toFixed(1)}M`;
