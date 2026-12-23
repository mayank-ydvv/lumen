import { ArrowLeft, Check, CornerDownLeft, Flame, Lightbulb, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LessonInfo } from '../ipc/lessons';
import { useTabs } from '../store/tabs';
import { focusedSession } from '../terminal/focused';
import { Button, Problem } from '../workflows/ui';
import { NOT_INSERTED } from './explain';
import { lessonRun, useLessons, type Current } from './lessons';
import { Prose } from './Prose';

/** Lessons, beside the terminal so both stay in view and usable. */
export function LearnDrawer() {
  const { open, current, error, close } = useLessons();
  if (!open) return null;
  return (
    <aside
      data-region="panel"
      aria-label="Lessons"
      className="flex w-[330px] shrink-0 flex-col overflow-hidden rounded-panel border border-line bg-canvas text-ui text-fg animate-[fade-in_140ms_ease-out]"
    >
      <header className="flex items-center gap-1.5 border-b border-line py-2 pr-2 pl-4">
        {current && (
          <IconButton label="All lessons" onClick={useLessons.getState().leave}>
            <ArrowLeft size={15} aria-hidden />
          </IconButton>
        )}
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          {current ? current.run.title : 'Lessons'}
        </h2>
        {current && (
          <IconButton
            label="Start over"
            onClick={() => void useLessons.getState().start(current.run.lesson)}
          >
            <RotateCcw size={14} aria-hidden />
          </IconButton>
        )}
        <IconButton
          label="Close lessons"
          onClick={() => {
            close();
            focusedSession()?.focus();
          }}
        >
          <X size={15} aria-hidden />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {error !== null && <Problem>{error}</Problem>}
        {current ? <Lesson key={current.run.run} current={current} /> : <List />}
      </div>
    </aside>
  );
}

function List() {
  const list = useLessons((s) => s.list);
  const first = useRef<HTMLUListElement>(null);
  const loaded = list !== null;
  // Opened by hand, so the keyboard starts here; starting a lesson moves it to the terminal.
  useEffect(() => {
    if (loaded) first.current?.querySelector('button')?.focus();
  }, [loaded]);
  if (!list) return null;
  return (
    <>
      <div className="mb-3 flex items-center gap-4 text-fg-muted">
        <span>
          <span className="font-semibold text-fg tabular-nums">{list.xp}</span> XP
        </span>
        <span className="flex items-center gap-1" title="Days in a row with practice">
          <Flame size={13} aria-hidden className={list.streak > 0 ? 'text-accent' : ''} />
          <span className="font-semibold text-fg tabular-nums">{list.streak}</span>
          {list.streak === 1 ? 'day' : 'days'} in a row
        </span>
      </div>
      <ul ref={first} className="-mx-2">
        {list.lessons.map((lesson) => (
          <li key={lesson.id}>
            <Entry lesson={lesson} />
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12px] text-fg-faint">
        Each lesson opens a tab in a practice folder of its own. It is a real terminal, so commands
        that leave the folder work on your real files.
      </p>
    </>
  );
}

function Entry({ lesson }: { lesson: LessonInfo }) {
  const finished = lesson.done === lesson.steps;
  return (
    <button
      type="button"
      disabled={lesson.problem !== null}
      onClick={() => void useLessons.getState().start(lesson.id)}
      className="flex w-full items-start gap-3 rounded-control px-2 py-2 text-left outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span
        aria-hidden
        className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-canvas ${finished ? 'border-accent bg-accent' : 'border-line-strong'}`}
      >
        {finished && <Check size={12} strokeWidth={3} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block font-medium ${lesson.problem === null ? '' : 'text-fg-muted'}`}>
          {lesson.title}
        </span>
        <span className="block text-[12px] text-fg-muted">{lesson.problem ?? lesson.about}</span>
        {lesson.plugin != null && (
          <span className="block text-[11px] text-fg-faint">From the plugin {lesson.plugin}</span>
        )}
        <span className="mt-0.5 block text-[11px] text-fg-faint tabular-nums">
          {finished
            ? 'Done'
            : lesson.done > 0
              ? `${String(lesson.done)} of ${String(lesson.steps)} steps`
              : `${String(lesson.steps)} steps, about ${String(lesson.minutes)} minutes`}
        </span>
      </span>
    </button>
  );
}

function Lesson({ current }: { current: Current }) {
  const { steps, run } = current.run;
  const open = useTabs((s) => Object.values(s.panes).some((p) => lessonRun(p.profile) === run));
  const step = steps[current.step];
  const last = steps[current.step - 1];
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
      {last && (
        <div
          key={`done-${String(current.step)}`}
          role="status"
          className="mb-3 flex gap-2 rounded-control bg-accent-soft px-3 py-2 leading-relaxed animate-[fade-in_200ms_ease-out]"
        >
          <Check size={14} aria-hidden className="mt-1 shrink-0 text-accent" />
          <span>{last.after ? <Prose text={last.after} /> : 'Done.'}</span>
        </div>
      )}
      {step ? (
        <Task
          key={`step-${String(current.step)}`}
          step={step}
          number={current.step + 1}
          miss={current.miss}
        />
      ) : (
        <div>
          <h3 className="text-[14px] font-semibold">You finished this lesson</h3>
          <p className="mt-1 mb-3 text-fg-muted">
            The practice tab stays open if you want to try more. Its folder is deleted some time
            after you close it.
          </p>
          <Button primary onClick={useLessons.getState().leave}>
            More lessons
          </Button>
        </div>
      )}
      {step && !open && (
        <Problem>The practice tab was closed. Start the lesson over to go on.</Problem>
      )}
    </>
  );
}

function Task({
  step,
  number,
  miss,
}: {
  step: Current['run']['steps'][number];
  number: number;
  miss: string | null;
}) {
  const [hint, setHint] = useState(false);
  const [refused, setRefused] = useState(false);
  return (
    <section aria-label={`Step ${String(number)}`}>
      <h3 className="text-[14px] font-semibold">{step.title}</h3>
      <p className="mt-1 leading-relaxed text-fg-muted">
        <Prose text={step.text} />
      </p>
      <p className="mt-3 border-l-2 border-accent pl-3 leading-relaxed font-medium">
        <Prose text={step.task} />
      </p>
      {hint && (
        <p className="mt-3 leading-relaxed text-fg-muted">
          <Prose text={step.hint} />
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {!hint && (
          <Button
            onClick={() => {
              setHint(true);
            }}
          >
            <Lightbulb size={13} aria-hidden /> Hint
          </Button>
        )}
        <Button
          onClick={() => {
            setRefused(!useLessons.getState().type(step.solution));
          }}
        >
          <CornerDownLeft size={13} aria-hidden /> Type it for me
        </Button>
      </div>
      {refused && <Problem>{NOT_INSERTED}</Problem>}
      {miss !== null && (
        <p role="status" className="mt-3 leading-relaxed text-fg-muted">
          <span className="font-medium text-fg">Not yet.</span> <Prose text={miss} />
        </p>
      )}
    </section>
  );
}

function IconButton(props: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      className="rounded-control p-1 text-fg-faint outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
    >
      {props.children}
    </button>
  );
}
