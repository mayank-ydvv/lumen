import { ArrowRight, Check, CornerDownLeft, ExternalLink, Lightbulb } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSettings } from '../store/settings';
import type { LessonLink, LessonStep, LessonTodo, LessonWord } from '../ipc/lessons';
import { openUrl } from '../ipc/pty';
import { lessonAfter } from '../page/start';
import { useTabs } from '../store/tabs';
import { Button, Problem } from '../workflows/ui';
import { NOT_INSERTED } from './explain';
import { lessonRun, useLessons, type Current } from './lessons';
import { LessonText } from './LessonText';
import { Picture } from './Picture';
import { Prose } from './Prose';

/** A lesson going on: how far it is, what was just done, and the step. */
export function LessonView({ current }: { current: Current }) {
  const { steps, run } = current.run;
  const open = useTabs((s) => Object.values(s.panes).some((p) => lessonRun(p.profile) === run));
  const step = steps[current.step];
  const last = steps[current.step - 1];
  // There is nothing to say about a step that was only read.
  const said = last && (last.after || (last.todo.type === 'read' ? '' : 'Done.'));
  return (
    <>
      <div
        role="progressbar"
        aria-label="Steps done"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={current.step}
        className="mb-3 flex gap-1"
      >
        {steps.map((s, i) => (
          <span
            key={s.title}
            className={`h-1 flex-1 rounded-full transition-colors duration-300 ${i < current.step ? 'bg-accent' : 'bg-line-strong'}`}
          />
        ))}
      </div>
      {said && (
        <div
          key={`done-${String(current.step)}`}
          role="status"
          className="mb-3 flex gap-2 rounded-control bg-accent-soft px-3 py-2 leading-relaxed animate-[fade-in_200ms_ease-out]"
        >
          <Check size={14} aria-hidden className="mt-1 shrink-0 text-accent" />
          <span>
            <LessonText text={said} words={current.run.words} except={last.words} />
          </span>
        </div>
      )}
      {step ? (
        <Step key={`step-${String(current.step)}`} current={current} step={step} />
      ) : (
        <div>
          <h3 className="text-[14px] font-semibold">You finished this lesson</h3>
          <p className="mt-1 mb-3 text-fg-muted">
            {current.run.terminal
              ? 'The practice tab stays open if you want to try more. Its folder is deleted some time after you close it.'
              : 'Take the next one whenever you like.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <NextLesson after={current.run.lesson} />
            <Button onClick={useLessons.getState().leave}>More lessons</Button>
          </div>
        </div>
      )}
      {step && current.run.terminal && !open && (
        <Problem>The practice tab was closed. Start the lesson over to go on.</Problem>
      )}
    </>
  );
}

/** Straight on to the next lesson that isn't finished. */
function NextLesson({ after }: { after: string }) {
  const next = useLessons((s) => lessonAfter(s.list?.lessons ?? [], after));
  if (!next) return null;
  return (
    <Button primary onClick={() => void useLessons.getState().take(next.id)}>
      Next: {next.title}
    </Button>
  );
}

/** One step. */
function Step({ current, step }: { current: Current; step: LessonStep }) {
  const { words } = current.run;
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    // The button that led here is gone, so the keyboard would be lost.
    if (document.activeElement !== document.body) return;
    const next = section.current?.querySelector<HTMLElement>('[data-next]');
    (next ?? section.current)?.focus();
  }, []);
  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={`Step ${String(current.step + 1)}`}
      className="outline-none"
    >
      <h3 className="text-[14px] font-semibold">{step.title}</h3>
      <p className="mt-1 leading-relaxed text-fg-muted">
        <LessonText text={step.text} words={words} except={step.words} />
      </p>
      {step.picture != null && <Picture name={step.picture} />}
      {step.link && <More link={step.link} />}
      {step.todo.type === 'read' ? (
        <div className="mt-4 flex">
          <button
            type="button"
            data-next
            onClick={() => void useLessons.getState().next()}
            className={NEXT}
          >
            Next <ArrowRight size={14} aria-hidden />
          </button>
        </div>
      ) : step.todo.type === 'choose' ? (
        <Question ask={step.todo.ask} options={step.todo.options} current={current} />
      ) : step.todo.type === 'panel' ? (
        <InPanel todo={step.todo} current={current} />
      ) : step.todo.type === 'look' ? (
        <ForReal todo={step.todo} panel={step.panel} current={current} />
      ) : step.todo.type === 'open' ? (
        <>
          <Task text={step.todo.task} words={words} />
          <div className="mt-3 flex">
            <button
              type="button"
              data-next
              onClick={() => void useLessons.getState().openPage()}
              className={NEXT}
            >
              Open the page <ExternalLink size={13} aria-hidden />
            </button>
          </div>
        </>
      ) : (
        <Exercise todo={step.todo} current={current} />
      )}
    </section>
  );
}

const NEXT =
  'flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 font-medium text-canvas transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

function More({ link }: { link: LessonLink }) {
  return (
    <p className="mt-3">
      <button
        type="button"
        title={link.url}
        onClick={() => {
          openUrl(link.url).catch((err: unknown) => {
            console.warn('[lumen] could not open the link:', err);
          });
        }}
        className="inline-flex items-center gap-1.5 rounded-[3px] text-accent underline underline-offset-2 outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-accent"
      >
        {link.label} <ExternalLink size={12} aria-hidden />
      </button>
    </p>
  );
}

function Question(props: { ask: string; options: string[]; current: Current }) {
  const { ask, options, current } = props;
  const [chosen, setChosen] = useState<number | null>(null);
  return (
    <div role="group" aria-label={ask.replaceAll('`', '')} className="mt-4">
      <p className="leading-relaxed font-medium">
        <LessonText text={ask} words={current.run.words} />
      </p>
      <ul className="mt-2 flex flex-col gap-1.5">
        {options.map((option, i) => (
          <li key={option}>
            <button
              type="button"
              onClick={() => {
                setChosen(i);
                void useLessons.getState().next(i);
              }}
              className={`w-full rounded-control border px-3 py-2 text-left leading-snug outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent ${chosen === i ? 'border-accent' : 'border-line-strong'}`}
            >
              <Prose text={option} />
            </button>
            {chosen === i && current.miss !== null && (
              <p role="status" className="px-3 pt-1.5 pb-1 leading-relaxed text-fg-muted">
                <span className="font-medium text-fg">Not quite.</span>{' '}
                <LessonText text={current.miss} words={current.run.words} />
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Task({ text, words }: { text: string; words: LessonWord[] }) {
  return (
    <p className="mt-3 border-l-2 border-accent pl-3 leading-relaxed font-medium">
      <LessonText text={text} words={words} />
    </p>
  );
}

function HintText({ text, words }: { text: string; words: LessonWord[] }) {
  return (
    <p className="mt-3 leading-relaxed text-fg-muted">
      <LessonText text={text} words={words} />
    </p>
  );
}

function HintButton({ onClick }: { onClick: () => void }) {
  return (
    <Button onClick={onClick}>
      <Lightbulb size={13} aria-hidden /> Hint
    </Button>
  );
}

/** Something to do in the panel below. The core notices when it is done. */
function InPanel(props: { todo: Extract<LessonTodo, { type: 'panel' }>; current: Current }) {
  const { todo, current } = props;
  const { words } = current.run;
  const [hint, setHint] = useState(false);
  const message = todo.write ?? null;
  return (
    <>
      {current.miss !== null && (
        <p role="status" className="mt-3 rounded-control bg-warn-soft px-3 py-2 leading-relaxed">
          <LessonText text={current.miss} words={words} />
        </p>
      )}
      <Task text={todo.task} words={words} />
      {hint && <HintText text={todo.hint} words={words} />}
      <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
        {!hint && todo.hint !== '' && (
          <HintButton
            onClick={() => {
              setHint(true);
            }}
          />
        )}
        {message !== null && <WriteButton message={message} />}
      </div>
    </>
  );
}

function WriteButton({ message }: { message: string }) {
  return (
    <Button
      onClick={() => {
        void import('../claude/store').then(({ useAgent }) => {
          useAgent.getState().draft(message);
        });
      }}
    >
      <CornerDownLeft size={13} aria-hidden /> Write it for me
    </Button>
  );
}

/** How often the core looks at most while things happen in the Agent panel. */
const LOOK_EVERY = 700;

/** Has the core look now, when the window is used again, and when something happens in the
 * Agent panel. After a command in the terminal it looks by itself. */
function useLooking(panel: boolean): void {
  useEffect(() => {
    let timer: number | undefined;
    let gone = false;
    const look = (): void => {
      void useLessons.getState().look(false);
    };
    const soon = (): void => {
      timer ??= window.setTimeout(() => {
        timer = undefined;
        look();
      }, LOOK_EVERY);
    };
    look();
    window.addEventListener('focus', look);
    const stops = [
      () => {
        window.removeEventListener('focus', look);
      },
    ];
    if (panel) {
      stops.push(useSettings.subscribe(soon));
      void import('../claude/store').then(({ useAgent }) => {
        if (!gone) stops.push(useAgent.subscribe(soon));
      });
    }
    return () => {
      gone = true;
      window.clearTimeout(timer);
      stops.forEach((stop) => {
        stop();
      });
    };
  }, [panel]);
}

/** Something to do for real. The core looks whether it is so. */
function ForReal(props: {
  todo: Extract<LessonTodo, { type: 'look' }>;
  panel: boolean;
  current: Current;
}) {
  const { todo, panel, current } = props;
  const { words } = current.run;
  const line = todo.line ?? null;
  const message = todo.write ?? null;
  const [hint, setHint] = useState(false);
  const [refused, setRefused] = useState(false);
  useLooking(panel);
  return (
    <>
      {line !== null && (
        <code className="mt-3 block rounded-control border border-line bg-chrome px-3 py-2 font-mono text-[12px] leading-relaxed break-all select-text">
          {line}
        </code>
      )}
      <Task text={todo.task} words={words} />
      {hint && <HintText text={todo.hint} words={words} />}
      {current.miss !== null && (
        <p role="status" className="mt-3 leading-relaxed text-fg-muted">
          <span className="font-medium text-fg">Not yet.</span>{' '}
          <LessonText text={current.miss} words={words} />
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {line !== null && (
          <Button
            onClick={() => {
              setRefused(!useLessons.getState().type(line));
            }}
          >
            <CornerDownLeft size={13} aria-hidden /> Type it for me
          </Button>
        )}
        {message !== null && <WriteButton message={message} />}
        {!hint && (
          <HintButton
            onClick={() => {
              setHint(true);
            }}
          />
        )}
        <Button onClick={() => void useLessons.getState().look(true)}>Check</Button>
        {current.miss !== null && (
          <Button onClick={() => void useLessons.getState().next()}>Go on anyway</Button>
        )}
      </div>
      {refused && <Problem>{NOT_INSERTED}</Problem>}
    </>
  );
}

function Exercise(props: { todo: Extract<LessonTodo, { type: 'command' }>; current: Current }) {
  const { todo, current } = props;
  const [hint, setHint] = useState(false);
  const [refused, setRefused] = useState(false);
  return (
    <>
      <Task text={todo.task} words={current.run.words} />
      {hint && <HintText text={todo.hint} words={current.run.words} />}
      <div className="mt-3 flex flex-wrap gap-2">
        {!hint && (
          <HintButton
            onClick={() => {
              setHint(true);
            }}
          />
        )}
        <Button
          onClick={() => {
            setRefused(!useLessons.getState().type(todo.solution));
          }}
        >
          <CornerDownLeft size={13} aria-hidden /> Type it for me
        </Button>
      </div>
      {refused && <Problem>{NOT_INSERTED}</Problem>}
      {current.miss !== null && (
        <p role="status" className="mt-3 leading-relaxed text-fg-muted">
          <span className="font-medium text-fg">Not yet.</span> <Prose text={current.miss} />
        </p>
      )}
    </>
  );
}
