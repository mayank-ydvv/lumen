import { FileCog, History, Maximize2, Minimize2, Plus, X } from 'lucide-react';
import { inPanel, useLessons } from '../learn/lessons';
import { PracticeTop } from '../learn/PracticeTop';
import { useSettings } from '../store/settings';
import { useUi } from '../store/ui';
import { focusedSession } from '../terminal/focused';
import { Problem } from '../workflows/ui';
import { Chat } from './Chat';
import { FilesView } from './FilesView';
import { IconButton } from './parts';
import { PastView } from './PastView';
import type { AgentSession } from './session';
import { StartView } from './StartView';
import { useAgent } from './store';
import { UndoView } from './UndoView';

/** Runs Claude Code beside the terminals. Closing the panel hides it; sessions stay as they
 * are, and an open question stays unanswered. */
export function AgentPanel() {
  const {
    sessions,
    current,
    past,
    place,
    view,
    wide,
    error,
    setWide,
    show,
    showUndo,
    showFiles,
    showChat,
  } = useAgent();
  const session = sessions.find((s) => s.id === current);
  const ai = useSettings((s) => s.settings.ai);
  const practice = session?.practice ?? null;
  // The step of a lesson that is for real.
  const real = useLessons((s) =>
    practice === null && s.current?.run.panel === false && inPanel(s.current)
      ? s.current.run.run
      : null,
  );
  const lesson = practice ?? real;
  const pane = session?.pane ?? (place.at === 'ready' ? place.pane : null);
  const close = (): void => {
    useUi.getState().setAgentOpen(false);
    focusedSession()?.focus();
  };
  return (
    <aside
      data-region="panel"
      aria-label="Agent panel"
      className={`flex flex-col overflow-hidden rounded-panel border border-line bg-canvas text-ui text-fg animate-[fade-in_140ms_ease-out] ${
        // Over the terminals and all that lies on them, not instead: they keep their size.
        wide
          ? 'absolute inset-0 z-20'
          : `${lesson === null ? 'w-[min(420px,50vw)]' : 'w-[min(520px,50vw)]'} shrink-0`
      }`}
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-line py-1.5 pr-2 pl-4">
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          {session?.title ?? past?.title ?? 'Agent panel'}
        </h2>
        {session && (
          <IconButton
            label="Undo points"
            pressed={view === 'undo'}
            onClick={() => {
              if (view === 'undo') showChat();
              else showUndo(null);
            }}
          >
            <History size={15} aria-hidden />
          </IconButton>
        )}
        {session && practice === null && (
          <IconButton
            label="New session"
            onClick={() => {
              show(null);
            }}
          >
            <Plus size={16} aria-hidden />
          </IconButton>
        )}
        {ai && pane !== null && practice === null && (
          <IconButton
            label="Claude Code’s files"
            pressed={view === 'files'}
            onClick={() => {
              if (view === 'files') showChat();
              else showFiles();
            }}
          >
            <FileCog size={15} aria-hidden />
          </IconButton>
        )}
        <IconButton
          label={wide ? 'Make the panel narrow' : 'Make the panel wide'}
          onClick={() => {
            setWide(!wide);
          }}
        >
          {wide ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
        </IconButton>
        <IconButton label="Hide the panel" onClick={close}>
          <X size={16} aria-hidden />
        </IconButton>
      </header>
      {(sessions.length > 1 || (sessions.length === 1 && !session)) && (
        <Sessions sessions={sessions} current={current} />
      )}
      {lesson !== null && <PracticeTop run={lesson} real={practice === null} />}
      {error !== null && (
        <div className="px-4 pb-1">
          <Problem>{error}</Problem>
        </div>
      )}
      {view === 'files' && ai && pane !== null ? (
        <FilesView key={pane} pane={pane} />
      ) : !session ? (
        past && ai && place.at === 'ready' ? (
          <PastView key={past.conversation} past={past} place={place} />
        ) : (
          <StartView ai={ai} />
        )
      ) : view === 'undo' ? (
        <UndoView key={session.id} session={session} />
      ) : (
        <Chat key={session.id} session={session} wide={wide} guided={lesson !== null} />
      )}
    </aside>
  );
}

function Sessions(props: { sessions: AgentSession[]; current: number | null }) {
  const { show, close } = useAgent();
  // A question in a hidden session must not go unnoticed.
  const state = (s: AgentSession): { text: string; dot: string } =>
    s.asks.length > 0
      ? { text: 'waits for you', dot: 'bg-accent' }
      : s.ended
        ? { text: 'ended', dot: 'bg-fg-faint' }
        : s.working
          ? { text: 'working', dot: 'bg-ok animate-pulse' }
          : { text: 'ready', dot: 'bg-ok' };
  return (
    <ul
      aria-label="Sessions"
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-line px-2 py-1.5"
    >
      {props.sessions.map((s) => (
        <li
          key={s.id}
          className={`flex max-w-44 min-w-0 items-center rounded-control ${s.id === props.current ? 'bg-hover text-fg' : 'text-fg-muted hover:bg-hover/60'}`}
        >
          <button
            type="button"
            aria-current={s.id === props.current}
            onClick={() => {
              show(s.id);
            }}
            className="flex min-w-0 items-center gap-1.5 rounded-control py-1 pl-2 outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${state(s).dot}`} />
            <span className="truncate">{s.title}</span>
            <span className="sr-only">, {state(s).text}</span>
          </button>
          <button
            type="button"
            aria-label={`End session ${s.title}`}
            onClick={() => void close(s.id)}
            className="rounded-control p-1 text-fg-faint outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={12} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
