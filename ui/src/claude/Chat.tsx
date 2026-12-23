import { ArrowDown, ArrowUp, CircleCheck, CircleDashed, CircleDot, Square } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Mode, Todo } from '../ipc/agent';
import { Select } from '../settings/controls';
import { Button } from '../workflows/ui';
import { AskCard } from './AskCard';
import { Entry } from './Entry';
import { TextButton } from './parts';
import { short, type AgentSession } from './session';
import { claudeInNewTab, useAgent } from './store';

const MODES: readonly { value: Mode; label: string }[] = [
  { value: 'ask', label: 'Ask first' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan first' },
];

/** A session: what was said and done, the open question, and the message box. */
export function Chat(props: {
  session: AgentSession;
  wide: boolean;
  /** A lesson is above it. */
  guided: boolean;
}) {
  const { session, wide, guided } = props;
  const { answer } = useAgent();
  const [ask] = session.asks;
  return (
    <>
      <Entries session={session} wide={wide} guided={guided} />
      {session.todos.length > 0 && !ask && <Todos todos={session.todos} />}
      {ask && (
        <AskCard
          key={ask.id}
          ask={ask}
          pane={session.pane}
          wide={wide}
          tall={guided}
          more={session.asks.length - 1}
          onAnswer={(value) => void answer(session.id, ask.id, value)}
        />
      )}
      {session.signIn && !session.ended && <SignIn />}
      {session.ended ? (
        <Ended session={session} error={session.ended.error} />
      ) : (
        // The lesson above needs the room, and a question has to be answered first anyway.
        !(ask && guided) && <Composer session={session} />
      )}
      {session.practice === null && <Meters session={session} />}
    </>
  );
}

/** Follows new text as long as the end is in view. */
function Entries(props: { session: AgentSession; wide: boolean; guided: boolean }) {
  const { session, wide, guided } = props;
  const box = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const top = useRef(0);
  useLayoutEffect(() => {
    const element = box.current;
    if (!atEnd || !element) return;
    const toEnd = (): void => {
      element.scrollTop = element.scrollHeight;
    };
    toEnd();
    // A question or a longer message takes room from the box without a new entry.
    const observer = new ResizeObserver(toEnd);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [atEnd, session.items, session.asks.length, wide]);
  return (
    <div
      className={`relative flex-1 ${guided && session.asks.length > 0 ? 'min-h-10' : 'min-h-20'}`}
    >
      <div
        ref={box}
        role="log"
        aria-label="Conversation"
        tabIndex={0}
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
          const up = scrollTop < top.current;
          top.current = scrollTop;
          // Only the person scrolls up. Otherwise the box or its text changed size.
          setAtEnd((was) => scrollHeight - scrollTop - clientHeight < 24 || (was && !up));
        }}
        className="h-full overflow-y-auto px-4 py-3 outline-none"
      >
        <div className={wide ? 'mx-auto max-w-[1100px]' : ''}>
          {!session.trusted && (
            <p className="mb-2 text-[12px] text-fg-muted">
              Started without the project’s own settings and CLAUDE.md.
            </p>
          )}
          {session.undoOff !== null && <p className="mb-2 text-warn">{session.undoOff}</p>}
          {session.dropped > 0 && (
            <p className="mb-2 text-[12px] text-fg-muted">Older messages aren’t shown any more.</p>
          )}
          {session.items.length === 0 && !session.ended && (
            <p className="leading-relaxed text-fg-muted">
              {session.practice === null ? (
                <>
                  Say what you want done in{' '}
                  <span className="font-mono text-[12px] text-fg">{session.folder}</span>.
                </>
              ) : (
                'The conversation will be here.'
              )}
            </p>
          )}
          {session.items.map((item) => (
            <Entry
              key={item.key}
              session={session.id}
              item={item}
              mark={session.marks[item.key]}
              wide={wide}
            />
          ))}
          {session.working && session.asks.length === 0 && (
            <p role="status" className="mt-2 truncate text-fg-muted">
              <span
                aria-hidden
                className="mr-2 inline-block size-1.5 animate-pulse rounded-full bg-accent align-middle"
              />
              {session.status}
            </p>
          )}
        </div>
      </div>
      {!atEnd && (
        <button
          type="button"
          aria-label="Go to the end"
          onClick={() => {
            setAtEnd(true);
          }}
          className="absolute right-4 bottom-3 grid size-7 place-items-center rounded-full border border-line-strong bg-raised shadow-lg outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ArrowDown size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}

function Todos({ todos }: { todos: Todo[] }) {
  const done = todos.filter((t) => t.state === 'done').length;
  const icons = { waiting: CircleDashed, doing: CircleDot, done: CircleCheck };
  const names = { waiting: 'To do', doing: 'Doing', done: 'Done' };
  return (
    <details open className="shrink-0 border-t border-line px-4 py-2">
      <summary className="rounded-[4px] text-fg-muted outline-none focus-visible:ring-2 focus-visible:ring-accent">
        To-dos: {done} of {todos.length} done
      </summary>
      <ul className="mt-1 max-h-32 overflow-y-auto">
        {todos.map((todo) => {
          const Icon = icons[todo.state];
          return (
            <li key={todo.id} className="flex items-start gap-2 py-0.5">
              <Icon
                size={14}
                aria-label={names[todo.state]}
                className={`mt-0.5 shrink-0 ${todo.state === 'doing' ? 'text-accent' : todo.state === 'done' ? 'text-ok' : 'text-fg-faint'}`}
              />
              <span className={todo.state === 'done' ? 'text-fg-muted' : ''}>{todo.text}</span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function SignIn() {
  return (
    <div role="alert" className="shrink-0 border-t border-line bg-raised px-4 py-3">
      <p className="leading-relaxed">
        Claude Code isn’t signed in. Sign in with Claude Code itself in a tab; Lumen never sees your
        account. Then come back and start a new session.
      </p>
      <div className="mt-2 flex">
        <Button primary onClick={claudeInNewTab}>
          Sign in in a new tab
        </Button>
      </div>
    </div>
  );
}

function Ended({ session, error }: { session: AgentSession; error: string | null }) {
  const { close, show } = useAgent();
  return (
    <div className="shrink-0 border-t border-line px-4 py-3">
      <p className={error === null ? 'text-fg-muted' : 'break-words text-danger select-text'}>
        {error === null ? 'This session has ended.' : `This session has ended: ${error}`}
      </p>
      <div className="mt-2 flex gap-2">
        <Button
          primary
          onClick={() => {
            show(null);
          }}
        >
          New session
        </Button>
        <Button onClick={() => void close(session.id)}>Remove it</Button>
      </div>
    </div>
  );
}

function Composer({ session }: { session: AgentSession }) {
  const { send, stop, setMode, setModel } = useAgent();
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const practice = session.practice !== null;
  useEffect(() => {
    // In a lesson, what to do now comes first.
    if (!practice || document.activeElement === document.body) field.current?.focus();
  }, [practice]);
  useEffect(() => {
    const take = (): void => {
      const { drafted } = useAgent.getState();
      if (drafted === null) return;
      useAgent.setState({ drafted: null });
      setText(drafted);
      field.current?.focus();
    };
    take();
    return useAgent.subscribe(take);
  }, []);
  // The button that was pressed is gone with its question, so the keyboard would be lost.
  const asks = session.asks.length;
  useEffect(() => {
    if (asks === 0 && document.activeElement === document.body) field.current?.focus();
  }, [asks]);
  const submit = (): void => {
    const message = text.trim();
    if (message === '') return;
    setText('');
    void send(session.id, message).then((ok) => {
      if (!ok) setText(message);
    });
  };
  const models = session.models.map((m) => ({ value: m.id, label: m.name }));
  const known = models.some((m) => m.value === session.model);
  return (
    <div className="shrink-0 border-t border-line px-3 pt-2.5 pb-2">
      {session.mode === 'acceptEdits' && (
        <p className="mb-2 rounded-control bg-warn-soft px-2.5 py-1.5 leading-relaxed">
          <span className="font-medium text-warn">Accept edits is on.</span> Files in this project
          are changed without asking. Commands and sensitive files still ask.{' '}
          <TextButton onClick={() => void setMode(session.id, 'ask')}>Turn it off</TextButton>
        </p>
      )}
      <div className="rounded-tab border border-line bg-chrome focus-within:border-line-strong focus-within:ring-2 focus-within:ring-accent">
        <textarea
          ref={field}
          aria-label="Message to the agent"
          placeholder={
            session.asks.length > 0 ? 'Answer the question above first' : 'What should be done?'
          }
          rows={2}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            submit();
          }}
          className="block field-sizing-content max-h-48 min-h-14 w-full resize-none bg-transparent px-3 py-2 leading-relaxed text-fg select-text outline-none placeholder:text-fg-faint"
        />
        <div className="flex items-center gap-1.5 px-2 pb-2">
          <Select
            label="How much it asks"
            width="w-[128px]"
            value={session.mode}
            options={
              session.practice === null ? MODES : MODES.filter((m) => m.value !== 'acceptEdits')
            }
            onChange={(mode) => void setMode(session.id, mode as Mode)}
          />
          {models.length > 0 && (
            <Select
              label="Model"
              width="w-[118px]"
              value={known ? session.model : (models[0]?.value ?? '')}
              options={models}
              onChange={(model) => void setModel(session.id, model)}
            />
          )}
          <span className="flex-1" />
          {session.working ? (
            <button
              type="button"
              aria-label="Stop"
              title="Stop"
              onClick={() => void stop(session.id)}
              className="grid size-7 place-items-center rounded-control bg-hover outline-none hover:bg-line-strong focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Square size={12} fill="currentColor" aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Send"
            title="Send (Enter)"
            disabled={text.trim() === ''}
            onClick={submit}
            className="grid size-7 place-items-center rounded-control bg-accent text-canvas outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
          >
            <ArrowUp size={15} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}

const ACCOUNTS = {
  plan: 'Claude account',
  apiKey: 'API key',
  other: 'Other service',
  signedOut: 'Not signed in',
};

function Meters({ session }: { session: AgentSession }) {
  const { account, context, tokens, cost } = session;
  const full = context && context.max > 0 ? Math.round((100 * context.used) / context.max) : null;
  return (
    <footer className="flex shrink-0 items-center gap-3 overflow-hidden px-4 pb-2 text-[11.5px] whitespace-nowrap text-fg-muted tabular-nums">
      {account && <span>{ACCOUNTS[account]}</span>}
      {context && full !== null && (
        <span
          title={`The conversation takes up ${short(context.used)} of ${short(context.max)} tokens the model can keep in mind.`}
          className="flex items-center gap-1.5"
        >
          <span aria-hidden className="h-1 w-8 overflow-hidden rounded-full bg-hover">
            <span
              className={`block h-full ${full > 80 ? 'bg-warn' : 'bg-accent'}`}
              style={{ width: `${String(Math.min(full, 100))}%` }}
            />
          </span>
          Context {full}%
        </span>
      )}
      {tokens > 0 && <span>{short(tokens)} tokens</span>}
      {cost !== null && (
        <span title="An estimate at API prices, not your bill.">
          ≈ ${cost.toFixed(2)} at API prices
        </span>
      )}
    </footer>
  );
}
