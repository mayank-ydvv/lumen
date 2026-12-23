import { EyeOff, ShieldAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Answer, Ask, Question } from '../ipc/agent';
import type { CommandExplanation, DangerRule } from '../ipc/learn';
import { checkCommand } from '../learn/dangers';
import { explained, skill } from '../learn/explain';
import { ExplainedCommand } from '../learn/ExplainedCommand';
import { Prose } from '../learn/Prose';
import { Button, input } from '../workflows/ui';
import { DiffView } from './DiffView';
import { Blocks } from './Markdown';
import { takeFocus } from './focus';
import { TextButton } from './parts';

/** A question that just appeared can't be answered by a click meant for the one before. */
const SETTLE_MS = 400;

interface Props {
  ask: Ask;
  pane: number;
  wide: boolean;
  /** It may take all the room there is. */
  tall?: boolean;
  /** Open questions after this one. */
  more: number;
  onAnswer: (answer: Answer) => void;
}

/** Something the agent wants to do or know. Only its buttons answer it. */
export function AskCard({ ask, pane, wide, tall = false, more, onAnswer }: Props) {
  const [settled, setSettled] = useState(false);
  const [answered, setAnswered] = useState(false);
  const [dangers, setDangers] = useState<DangerRule[]>([]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(true);
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  const answer = (value: Answer): void => {
    if (!settled || answered) return;
    setAnswered(true);
    onAnswer(value);
    // If it didn't arrive, the card is still here and can be tried again.
    setTimeout(() => {
      setAnswered(false);
    }, 1500);
  };
  const command = ask.body.type === 'command' ? ask.body.command : null;
  useEffect(() => {
    if (command === null) return;
    let gone = false;
    checkCommand(pane, command).then(
      (rules) => {
        if (!gone) setDangers(rules);
      },
      (err: unknown) => {
        console.warn('[lumen] danger check failed:', err);
      },
    );
    return () => {
      gone = true;
    };
  }, [pane, command]);
  const shared = { ask, off: !settled || answered, answer };
  return (
    <section
      ref={takeFocus}
      tabIndex={-1}
      aria-label="The agent asks"
      className={`flex min-h-44 flex-col ${tall ? '' : 'max-h-[65%]'} border-t-2 border-accent bg-raised outline-none`}
    >
      {/* Says it to screen readers without moving the focus. */}
      <p role="status" className="sr-only">
        The agent is waiting for your answer: {heading(ask)}
      </p>
      {/* Where something longer follows, that gives way instead. */}
      <div
        // The keyboard can scroll it.
        tabIndex={0}
        role="group"
        aria-label="What it is about"
        className={`overflow-y-auto px-4 pt-3 outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${['command', 'other'].includes(ask.body.type) ? 'min-h-0' : 'max-h-40 shrink-0'}`}
      >
        <h3 className="font-semibold">
          {heading(ask)}
          {more > 0 && (
            <span className="ml-2 font-normal text-fg-muted">and {more} more after</span>
          )}
        </h3>
        {ask.careful && (
          <p className="mt-1.5 flex items-start gap-1.5 text-warn">
            <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            Claude Code marks this as sensitive. Read it closely.
          </p>
        )}
        {ask.hidden && (
          <p className="mt-1.5 flex items-start gap-1.5 text-warn">
            <EyeOff size={14} className="mt-0.5 shrink-0" aria-hidden />
            This contains characters you normally can’t see. They are written out like ⟨U+200B⟩.
          </p>
        )}
        {ask.why !== null && <p className="mt-1 leading-relaxed text-fg-muted">{ask.why}</p>}
        {ask.body.type === 'command' && (
          <Command
            pane={pane}
            command={ask.body.command}
            shown={ask.body.shown}
            dangers={dangers}
          />
        )}
        {ask.body.type === 'other' && (
          <pre className="mt-2 rounded-control bg-chrome px-3 py-2 font-mono text-[12px] break-all whitespace-pre-wrap select-text">
            {ask.body.input}
          </pre>
        )}
        {ask.body.type === 'other' && ask.body.cut && (
          <p className="mt-1.5 text-warn">This is too long to show in full.</p>
        )}
      </div>
      {ask.body.type === 'change' ? (
        <Change {...shared} diff={ask.body.diff} wide={wide} />
      ) : ask.body.type === 'questions' ? (
        <Questions {...shared} questions={ask.body.questions} />
      ) : ask.body.type === 'plan' ? (
        <>
          <div className="min-h-0 overflow-y-auto px-4 select-text">
            <Blocks blocks={ask.body.plan} />
          </div>
          <Buttons
            {...shared}
            yes="Start with this plan"
            no="Keep planning"
            hint="What should be different?"
          />
        </>
      ) : (
        <Buttons
          {...shared}
          yes={command === null ? 'Allow once' : dangers.length > 0 ? 'Run anyway' : 'Run once'}
          risky={dangers.length > 0}
        />
      )}
    </section>
  );
}

function heading(ask: Ask): string {
  const { body, card } = ask;
  switch (body.type) {
    case 'change':
      return `${body.diff.created ? 'Create' : 'Change'} ${body.diff.path}?`;
    case 'command':
      return 'Run this command?';
    case 'questions':
      return body.questions.length === 1 ? 'Claude has a question' : 'Claude has some questions';
    case 'plan':
      return 'Is this plan right?';
    case 'other':
      return `Use ${card.tool}?`;
  }
}

interface Shared {
  ask: Ask;
  off: boolean;
  answer: (answer: Answer) => void;
}

/** Yes, always and no. Enter in the reason means no, never yes. */
function Buttons(
  props: Shared & {
    yes: string;
    no?: string;
    hint?: string;
    /** Yes shouldn't look like the thing to press. */
    risky?: boolean;
    /** For a file change: the accepted parts; `null` for all, empty for none. */
    parts?: number[] | null;
    children?: ReactNode;
  },
) {
  const { ask, off, answer, yes, no = 'Deny', parts = null } = props;
  const [reason, setReason] = useState('');
  const [always, setAlways] = useState(false);
  const deny = (): void => {
    answer({ type: 'deny', reason });
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        deny();
      }}
      className="shrink-0 px-4 pt-2 pb-3"
    >
      <input
        aria-label="Why not, or what to do instead"
        placeholder={props.hint ?? 'If not: what to do instead (optional)'}
        value={reason}
        maxLength={4000}
        onChange={(e) => {
          setReason(e.target.value);
        }}
        className={`${input} w-full`}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {!(parts?.length === 0) && (
          <Button
            primary={props.risky !== true}
            disabled={off}
            onClick={() => {
              answer({ type: 'allow', always: false, parts });
            }}
          >
            {yes}
          </Button>
        )}
        {ask.always.length > 0 && !always && (
          <Button
            disabled={off}
            onClick={() => {
              setAlways(true);
            }}
          >
            Always for this project…
          </Button>
        )}
        <Button submit danger disabled={off}>
          {no}
        </Button>
        {props.children}
      </div>
      {always && (
        <div className="mt-2 rounded-control border border-line-strong bg-chrome px-3 py-2">
          <p className="leading-relaxed">
            Claude Code will never ask again in this project for anything that fits:
          </p>
          <ul className="mt-1 font-mono text-[12px] select-text">
            {ask.always.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
          <p className="mt-1 text-[12px] text-fg-muted">
            It is saved in the project’s <code className="font-mono">.claude</code> folder and also
            counts outside Lumen.
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              disabled={off}
              onClick={() => {
                answer({ type: 'allow', always: true, parts: null });
              }}
            >
              Save the rule and allow
            </Button>
            <Button
              onClick={() => {
                setAlways(false);
              }}
            >
              Back
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

function Change(
  props: Shared & { diff: Extract<Ask['body'], { type: 'change' }>['diff']; wide: boolean },
) {
  const { diff, wide } = props;
  const [refused, setRefused] = useState<ReadonlySet<number>>(new Set());
  const all = diff.chunks.flatMap((c) => (c.type === 'part' ? [c.part] : []));
  const kept = all.filter((p) => !refused.has(p));
  const some = refused.size > 0;
  return (
    <>
      <div className="mt-2 min-h-0 overflow-y-auto px-4">
        <DiffView
          diff={diff}
          wide={wide}
          choice={{
            refused,
            onChange: (part, accept) => {
              const next = new Set(refused);
              if (accept) next.delete(part);
              else next.add(part);
              setRefused(next);
            },
          }}
        />
      </div>
      <Buttons
        {...props}
        parts={some ? kept : null}
        yes={
          some
            ? `Accept ${String(kept.length)} of ${String(all.length)} parts`
            : diff.created
              ? 'Create it'
              : 'Accept the change'
        }
        no={some && kept.length > 0 ? 'Deny all' : 'Deny'}
      />
    </>
  );
}

/** What the command does and what is risky about it, from Lumen's own data. */
function Command(props: {
  pane: number;
  command: string;
  /** With hidden characters written out, if there are any. */
  shown: string | null;
  dangers: DangerRule[];
}) {
  const { pane, command, shown, dangers } = props;
  const lines = command.split('\n').length;
  const [found, setFound] = useState<CommandExplanation | null>();
  const [explain, setExplain] = useState(shown === null && skill() === 'beginner');
  useEffect(() => {
    if (!explain) return;
    let gone = false;
    void explained(pane, command).then((result) => {
      if (!gone) setFound(result);
    });
    return () => {
      gone = true;
    };
  }, [pane, command, explain]);
  const warnings = dangers.map((d) => (
    <div
      key={d.id}
      role="alert"
      className={`mt-2 rounded-control px-3 py-2 leading-relaxed ${d.severe ? 'bg-danger/10' : 'bg-warn-soft'}`}
    >
      <p className={`font-medium ${d.severe ? 'text-danger' : 'text-warn'}`}>{d.title}</p>
      <p className="text-fg-muted">
        <Prose text={d.why} />
      </p>
    </div>
  ));
  return (
    <div className="mt-2">
      {explain ? (
        <ExplainedCommand command={command} found={found}>
          {warnings}
        </ExplainedCommand>
      ) : (
        <>
          <pre className="max-h-40 overflow-auto rounded-control border border-line bg-chrome p-3 font-mono text-[12.5px] leading-relaxed break-all whitespace-pre-wrap select-text">
            {shown ?? command}
          </pre>
          {warnings}
          {shown === null && (
            <p className="mt-1.5 text-[12px]">
              <TextButton
                onClick={() => {
                  setExplain(true);
                }}
              >
                What does this do?
              </TextButton>
            </p>
          )}
        </>
      )}
      {lines > 6 && (
        <p className="mt-1.5 text-[12px] text-fg-muted">{lines} lines. Scroll to read them all.</p>
      )}
    </div>
  );
}

function Questions(props: Shared & { questions: Question[] }) {
  const { questions, off, answer } = props;
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []));
  const [own, setOwn] = useState<string[]>(() => questions.map(() => ''));
  const replace = <T,>(list: T[], at: number, value: T): T[] =>
    list.map((old, i) => (i === at ? value : old));
  const answers = questions.map((_, i) => {
    const text = own[i]?.trim() ?? '';
    return [...(picked[i] ?? []), ...(text === '' ? [] : [text])].join(', ');
  });
  return (
    <>
      <div className="min-h-0 overflow-y-auto px-4">
        {questions.map((q, i) => (
          <fieldset key={i} className="mt-2">
            <legend className="leading-relaxed font-medium">{q.question}</legend>
            {q.options.map((option) => (
              <label
                key={option.label}
                className="mt-1 flex items-start gap-2 rounded-control border border-line px-2.5 py-1.5 hover:bg-hover has-checked:border-accent has-checked:bg-accent-soft"
              >
                <input
                  type={q.several ? 'checkbox' : 'radio'}
                  name={`${props.ask.id}-${String(i)}`}
                  checked={picked[i]?.includes(option.label) === true}
                  onChange={(e) => {
                    const old = picked[i] ?? [];
                    const rest = old.filter((l) => l !== option.label);
                    const next = q.several
                      ? e.target.checked
                        ? [...rest, option.label]
                        : rest
                      : [option.label];
                    setPicked(replace(picked, i, next));
                    if (!q.several) setOwn(replace(own, i, ''));
                  }}
                  className="mt-0.5 accent-(--color-accent)"
                />
                <span>
                  <span className="block">{option.label}</span>
                  <span className="block text-[12px] text-fg-muted">{option.about}</span>
                </span>
              </label>
            ))}
            <input
              aria-label={`Your own answer to: ${q.question}`}
              placeholder="Something else…"
              value={own[i] ?? ''}
              maxLength={4000}
              onChange={(e) => {
                setOwn(replace(own, i, e.target.value));
                if (!q.several) setPicked(replace(picked, i, []));
              }}
              className={`${input} mt-1 w-full`}
            />
          </fieldset>
        ))}
      </div>
      <div className="flex shrink-0 gap-2 px-4 pt-2 pb-3">
        <Button
          primary
          disabled={off || answers.includes('')}
          onClick={() => {
            answer({ type: 'answers', answers });
          }}
        >
          Answer
        </Button>
        <Button
          disabled={off}
          onClick={() => {
            answer({ type: 'deny', reason: 'They don’t want to answer that.' });
          }}
        >
          Don’t answer
        </Button>
      </div>
    </>
  );
}
